import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { evaluatePolicy } from '../src/core/policy'
import { Relay } from '../src/core/relay'
import { WorkerQueue } from '../src/core/scheduler'

let dir: string, app: string, api: string, relay: Relay, chat: string, project: string
const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@t', ...a], { cwd, encoding: 'utf8' })
const repo = (name: string, files: Record<string, string>) => {
  const at = join(dir, name)
  mkdirSync(at)
  git(at, 'init', '-q')
  for (const [k, v] of Object.entries(files)) writeFileSync(join(at, k), v)
  git(at, 'add', '-A'); git(at, 'commit', '-qm', 'first')
  return at
}
const read = (...p: string[]) => readFileSync(join(...p), 'utf8')
const get = (id: string) => relay.db.getPlan(id)!
const thread = async (text: string) => {
  const before = new Set(relay.db.listPlans(chat).map((p) => p.id))
  await relay.send(chat, text, { newThread: true })
  const id = relay.db.listPlans(chat).find((p) => !before.has(p.id))!.id
  await relay.approvePlan(id)
  return id
}
const both = () => thread('EDIT_FILE page.ts=new_page_2 EDIT_FILE @api/server.ts=route_added')
const status = () => [app, api].map((r) => git(r, 'status', '--porcelain'))

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'repos-'))
  app = repo('app', { 'page.ts': 'old\n' })
  api = repo('api', { 'server.ts': 'route\n' })
  relay = new Relay(join(dir, 'data'))
  relay.saveSettings({ autoApprove: false, balancePlans: false, claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs') })
  await relay.init()
  project = relay.db.addProject(app).id
  chat = relay.createSession({ projectId: project, mode: 'auto', model: 'sonnet' }).id
})
afterEach(async () => { await relay.shutdown(); rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }) })

describe('a project with several repositories', () => {
  it('leaves a project with one folder exactly as it was', async () => {
    const id = await thread('EDIT_FILE page.ts=new')
    expect(get(id).trees).toBeUndefined()
    expect(get(id).diff!.files.map((f) => f.path)).toEqual(['page.ts'])
    expect(relay.projectMeta(project).repos).toBeUndefined()
  })

  it('takes only other Git folders, and gives each a name of its own', async () => {
    mkdirSync(join(dir, 'plain'))
    await expect(relay.addRepo(project, join(dir, 'plain'))).rejects.toThrow('not a Git folder')
    await expect(relay.addRepo(project, app)).rejects.toThrow('already in this project')
    mkdirSync(join(app, 'api'))
    expect((await relay.addRepo(project, api)).repos).toEqual([{ name: 'api-2', path: api }])
    await expect(relay.addRepo(project, api)).rejects.toThrow('already in this project')
    expect(relay.removeRepo(project, 'api-2').repos).toEqual([])
  })

  it('works in a copy of each, shows both, merges both, and undoes both', async () => {
    await relay.addRepo(project, api)
    const id = await both()
    expect(status()).toEqual(['', ''])
    expect(get(id).diff!.files.map((f) => f.path)).toEqual(['page.ts', 'api/server.ts'])
    expect((await relay.threadChanges(id))!.files[1]!.diff).toContain('+++ b/api/server.ts')
    expect(await relay.mergeThread(id)).toEqual({ merged: 2, conflicts: [] })
    expect([read(app, 'page.ts'), read(api, 'server.ts')]).toEqual(['new\npage\n2\n', 'route\nadded\n'])
    await relay.undoMergeThread(id)
    expect(status()).toEqual(['', ''])
    expect((await relay.mergeThread(id)).merged).toBe(2)
  })

  it('changes neither when one of them conflicts, then lets the thread catch up', async () => {
    await relay.addRepo(project, api)
    const id = await both()
    writeFileSync(join(api, 'server.ts'), 'mine\n')
    expect(await relay.mergeThread(id)).toEqual({ merged: 0, conflicts: ['api/server.ts'] })
    expect(read(app, 'page.ts')).toBe('old\n')
    expect(read(api, 'server.ts')).toBe('mine\n')
    expect((await relay.catchUpThread(id)).conflicts).toEqual(['api/server.ts'])
    expect(read(get(id).trees![0]!.path, 'server.ts')).toContain('<<<<<<<')
  })

  it('puts the first back when the second cannot be written', async () => {
    await relay.addRepo(project, api)
    const id = await both()
    chmodSync(api, 0o555)
    try { await expect(relay.mergeThread(id)).rejects.toThrow() } finally { chmodSync(api, 0o755) }
    expect(read(app, 'page.ts')).toBe('old\n')
    expect(read(api, 'server.ts')).toBe('route\n')
    expect(get(id).mergedAt ?? null).toBeNull()
    expect((await relay.mergeThread(id)).merged).toBe(2)
  })

  it('refuses to undo either when one has changed since', async () => {
    await relay.addRepo(project, api)
    const id = await both()
    await relay.mergeThread(id)
    writeFileSync(join(api, 'server.ts'), 'edited\n')
    await expect(relay.undoMergeThread(id)).rejects.toThrow('changed after the merge')
    expect(read(app, 'page.ts')).toContain('new')
  })

  it('gives an earlier thread the new repository on its next message', async () => {
    const id = await thread('EDIT_FILE page.ts=new')
    await relay.addRepo(project, api)
    await relay.steerThread(id, 'EDIT_FILE page.ts=newer')
    expect(get(id).trees!.map((t) => t.name)).toEqual(['api'])
    expect(get(id).diff!.files.map((f) => f.path)).toEqual(['page.ts'])
    expect((await relay.mergeThread(id)).merged).toBe(1)
    await relay.steerThread(id, 'EDIT_FILE page.ts=newest')
    expect((await relay.mergeThread(id)).merged).toBe(1)
    expect(read(app, 'page.ts')).toBe('newest\n')
  })

  it('tells the worker where each one is, in its copies', async () => {
    await relay.addRepo(project, api)
    const id = await thread('CHECK_CONTEXT EDIT_FILE page.ts=new')
    const said = get(id).rows[0]!.resultSummary!
    expect(said).toContain('2 repositories')
    expect(said).toContain(`- api: ${get(id).trees![0]!.path}`)
    expect(said).not.toContain(`- api: ${api}`)
  })

  it('says which repository is missing', async () => {
    await relay.addRepo(project, api)
    rmSync(api, { recursive: true })
    const id = await thread('EDIT_FILE page.ts=new')
    expect(get(id).status).toBe('failed')
    expect(relay.db.listMessages(chat).at(-1)!.content).toContain('The repository api is no longer at')
    expect(readdirSync(join(dir, 'data', 'threads')).filter((f) => existsSync(join(dir, 'data', 'threads', f, '.git')))).toEqual([])
  })

  it('checks only the repositories that changed, each in its own folder', async () => {
    await relay.addRepo(project, api)
    const meta = relay.setChecks(project, true, [{ kind: 'test', command: 'test -f page.ts' }, { kind: 'test', command: 'test -f server.ts', repo: 'api' }, { kind: 'test', command: 'x', repo: 'nope' }])
    expect(meta.checks!.steps).toHaveLength(2)
    const id = await thread('EDIT_FILE page.ts=new')
    expect(get(id).checks!.steps.map((s) => [s.repo, s.state])).toEqual([[undefined, 'ok']])
    writeFileSync(join(get(id).trees![0]!.path, 'server.ts'), 'route\nadded\n')
    await relay.steerThread(id, 'EDIT_FILE page.ts=newer')
    expect(get(id).checks!.steps.map((s) => [s.repo, s.state])).toEqual([[undefined, 'ok'], ['api', 'ok']])
    expect(relay.removeRepo(project, 'api').checks!.steps).toHaveLength(1)
  })

  it('removes every copy with the thread', async () => {
    await relay.addRepo(project, api)
    const id = await both()
    const paths = [get(id).tree!, ...get(id).trees!].map((t) => t.path)
    relay.deleteThread(id)
    for (let i = 0; i < 100 && paths.some((p) => existsSync(p)); i++) await new Promise((r) => setTimeout(r, 30))
    expect(paths.filter((p) => existsSync(p))).toEqual([])
    expect(git(api, 'worktree', 'list').trim().split('\n')).toHaveLength(1)
  })
})

describe('rules around the other repositories', () => {
  it('lets edits through in them, and nowhere else', () => {
    const ask = (file_path: string) => evaluatePolicy({ tool: 'Edit', input: { file_path }, cwd: app, roots: [api], allowedTools: ['Edit'], sessionAllowed: new Set(), alwaysAllowed: new Set(), untrustedSeen: false, writeNeedsApproval: true }).decision
    expect(ask(join(api, 'server.ts'))).toBe('allow')
    expect(ask('page.ts')).toBe('allow')
    expect(ask('../api-other/x.ts')).toBe('ask')
    expect(ask(join(dir, 'api-other', 'x.ts'))).toBe('ask')
    expect(ask(join(api, '..', 'secret.txt'))).toBe('ask')
  })
  it('makes writers wait for any repository they share', async () => {
    const q = new WorkerQueue(() => 4)
    const { signal } = new AbortController()
    const first = await q.acquire('claude', [app, api], signal)
    let second = false
    const next = q.acquire('codex', api, signal).then((r) => { second = true; return r })
    await new Promise((r) => setTimeout(r, 10))
    expect(second).toBe(false)
    first!()
    ;(await next)!()
    expect(second).toBe(true)
  })

  it('lets a thread from a Linear ticket change several of them, still asking and checking only on a press', async () => {
    await relay.addRepo(project, api)
    relay.setChecks(project, true, [{ kind: 'test', command: 'true' }, { kind: 'test', command: 'true', repo: 'api' }])
    const real = relay.oneShot.bind(relay)
    vi.spyOn(relay, 'oneShot').mockImplementation(async (o: any) => o.prompt.startsWith('Use the Linear')
      ? { ok: true, structured: { found: true, key: 'ENG-42', title: 'Coupons', description: 'Both sides', comments: [] }, text: '', error: null } as any : real(o))
    const { sessionId } = await relay.tickets.start({ text: 'EDIT_FILE page.ts=new_page_2 EDIT_FILE @api/server.ts=route_added https://linear.app/acme/issue/ENG-42/coupons', projectId: project })
    const plan = () => relay.db.listPlans(sessionId).at(-1)
    const until = async (what: string, f: () => boolean) => { for (let i = 0; i < 400; i++) { if (f()) return; await new Promise((r) => setTimeout(r, 25)) } throw new Error(what + ': ' + JSON.stringify([plan()?.status, relay.pendingApprovals().map((a: any) => a.title ?? a.tool)])) }
    await until('a thread', () => !!plan())
    if (plan()!.status === 'draft') await relay.approvePlan(plan()!.id)
    await until('done', () => plan()!.status === 'done')
    const id = plan()!.id
    expect(get(id).trees?.map((t) => t.name)).toEqual(['api'])
    expect(get(id).diff!.files.map((f) => f.path).sort()).toEqual(['api/server.ts', 'page.ts'])
    expect(get(id).checks).toBeUndefined()
    expect(relay.tickets.list()[0]?.draft).toBeUndefined()
    await relay.checkThread(id)
    expect(get(id).checks!.steps.map((x) => [x.repo, x.state])).toEqual([[undefined, 'ok'], ['api', 'ok']])
    expect((await relay.mergeThread(id)).merged).toBe(2)
    expect(status().every(Boolean)).toBe(true)
    await until('a drafted update', () => relay.tickets.list()[0]?.draft?.state === 'ready')
  })

  it('shows the app of the repository that changed, and never by itself in someone else’s work', async () => {
    writeFileSync(join(api, 'index.html'), '<h1>Admin</h1>'); git(api, 'add', '-A'); git(api, 'commit', '-qm', 'page')
    await relay.addRepo(project, api)
    relay.setWebHost({} as any)
    const show = vi.spyOn(relay, 'showWorks').mockResolvedValue()
    // Nothing in the project's own folder opens in a browser, and this one changed only there.
    const own = await thread('EDIT_FILE page.ts=new')
    expect(await relay.showOffer(chat, own)).toBeNull()
    const id = await both()
    expect(await relay.showOffer(chat, id)).toEqual({ command: 'Open index.html', every: false, known: false })
    relay.db.kvSet(`showhow:${api}`, { command: 'Open index.html', every: false })
    relay.setShowEvery(chat, id, true)
    expect(relay.db.kvGet(`showhow:${api}`)).toEqual({ command: 'Open index.html', every: true })
    expect(relay.db.kvGet(`showhow:${app}`)).toBeNull()
    show.mockClear()
    const next = await both()
    await vi.waitFor(() => expect(show).toHaveBeenCalledWith(chat, next))
    show.mockClear()
    relay.setCareful(chat)
    const careful = await both()
    await new Promise((r) => setTimeout(r, 300))
    expect(await relay.showOffer(chat, careful)).toMatchObject({ known: true })
    expect(show).not.toHaveBeenCalled()
  })
})
