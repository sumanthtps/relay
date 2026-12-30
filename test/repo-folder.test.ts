import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CodeReviewer } from '../src/core/codereview-runner'
import { copyRepo, findOnMac, listRepos, remoteOf, repoFolder, sameRepo } from '../src/core/repoFolder'
import * as github from '../src/core/review'
import { repoName } from '../src/shared/github'

const shop = { owner: 'acme', repo: 'shop' }
const home = () => realpathSync(mkdtempSync(join(tmpdir(), 'repo-folder-')))
const git = (at: string, ...a: string[]) => execFileSync('git', ['-C', at, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a])
const clone = (path: string, url = 'https://github.com/acme/shop.git', remote = 'origin') => { mkdirSync(path, { recursive: true }); git(path, 'init', '-q'); git(path, 'remote', 'add', remote, url); return path }
afterEach(() => vi.restoreAllMocks())

describe('the folder of a repository', () => {
  it('knows every way a remote can be written, and nothing that only looks alike', () => {
    for (const url of ['https://github.com/acme/shop.git', 'https://github.com/Acme/Shop', 'git@github.com:acme/shop.git', 'git@github-work:acme/shop.git', 'ssh://git@github.com/acme/shop/']) expect(sameRepo(url, shop), url).toBe(true)
    for (const url of ['https://github.com/bigacme/shop.git', 'https://github.com/acme/shop-api.git', 'https://github.com/acme/other/shop']) expect(sameRepo(url, shop), url).toBe(false)
  })

  it('finds one beside a folder the person works in, and leaves guarded folders alone', async () => {
    const at = home()
    const site = clone(join(at, 'Content/site'), 'https://github.com/acme/site.git')
    clone(join(at, 'Documents/shop'))
    expect(await findOnMac(shop, [site, join(at, 'Documents/notes')], at)).toBeNull()
    const own = clone(join(at, 'Content/my-shop'), 'git@github.com:acme/shop.git', 'upstream')
    expect(await findOnMac(shop, [site], at)).toBe(own)
    expect(await remoteOf(own, shop)).toBe('upstream')
    // These files can hold account details, so a folder named only there stays unknown.
    writeFileSync(join(at, '.claude.json'), JSON.stringify({ projects: { [own]: {} } }))
    mkdirSync(join(at, '.codex'))
    writeFileSync(join(at, '.codex/config.toml'), `[projects."${own}"]\ntrust_level = "trusted"\n`)
    expect(await findOnMac(shop, [], at)).toBeNull()
    const common = clone(join(at, 'Developer/shop'))
    expect(await findOnMac(shop, [], at)).toBe(common)
  })

  it('copies once, never over another folder, and leaves nothing behind when it fails', async () => {
    vi.spyOn(github, 'ghPath').mockReturnValue('/usr/bin/true')
    const at = home(), from = clone(join(at, 'acme/shop')), into = join(at, 'into')
    writeFileSync(join(from, 'a.txt'), 'a'); git(from, 'add', '.'); git(from, 'commit', '-qm', 'a')
    mkdirSync(join(into, 'shop'), { recursive: true })
    const [one, two] = await Promise.all([copyRepo(shop, into, from), copyRepo(shop, into, from)])
    expect(one).toBe(join(into, 'shop-2'))
    expect(two).toBe(one)
    expect(existsSync(join(one, 'a.txt'))).toBe(true)
    expect(await copyRepo(shop, into, from)).toBe(one)
    await expect(copyRepo({ owner: 'acme', repo: 'gone' }, into, join(at, 'gone'))).rejects.toThrow('Could not copy acme/gone')
    await expect(copyRepo({ owner: 'acme', repo: '..' }, into, from)).rejects.toThrow('not valid')
    expect(readdirSync(into).sort()).toEqual(['shop', 'shop-2'])
  })
})

describe('your repositories', () => {
  it('reads every page, and says which are on this Mac', async () => {
    const at = home(), row = (name: string) => ({ name, private: false, about: '' })
    const own = clone(join(at, 'Documents/shop')), site = clone(join(at, 'Developer/site'), 'git@github.com:acme/site.git')
    const ask = vi.spyOn(github, 'githubJson').mockResolvedValueOnce([...Array(98)].map((_, i) => row(`acme/r${i}`)).concat(row('acme/shop'), row('acme/site'))).mockResolvedValueOnce([row('acme/last')])
    const rows = await listRepos([own], at)
    expect(ask).toHaveBeenCalledTimes(2)
    expect(rows).toHaveLength(101)
    expect(rows.filter((r) => r.folder).map((r) => r.folder)).toEqual([own, site])
  })

  it('prefers a folder Thunder already works in, wherever that is', async () => {
    const at = home(), own = clone(join(at, 'Documents/shop'))
    clone(join(at, 'Developer/shop'))
    expect(await repoFolder(shop, [join(at, 'gone'), own], at)).toBe(own)
    expect(await repoFolder(shop, [], at)).toBe(join(at, 'Developer/shop'))
  })

  it('reads a name or an address, and nothing else', () => {
    for (const x of ['acme/shop', ' https://github.com/acme/shop ', 'github.com/acme/shop.git', 'git@github.com:acme/shop.git', 'https://github.com/acme/shop/tree/main/src']) expect(repoName(x), x).toEqual(shop)
    for (const x of ['', 'shop', 'acme/', 'acme/..', 'https://example.com/acme/shop', 'github.com/acme', '--upload-pack/x y']) expect(repoName(x), x).toBeNull()
  })
})

describe('fixing a finding', () => {
  const setup = (projects: { id: string; path: string }[], repos: Record<string, { name: string; path: string }[]> = {}) => {
    const review = { id: 'r', pr: { ...shop, number: 7, url: 'https://github.com/acme/shop/pull/7', head: 'cart' }, comments: [{ id: 'c', file: 'a.ts', line: 3, title: 'Wrong total', detail: 'Adds twice.', suggestion: null }] }
    const send = vi.fn(async (_id: string, _text: string, _o?: unknown) => {}), createSession = vi.fn((_o: { projectId: string }) => ({ id: 's' })), addProject = vi.fn((path: string) => { const p = { id: 'new', path }; projects.push(p); return p })
    const relay = { db: { kvGet: (key: string) => key === 'cr:r' ? structuredClone(review) : undefined, kvSet: () => {}, listProjects: () => projects, addProject }, repos: (id: string) => repos[id] ?? [], createSession, setCareful: vi.fn(), send, emit: vi.fn(), catalog: () => [] }
    return { reviewer: new CodeReviewer(relay as any), send, createSession, addProject }
  }

  it('uses the project that already holds the repository, also as an extra one or under another remote name', async () => {
    const at = home(), gone = { id: 'gone', path: join(at, 'gone') }
    const own = clone(join(at, 'shop'), undefined, 'upstream')
    const a = setup([gone, { id: 'p', path: own }])
    expect(await a.reviewer.fixInThread('r', 'c')).toMatchObject({ sessionId: 's', added: false })
    expect(a.createSession).toHaveBeenCalledWith({ projectId: 'p', title: 'Fix: Wrong total' })
    expect(a.send.mock.calls[0]![2]).toMatchObject({ forceMode: 'off', fromEvent: 'Fix shop #7' })
    expect(a.send.mock.calls[0]![1]).toContain('git fetch upstream pull/7/head')
    const site = clone(join(at, 'site'), 'https://github.com/acme/site.git')
    const b = setup([{ id: 'q', path: site }], { q: [{ name: 'shop', path: own }] })
    await b.reviewer.fixInThread('r', 'c')
    expect(b.addProject).not.toHaveBeenCalled()
    expect(b.send.mock.calls[0]![1]).toContain(`The code is in ${own}.`)
  })

  it('asks when the code is nowhere, refuses the wrong folder, and carries on with the right one', async () => {
    vi.stubEnv('HOME', home())
    const at = home(), a = setup([])
    expect(await a.reviewer.fixInThread('r', 'c')).toEqual({ missing: 'acme/shop' })
    await expect(a.reviewer.fixInThread('r', 'c', undefined, { folder: clone(join(at, 'site'), 'https://github.com/acme/site.git') })).rejects.toThrow('not a copy of acme/shop')
    expect(a.addProject).not.toHaveBeenCalled()
    expect(a.createSession).not.toHaveBeenCalled()
    const own = clone(join(at, 'shop'))
    expect(await a.reviewer.fixInThread('r', 'c', undefined, { folder: own })).toMatchObject({ added: true, project: { path: own } })
    expect(a.send).toHaveBeenCalledTimes(1)
    vi.unstubAllEnvs()
  })
})
