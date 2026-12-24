import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { findStart, lendInstalled, replay, showDeps, startApp, STATIC, watched, type Step } from '../src/core/showworks'
import { Rewinder } from '../src/core/rewind'
import { copyTree, openTree, closeTree } from '../src/core/trees'
import type { WebDeps, WebHost } from '../src/core/web'

let dir: string
beforeEach(() => { dir = realpathSync(mkdtempSync(join(tmpdir(), 'relay-show-'))) })
afterEach(() => rmSync(dir, { recursive: true, force: true }))
const put = (path: string, text: string) => { mkdirSync(join(dir, path, '..'), { recursive: true }); writeFileSync(join(dir, path), text) }
const never = new AbortController().signal

describe('how an app starts', () => {
  it('reads the saved command first, then the package scripts, then a plain page', () => {
    expect(findStart(dir)).toBeNull()
    put('index.html', '<h1>Hi</h1>')
    expect(findStart(dir)).toEqual({ command: STATIC })
    put('package.json', JSON.stringify({ scripts: { start: 'node .', dev: 'vite' } }))
    expect(findStart(dir)).toEqual({ command: 'npm run dev' })
    put('pnpm-lock.yaml', '')
    expect(findStart(dir)).toEqual({ command: 'pnpm run dev' })
    put('.claude/launch.json', JSON.stringify({ configurations: [{ name: 'docs', runtimeExecutable: 'npm', runtimeArgs: ['run', 'docs dev'], port: 4100 }] }))
    expect(findStart(dir)).toEqual({ command: "npm run 'docs dev'", port: 4100 })
  })
  it('leaves apps with a window of their own alone', () => {
    put('package.json', JSON.stringify({ scripts: { dev: 'electron .' }, devDependencies: { electron: '1' } }))
    expect(findStart(dir)).toBeNull()
  })
})

describe('running it', () => {
  it('waits for the page, passes a free port, and stops everything after', async () => {
    put('app.mjs', "import { createServer } from 'node:http'\nsetTimeout(() => createServer((q, r) => r.end('hello')).listen(process.env.PORT, () => console.log('ready')), 200)\n")
    const app = await startApp({ command: 'node app.mjs' }, dir, never)
    expect(await (await fetch(app.url)).text()).toBe('hello')
    app.stop()
    await vi.waitFor(async () => { await expect(fetch(app.url)).rejects.toThrow() }, 4000)
  })
  it('finds the address an app prints for itself', async () => {
    put('app.mjs', "import { createServer } from 'node:http'\nconst s = createServer((q, r) => r.end('own')).listen(0, '127.0.0.1', () => console.log('\\x1b[32mLocal:\\x1b[0m http://127.0.0.1:' + s.address().port + '/shop/'))\n")
    const app = await startApp({ command: 'node app.mjs' }, dir, never)
    expect(app.url).toMatch(/\/shop\/$/)
    app.stop()
  })
  it('never mistakes the user’s own running app for this one', async () => {
    const mine = createServer((_q, r) => r.end('mine'))
    await new Promise<void>((r) => mine.listen(0, '127.0.0.1', r))
    const { port } = mine.address() as { port: number }
    await expect(startApp({ command: `echo http://127.0.0.1:${port}/; sleep 5`, port }, dir, never, 1200)).rejects.toThrow('did not open a page')
    mine.close()
  })
  it('says why when it cannot start', async () => {
    await expect(startApp({ command: 'echo "missing config" >&2; exit 1' }, dir, never)).rejects.toThrow('missing config')
  })
  it('serves a plain folder, and nothing outside it or secret', async () => {
    put('site/index.html', 'home')
    put('site/.env', 'KEY=1')
    put('other.txt', 'private')
    symlinkSync(join(dir, 'other.txt'), join(dir, 'site', 'link.txt'))
    const app = await startApp({ command: STATIC }, join(dir, 'site'), never)
    const get = async (p: string) => { const r = await fetch(new URL(p, app.url)); return r.ok ? r.text() : r.status }
    expect(await get('')).toBe('home')
    for (const p of ['.env', 'link.txt', '%2e%2e/other.txt', '..%2fother.txt']) expect(await get(p)).toBe(404)
    app.stop()
  })
})

describe('the copies', () => {
  it('hold each version, with installed packages, and leave the folder as it was', async () => {
    put('app/index.html', 'one')
    put('app/node_modules/x/index.js', 'x')
    put('app/.env', 'KEY=1')
    const folder = join(dir, 'app')
    const keep = new Rewinder(join(dir, 'marks'))
    const { tree } = await keep.mark(folder, 'c', 'm')
    put('app/index.html', 'two')
    put('app/new.html', 'new')
    const now = await keep.now(folder)
    await keep.copy(folder, tree, join(dir, 'was'))
    await keep.copy(folder, now.tree, join(dir, 'is'))
    await lendInstalled(folder, join(dir, 'is'), never)
    expect(readFileSync(join(dir, 'was/index.html'), 'utf8')).toBe('one')
    expect(existsSync(join(dir, 'was/new.html'))).toBe(false)
    expect(readFileSync(join(dir, 'is/index.html'), 'utf8')).toBe('two')
    writeFileSync(join(dir, 'is/node_modules/x/index.js'), 'changed')
    expect(readFileSync(join(folder, 'node_modules/x/index.js'), 'utf8')).toBe('x')
    expect(existsSync(join(dir, 'is/.env'))).toBe(true)
    expect(await keep.diff(folder, tree, now.tree)).toContain('+two')
    expect((await keep.now(folder)).tree).toBe(now.tree)
  })
  it('of a thread come from Git, and leave the project alone', async () => {
    put('p/a.txt', 'one\n')
    const p = join(dir, 'p')
    const git = (...a: string[]) => execFileSync('git', ['-C', p, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a]).toString()
    git('init', '-q'); git('add', '.'); git('commit', '-qm', 'x')
    const t = (await openTree(p, join(dir, 'trees'), 'id'))!
    await copyTree(t.root, t.base, join(dir, 'out'), join(dir, 'trees'))
    expect(readdirSync(join(dir, 'out'))).toEqual(['a.txt'])
    expect(git('status', '--porcelain')).toBe('')
    await closeTree(t)
  })
})

describe('doing it twice', () => {
  const host = (labels: string[], at = 'http://localhost:1/') => {
    const did: string[] = []
    const h = {
      current: () => 1, where: async () => ({ url: at, guest: true, signedIn: false }),
      open: async (sid: string, url: string) => { did.push(`${sid} open ${url}`); return 1 },
      about: async (_s: string, _t: number, ref: number) => labels[ref - 1] ? { label: labels[ref - 1], kind: 'button', url: at, secret: false, submits: false, href: '', method: '', fields: 0, search: false, filled: [] } : null,
      press: async (_s: string, _t: number, ref: number) => { did.push(`press ${labels[ref - 1]}`); return '' },
      find: async (_s: string, _t: number, _k: string, label: string) => labels.indexOf(label) + 1,
      look: async () => { did.push('look'); return { png: 'cGl4', errors: [] } }, note: async () => {}, until: async () => true
    }
    return { did, h: h as unknown as WebHost }
  }
  it('notes what the model did and repeats it on the old version', async () => {
    const steps: Step[] = []
    const now = host(['Tax', 'Total'])
    const w = watched(now.h, 'show:1', 'http://localhost:1/', steps, () => undefined)
    const tab = await w.open('chat', '/cart', { guest: false })
    await w.press('chat', tab, 2, 'Total')
    await w.press('chat', tab, 1, 'Tax')
    await w.look('chat', tab, false)
    expect(now.did[0]).toBe('show:1 open http://localhost:1/cart')
    const old = host(['Total'])
    expect(await replay(old.h, 'show:1', 'http://localhost:2/', steps, async () => true, never)).toEqual([{ png: 'cGl4', phone: false, missing: '“Tax” is not there' }])
    expect(old.did).toEqual(['show:1 open http://localhost:2/cart', 'press Total', 'look'])
  })
  it('asks again before a step that could send or delete', async () => {
    const old = host(['Delete order'])
    const steps: Step[] = [{ do: 'open', path: '/' }, { do: 'press', kind: 'button', label: 'Delete order' }, { do: 'look', phone: false, png: 'x' }]
    const agree = vi.fn(async () => false)
    expect((await replay(old.h, 's', 'http://localhost:2/', steps, agree, never))[0]!.missing).toBe('Stopped before “Delete order”')
    expect(agree).toHaveBeenCalledOnce()
    expect(old.did).not.toContain('press Delete order')
  })
  it('stays inside the app', async () => {
    const steps: Step[] = []
    const away = watched(host(['Go'], 'https://bank.example/').h, 's', 'http://localhost:1/', steps, () => undefined)
    await expect(away.press('c', 1, 1, 'Go')).rejects.toThrow('not part of the app')
    const deps = showDeps({ ask: async () => true } as unknown as WebDeps, away, 'http://localhost:1/')
    expect(deps.site('localhost:1').access).toBe('use')
    expect(deps.site('bank.example').access).toBe('no')
    expect(await deps.ask({} as never, {} as never)).toBe(false)
  })
})
