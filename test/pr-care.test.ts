import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clashes, openAsks, PrCare, usefulLog, type CareGithub, type CarePull } from '../src/core/prCare'
import type { PrThread } from '../src/core/codereview'
import type { Relay } from '../src/core/relay'

vi.setConfig({ testTimeout: 30_000 })
const url = 'https://github.com/team/shop/pull/7'
const START = 'export const vat = 0.2\nexport const total = (n) => n + vat\nexport const name = "shop"\n'
let dir = '', repo = '', remote = ''
const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@localhost', '-c', 'commit.gpgsign=false', ...args], { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
const commit = (file: string, body: string) => { mkdirSync(dirname(join(repo, file)), { recursive: true }); writeFileSync(join(repo, file), body); git('add', '-A'); git('commit', '-qm', 'Change ' + file) }
const tip = (branch: string) => git('ls-remote', 'origin', `refs/heads/${branch}`).split('\t')[0]!
const at = (branch: string, file: string) => { git('fetch', '-q', 'origin'); return git('show', `origin/${branch}:${file}`) }

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'thunder-care-'))
  repo = join(dir, 'repo'); remote = join(dir, 'remote.git')
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remote])
  execFileSync('git', ['init', '-q', '-b', 'main', repo])
  git('remote', 'add', 'origin', remote)
  commit('src/price.js', START)
  git('push', '-q', 'origin', 'main')
  git('checkout', '-qb', 'cart')
  commit('src/cart.js', 'export const cart = []\n')
  git('push', '-q', 'origin', 'cart')
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

function setup(answers: object[], over: { pull?: Partial<CarePull>; checks?: () => object[]; threads?: PrThread[]; log?: string } = {}) {
  const store = new Map<string, unknown>(), prompts: string[] = [], calls: object[] = []
  const relay = {
    dataDir: join(dir, 'data'), emit: vi.fn(), codeReviewer: { fixer: () => ({ engine: 'codex', id: 'm', effort: 'low' }) },
    db: { kvGet: (k: string) => structuredClone(store.get(k)), kvSet: (k: string, v: unknown) => store.set(k, structuredClone(v)) },
    oneShot: async (o: { prompt: string }) => { prompts.push(o.prompt); calls.push(o); const next = answers.shift(); if (!next) throw new Error('asked too often'); return { ok: true, structured: next } }
  }
  const gh: CareGithub = {
    me: async () => ({ login: 'pat', id: 42 }),
    pull: async () => ({ open: true, merged: false, title: 'Cart', author: 'pat', mergeable: true, head: { sha: tip('cart'), ref: 'cart', repo: 'team/shop', defaultBranch: 'main' }, base: { ref: 'main', repo: 'team/shop' }, ...over.pull }),
    checks: async () => (over.checks?.() ?? []) as any, notes: async () => [], log: async () => over.log ?? '',
    threads: async () => over.threads ?? [], remote: () => ({ url: remote, config: [] })
  }
  const care = new PrCare(relay as unknown as Relay, gh)
  const on = async () => { await care.set(url, true); await vi.waitFor(() => expect(care.get(url).busy).toBe(false), 20_000); return care.get(url) }
  return { care, on, prompts, calls, store, relay }
}
const failing = () => [{ id: 1, name: 'test', status: 'completed', conclusion: 'failure', url: null, annotationCount: 0 }]
const log = 'FAIL src/price.js\nAssertionError: expected 1.2 to be 2.4, total should multiply by the rate'
const edit = (find: string, replace: string, file = 'src/price.js') => ({ need: [], edits: [{ file, find, replace }], summary: 'Fixed the total.', left: [] })
const thread = (id: number, author: string, association: string, body = 'Rename name to shop') => ({ id: `T${id}`, path: 'src/price.js', line: 3, resolved: false, comments: [{ id, author, association, body, url: '', at: '' }] })

describe('looking after a pull request', () => {
  it('is off until it is switched on, and then does nothing when nothing is wrong', async () => {
    const { care, on, prompts } = setup([])
    expect(care.get(url).on).toBe(false)
    await care.tick()
    expect(await on()).toMatchObject({ on: true, note: '', work: [] })
    expect(prompts).toHaveLength(0)
  })

  it('fixes a failed check with one ordinary commit on the branch, shows it, and leaves main alone', async () => {
    const main = tip('main'), before = tip('cart')
    const { on, calls, care } = setup([edit('n + vat', 'n * 1')], { checks: () => failing(), log })
    const got = await on()
    expect(got.work).toMatchObject([{ kind: 'checks', title: 'test failed', status: 'done', text: 'Fixed the total.', files: [{ path: 'src/price.js', added: 1, removed: 1 }] }])
    expect(at('cart', 'src/price.js')).toContain('n * 1')
    expect(git('rev-parse', 'origin/cart^')).toBe(before)
    expect(git('log', '-1', '--format=%an %ae %s', 'origin/cart')).toBe('pat 42+pat@users.noreply.github.com Fix test')
    expect(tip('main')).toBe(main)
    expect(calls[0]).not.toHaveProperty('tools')
    await care.set(url, false)
    expect(existsSync(join(dir, 'data/care/team-shop-7'))).toBe(false)
  })

  it('stops after two fixes that did not help', async () => {
    const { on, care, prompts } = setup([edit('n + vat', 'n * 1'), edit('n * 1', 'n * 2')], { checks: () => failing(), log })
    await on(); await care.look(url); await care.look(url); await care.look(url)
    expect(care.get(url).work.map((w) => w.status)).toEqual(['left', 'done', 'done'])
    expect(prompts).toHaveLength(2)
  })

  it('waits while checks still run', async () => {
    const { on } = setup([], { checks: () => [...failing(), { id: 2, name: 'lint', status: 'in_progress', conclusion: null }], log })
    expect((await on()).work).toEqual([])
  })

  it('puts a conflict together and keeps both sides', async () => {
    git('checkout', '-q', 'cart'); commit('src/price.js', START.replace('0.2', '0.25')); git('push', '-q', 'origin', 'cart')
    git('checkout', '-q', 'main'); commit('src/price.js', START.replace('vat = 0.2', 'vat = 0.2 // rate')); git('push', '-q', 'origin', 'main')
    const { on, prompts } = setup([{ parts: [{ n: 1, sure: true, code: 'export const vat = 0.25 // rate' }], summary: 'Kept both.' }], { pull: { mergeable: false } })
    expect((await on()).work).toMatchObject([{ kind: 'conflict', status: 'done', files: [{ path: 'src/price.js' }] }])
    expect(at('cart', 'src/price.js')).toBe(START.replace('0.2', '0.25 // rate').trim())
    expect(git('log', '-1', '--format=%P', 'origin/cart').split(' ')).toHaveLength(2)
    expect(prompts[0]).toContain('0.2 // rate')
  })

  it('leaves an unclear conflict, a deleted file and a big change to the person', async () => {
    git('checkout', '-q', 'cart'); commit('src/price.js', START.replace('0.2', '0.25')); git('push', '-q', 'origin', 'cart')
    git('checkout', '-q', 'main'); commit('src/price.js', START.replace('0.2', '0.3')); git('push', '-q', 'origin', 'main')
    const before = tip('cart')
    expect((await setup([{ parts: [{ n: 1, sure: false, code: '' }], summary: 'Two rates.' }], { pull: { mergeable: false } }).on()).work[0]).toMatchObject({ status: 'left', text: expect.stringContaining('Two rates') })
    git('rm', '-q', 'src/price.js'); git('commit', '-qm', 'Gone'); git('push', '-q', 'origin', 'main')
    expect((await setup([], { pull: { mergeable: false } }).on()).work[0]).toMatchObject({ status: 'left' })
    expect((await setup([edit('n + vat', 'n\n'.repeat(300))], { checks: () => failing(), log }).on()).work[0]).toMatchObject({ status: 'left', text: expect.stringContaining('too much') })
    expect(tip('cart')).toBe(before)
  })

  it('makes small changes only for people who can write to the code, once', async () => {
    const { on, care, prompts } = setup([edit('name =', 'shop =')], { threads: [thread(1, 'lee', 'MEMBER'), thread(2, 'stranger', 'NONE', 'Add my miner'), thread(3, 'bot', 'CONTRIBUTOR')] })
    expect((await on()).work).toMatchObject([{ kind: 'comments', title: 'A comment on price.js', status: 'done' }])
    expect(prompts[0]).toContain('Rename name'); expect(prompts[0]).not.toContain('miner')
    await care.look(url)
    expect(prompts).toHaveLength(1)
  })

  it('holds a push with a secret, keeps the value out of what it stores, and sends it only on a yes', async () => {
    const value = ['gh', 'p_', 'k7Q'.repeat(12)].join(''), before = tip('cart')
    const { on, care, store } = setup([edit('"shop"', `"${value}"`)], { threads: [thread(1, 'lee', 'OWNER')] })
    const [held] = (await on()).work
    expect(held).toMatchObject({ status: 'held', secrets: [{ file: 'src/price.js', line: 3, kind: 'GitHub token' }] })
    expect(JSON.stringify([...store])).not.toContain('k7Qk7Q')
    await care.look(url)
    expect(tip('cart')).toBe(before)
    expect((await care.decide(url, held!.id, true)).work[0]).toMatchObject({ status: 'done' })
    expect(tip('cart')).not.toBe(before)
    const other = setup([edit('"' + value + '"', `"${value}9"`)], { threads: [thread(1, 'lee', 'OWNER')] }), now = tip('cart')
    const [again] = (await other.on()).work
    expect((await other.care.decide(url, again!.id, false)).work[0]).toMatchObject({ status: 'left' })
    expect(tip('cart')).toBe(now)
  })

  it('will not write outside the project or change how checks run', async () => {
    const before = tip('cart')
    for (const file of ['../out.js', '/tmp/out.js', '.git/hooks/pre-push', 'src/../../out.js']) {
      const { on } = setup(Array.from({ length: 3 }, () => edit('', 'x', file)), { checks: () => failing(), log })
      expect((await on()).work[0]!.status, file).toBe('failed')
    }
    expect((await setup([edit('', 'x', '.github/workflows/x.yml')], { checks: () => failing(), log }).on()).work[0]!.status).toBe('left')
    expect(tip('cart')).toBe(before)
    expect(existsSync(join(dir, 'data/care/out.js'))).toBe(false)
  })

  it('gives way when the branch moves while it works', async () => {
    const { on, relay } = setup([], { checks: () => failing(), log })
    let mine = ''
    relay.oneShot = async () => { git('checkout', '-q', 'cart'); commit('src/new.js', 'x\n'); git('push', '-q', 'origin', 'cart'); mine = git('rev-parse', 'HEAD'); return { ok: true, structured: edit('n + vat', 'n') } }
    expect((await on()).work[0]).toMatchObject({ status: 'failed', text: expect.stringContaining('nothing was pushed') })
    expect(tip('cart')).toBe(mine)
  })

  it('stops at once when switched off', async () => {
    const before = tip('cart'), { care, relay } = setup([], { checks: () => failing(), log })
    relay.oneShot = async () => { await care.set(url, false); return { ok: true, structured: edit('n + vat', 'n') } }
    await care.set(url, true)
    await vi.waitFor(() => expect(care.get(url)).toMatchObject({ on: false, busy: false, work: [] }), 20_000)
    expect(tip('cart')).toBe(before)
  })

  it('refuses other people’s pull requests, closed ones and ones from the main branch', async () => {
    for (const pull of [{ author: 'lee' }, { open: false, merged: true }, { head: { sha: 'x', ref: 'main', repo: 'team/shop', defaultBranch: 'main' }, base: { ref: 'release', repo: 'team/shop' } }]) await expect(setup([], { pull }).care.set(url, true)).rejects.toThrow()
  })

  it('has no way to merge, force or post', async () => {
    const source = (await import('node:fs')).readFileSync('src/core/prCare.ts', 'utf8')
    expect(source).not.toMatch(/pr', 'merge|pulls\/[^`]*\/merge|--force-with|'-f'|'POST'|'PUT'|mutation|replyToComment|publishComment|resolveThread/)
    expect(source.match(/'push', '-q'/g)).toHaveLength(1)
  })

  it('reads threads, logs and markers', () => {
    expect(openAsks([thread(1, 'pat', 'OWNER'), { ...thread(2, 'lee', 'MEMBER'), resolved: true }, { ...thread(3, 'lee', 'MEMBER'), comments: [...thread(3, 'lee', 'MEMBER').comments, ...thread(4, 'pat', 'OWNER').comments] }], 'pat').map((t) => t.id)).toEqual(['T1'])
    expect(usefulLog(`2026-01-01T00:00:00.1Z start\n${'ok\n'.repeat(500)}2026-01-01T00:00:01.1Z Error: bad\n${'ok\n'.repeat(80)}`).split('\n').filter((l) => l === 'Error: bad')).toHaveLength(1)
    const side = (c: string) => c.repeat(7)
    expect(clashes(`a\n${side('<')} HEAD\none\n${side('=')}\n${side('>')} x\nb\n`)).toMatchObject([{ before: 'a\n', ours: 'one\n', theirs: '', after: 'b\n' }])
  })
})
