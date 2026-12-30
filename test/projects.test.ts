import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Relay } from '../src/core/relay'
import { briefText, hideBrief, takeBrief } from '../src/shared/brief'
import { projectState, sharedFiles, threadState } from '../src/shared/threadState'
import { threadFiles } from '../src/shared/brief'

let dir: string, work: string, relay: Relay, chat: string, project: string
const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@t', ...a], { cwd: work, encoding: 'utf8' })
const file = (n: string) => readFileSync(join(work, n), 'utf8')
const plans = () => relay.db.listPlans(chat)
const thread = async (text: string, extra = {}) => {
  const before = new Set(plans().map((p) => p.id))
  await relay.send(chat, text, { newThread: true, ...extra })
  return plans().find((p) => !before.has(p.id))!.id
}
const get = (id: string) => relay.db.getPlan(id)!
const until = async (f: () => boolean) => { for (let i = 0; i < 400; i++) { if (f()) return; await new Promise((r) => setTimeout(r, 25)) } throw new Error('timed out') }

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'river-'))
  work = join(dir, 'work')
  mkdirSync(work)
  git('init', '-q')
  writeFileSync(join(work, 'a.txt'), 'one\ntwo\nthree\nfour\nfive\nsix\nseven\n')
  writeFileSync(join(work, '.gitignore'), 'node_modules/\n')
  mkdirSync(join(work, 'node_modules'))
  writeFileSync(join(work, 'node_modules', 'x.js'), '1')
  git('add', '-A'); git('commit', '-qm', 'first')
  relay = new Relay(join(dir, 'data'))
  relay.saveSettings({ autoApprove: false, balancePlans: false, claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs') })
  await relay.init()
  project = relay.db.addProject(work).id
  chat = relay.createSession({ projectId: project, mode: 'auto', model: 'sonnet' }).id
})
afterEach(async () => { await relay.shutdown(); rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }) })

describe('threads in their own copy of the project', () => {
  it('keeps changes out of the project until they are merged, and can undo the merge', async () => {
    writeFileSync(join(work, 'draft.txt'), 'mine\n')
    const status = git('status', '--porcelain')
    const id = await thread('EDIT_FILE new.txt=hello')
    await relay.approvePlan(id)
    expect(get(id).status).toBe('done')
    expect(existsSync(join(work, 'new.txt'))).toBe(false)
    expect(git('status', '--porcelain')).toBe(status)
    expect(get(id).diff!.files.map((f) => f.path)).toEqual(['new.txt'])
    expect(readFileSync(join(get(id).tree!.path, 'draft.txt'), 'utf8')).toBe('mine\n')
    expect(lstatSync(join(get(id).tree!.path, 'node_modules')).isSymbolicLink()).toBe(true)
    expect((await relay.threadChanges(id))!.files[0].diff).toContain('+hello')
    expect(threadState(get(id))).toBe('need')

    expect(await relay.mergeThread(id)).toEqual({ merged: 1, conflicts: [] })
    expect(file('new.txt')).toBe('hello\n')
    expect(threadState(get(id))).toBe('merged')
    expect(git('diff', '--cached', '--name-only')).toBe('')
    await expect(relay.mergeThread(id)).rejects.toThrow('nothing to merge')

    await relay.undoMergeThread(id)
    expect(existsSync(join(work, 'new.txt'))).toBe(false)
    expect(git('status', '--porcelain')).toBe(status)
    expect((await relay.mergeThread(id)).merged).toBe(1)
  })

  it('refuses to undo when the merged file has changed since', async () => {
    const id = await thread('EDIT_FILE new.txt=hello')
    await relay.approvePlan(id)
    await relay.mergeThread(id)
    writeFileSync(join(work, 'new.txt'), 'hello, edited\n')
    await expect(relay.undoMergeThread(id)).rejects.toThrow('changed after the merge')
    expect(file('new.txt')).toBe('hello, edited\n')
  })

  it('merges two threads that changed different lines of one file', async () => {
    const a = await thread('EDIT_FILE a.txt=ONE_two_three_four_five_six_seven')
    const b = await thread('EDIT_FILE a.txt=one_two_three_four_five_six_SEVEN')
    await Promise.all([relay.approvePlan(a), relay.approvePlan(b)])
    expect(sharedFiles(plans(), threadFiles).map((s) => s.files)).toEqual([['a.txt']])
    relay.mergeOrder(b, a)
    await expect(relay.mergeThread(b)).rejects.toThrow('goes first')
    await relay.mergeThread(a)
    await relay.mergeThread(b)
    expect(file('a.txt')).toBe('ONE\ntwo\nthree\nfour\nfive\nsix\nSEVEN\n')
  })

  it('leaves the project alone on a real conflict and lets the thread catch up', async () => {
    const a = await thread('EDIT_FILE a.txt=ONE_two_three_four_five_six_seven')
    const b = await thread('EDIT_FILE a.txt=uno_two_three_four_five_six_seven')
    await Promise.all([relay.approvePlan(a), relay.approvePlan(b)])
    await relay.mergeThread(a)
    const before = file('a.txt')
    expect(await relay.mergeThread(b)).toEqual({ merged: 0, conflicts: ['a.txt'] })
    expect(file('a.txt')).toBe(before)
    expect((await relay.catchUpThread(b)).conflicts).toEqual(['a.txt'])
    expect(readFileSync(join(get(b).tree!.path, 'a.txt'), 'utf8')).toContain('<<<<<<<')
    await until(() => get(b).status === 'done')
    writeFileSync(join(get(b).tree!.path, 'a.txt'), 'BOTH\ntwo\nthree\nfour\nfive\nsix\nseven\n')
    await relay.mergeThread(b)
    expect(file('a.txt')).toMatch(/^BOTH\n/)
  })

  it('works on the project as it is now after a merge, in the same folder', async () => {
    const id = await thread('EDIT_FILE new.txt=hello')
    await relay.approvePlan(id)
    const { path } = get(id).tree!
    await relay.mergeThread(id)
    writeFileSync(join(work, 'later.txt'), 'x\n')
    await relay.steerThread(id, 'EDIT_FILE more.txt=again')
    expect(get(id).tree!.path).toBe(path)
    expect(get(id).diff!.files.map((f) => f.path)).toEqual(['more.txt'])
    expect(existsSync(join(path, 'later.txt'))).toBe(true)
  })

  it('removes the copy when nothing changed or the thread is deleted', async () => {
    const none = await thread('Fix nothing really')
    await relay.approvePlan(none)
    expect(existsSync(get(none).tree!.path)).toBe(false)
    expect(threadState(get(none))).toBe('ready')
    const id = await thread('EDIT_FILE new.txt=hello')
    await relay.approvePlan(id)
    const path = get(id).tree!.path
    relay.deleteThread(id)
    await until(() => !existsSync(path))
    await until(() => git('worktree', 'list').trim().split('\n').length === 1)
  })

  it('works directly in a folder that is not a Git project', async () => {
    rmSync(join(work, '.git'), { recursive: true, force: true })
    const id = await thread('EDIT_FILE new.txt=hello')
    await relay.approvePlan(id)
    expect(get(id).tree).toBeUndefined()
    expect(file('new.txt')).toBe('hello\n')
  })
})

describe('opening a project folder', () => {
  const hook = (command: string) => { mkdirSync(join(work, '.claude'), { recursive: true }); writeFileSync(join(work, '.claude', 'settings.json'), JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command }] }] } })) }
  const asked = async () => { await until(() => relay.pendingApprovals().some((a) => a.risks)); return relay.pendingApprovals().find((a) => a.risks)! }

  it('asks once before anything runs, and again only when something changes', async () => {
    hook('echo one')
    const [a, b] = [await thread('EDIT_FILE x.txt=1'), await thread('EDIT_FILE y.txt=1')]
    const both = Promise.all([relay.approvePlan(a), relay.approvePlan(b)])
    const first = await asked()
    expect(first.risks).toMatchObject({ changed: false, list: [{ detail: 'echo one' }] })
    expect(git('worktree', 'list').trim().split('\n')).toHaveLength(1)
    expect(relay.pendingApprovals()).toHaveLength(1)
    relay.updateSession(chat, { permMode: 'full' })
    expect(relay.pendingApprovals()).toHaveLength(1)
    relay.resolveApproval(first.id, 'allow_once')
    await both
    expect([get(a).status, get(b).status]).toEqual(['done', 'done'])
    relay.updateSession(chat, { permMode: 'auto' })
    hook('echo two')
    const c = await thread('EDIT_FILE z.txt=1')
    const run = relay.approvePlan(c).catch(() => undefined)
    const next = await asked()
    expect(next.risks).toMatchObject({ changed: true, list: [{ detail: 'echo two' }] })
    relay.resolveApproval(next.id, 'deny')
    await run
    await until(() => get(c).status === 'failed')
    expect(existsSync(get(c).tree?.path ?? '/none')).toBe(false)
    expect((await relay.projectRisks(project)).allowed).toHaveLength(1)
  })
})

describe('changes nobody asked for', () => {
  const said = (id: string) => get(id).extras?.map((x) => x.file)

  it('are pointed out, and each is undone or kept by itself', async () => {
    const id = await thread('EDIT_FILE new.txt=hello EDIT_FILE extra.txt=more EDIT_FILE extra2.txt=again')
    await relay.approvePlan(id)
    await until(() => !!get(id).extras)
    expect(said(id)).toEqual(['extra.txt', 'extra2.txt'])
    await relay.settleExtra(id, get(id).extras![0]!.key, true)
    expect(get(id).diff!.files.map((f) => f.path)).toEqual(['extra2.txt', 'new.txt'])
    expect(said(id)).toEqual(['extra2.txt'])
    await relay.settleExtra(id, get(id).extras![0]!.key, false)
    expect(get(id).extras).toBeUndefined()
    const seen: string[] = []
    const inner = (relay as any).runTurnInner.bind(relay)
    ;(relay as any).runTurnInner = (r: any) => { seen.push(r.prompt); return inner(r) }
    await relay.steerThread(id, 'EDIT_FILE other.txt=x')
    expect(seen[0]).toContain('The user undid these parts')
    expect(seen[0]).toContain('extra.txt')
    await until(() => seen.some((x) => x.startsWith('Someone asked')))
    await new Promise((r) => setTimeout(r, 500))
    expect(get(id).extras).toBeUndefined()
    await relay.mergeThread(id)
    expect([existsSync(join(work, 'extra.txt')), existsSync(join(work, 'extra2.txt'))]).toEqual([false, true])
  })

  it('costs nothing for one change, or when it is turned off', async () => {
    const seen: string[] = []
    const inner = (relay as any).runTurnInner.bind(relay)
    ;(relay as any).runTurnInner = (r: any) => { seen.push(r.prompt); return inner(r) }
    await relay.approvePlan(await thread('EDIT_FILE extra.txt=more'))
    relay.setProjectMeta(project, { extras: false })
    await relay.approvePlan(await thread('EDIT_FILE new.txt=hello EDIT_FILE extra.txt=more'))
    await new Promise((r) => setTimeout(r, 500))
    expect(seen.filter((x) => x.startsWith('Someone asked'))).toEqual([])
  })
})

describe('who wrote a line', () => {
  it('is known after a merge, moves with the line, and goes with the merge', async () => {
    writeFileSync(join(work, 'notes.txt'), 'mine\n')
    const file = join(work, 'new.txt')
    expect(relay.fileLines(join(work, 'notes.txt'))).toBeNull()
    const id = await thread('EDIT_FILE new.txt=a-line-from-the-thread')
    await relay.approvePlan(id)
    await relay.mergeThread(id)
    writeFileSync(file, `by hand\n${readFileSync(file, 'utf8')}`)
    const found = relay.fileLines(file)!
    expect(found.of.slice(0, 2)).toEqual([null, 0])
    expect(found.chats[0]).toMatchObject({ planId: id, sessionId: chat, gone: false })
    expect(found.chats[0]!.said).toBeTruthy()
    expect(found.chats[0]!.asked).toContain('EDIT_FILE new.txt')
    writeFileSync(file, readFileSync(file, 'utf8').replace('by hand\n', ''))
    await relay.undoMergeThread(id)
    writeFileSync(file, 'a-line-from-the-thread\n')
    expect(relay.fileLines(file)).toBeNull()
  })
})

describe('the project brief', () => {
  it('passes one thread’s findings to the next, on the other provider too', async () => {
    const a = await thread('MAKE_BRIEF and EDIT_FILE new.txt=hello')
    await relay.approvePlan(a)
    expect(relay.db.listMessages(chat).at(-1)!.content).toBe('Finished.')
    expect(relay.brief(project)).toMatchObject([{ planId: a, decided: ['Money is stored in cents.'], open: ['The receipt page.'], files: ['new.txt'], state: 'ready' }])
    await relay.mergeThread(a)
    expect(relay.brief(project)[0].state).toBe('merged')
    relay.updateSession(chat, { model: 'gpt-6.2-sol' })
    const seen: string[] = []
    const inner = (relay as any).runTurnInner.bind(relay)
    ;(relay as any).runTurnInner = (r: any) => { seen.push(`${r.engine}\n${r.prompt}`); return inner(r) }
    await relay.approvePlan(await thread('Fix the receipt'))
    expect(seen[0]).toMatch(/^codex/)
    expect(seen[0]).toContain('Money is stored in cents.')
    expect(relay.editBrief(project, a, { decided: ['Edited.'] })[0].decided).toEqual(['Edited.'])
    expect(relay.editBrief(project, a, null).some((e) => e.planId === a)).toBe(false)
  })

  it('keeps what a thread asks the person, until it is answered or put aside', async () => {
    const ask = 'Should a saved card need its code again: always, or only on a new device?'
    const open = () => relay.brief(project)[0].open
    const id = await thread('MAKE_ASK')
    await relay.approvePlan(id)
    expect(get(id).asks).toEqual([ask])
    expect(threadState(get(id))).toBe('need')
    expect(open()).toEqual(['Needs an answer: ' + ask])
    await relay.steerThread(id, 'Only on a new device')
    expect(get(id).asks).toBeUndefined()
    expect(open()).toEqual([])
    expect(threadState(get(id))).toBe('ready')
    await relay.steerThread(id, 'MAKE_ASK again')
    relay.updateThread(id, { asks: [] })
    expect(get(id).asks).toBeUndefined()
    expect(open()).toEqual([])
  })

  it('keeps the thread’s worked example with its changes, and only for the changes it describes', async () => {
    const id = await thread('MAKE_EXAMPLE and EDIT_FILE new.txt=hello')
    await relay.approvePlan(id)
    expect(get(id).example).toBe('A 10% coupon on a 50.00 order with 10.00 shipping now gives 55.00. Before, it gave 54.00.')
    expect(relay.db.listMessages(chat).at(-1)!.content).toBe('The discount now leaves shipping out.')
    await relay.steerThread(id, 'EDIT_FILE new.txt=other')
    expect(get(id).example).toBeUndefined()
  })

  it('starts the first tasks as threads without asking again', async () => {
    relay.saveSettings({ autoApprove: false })
    const had = relay.db.listPlans(chat).length
    await relay.startTasks(chat, ['Explain how it is built', 'EDIT_FILE new.txt=hello'])
    for (let i = 0; i < 200 && relay.db.listPlans(chat).some((p) => p.status !== 'done'); i++) await new Promise((r) => setTimeout(r, 30))
    const made = relay.db.listPlans(chat)
    expect(made).toHaveLength(had + 2)
    expect(made.every((p) => p.status === 'done')).toBe(true)
    expect(existsSync(join(work, 'new.txt'))).toBe(false)
  })

  it('hides an empty block, also when the thread could not finish', async () => {
    for (const [text, status, answer] of [['Check the page EMPTY_BRIEF', 'done', 'Check the page'], ['BLOCKED_STEP EMPTY_BRIEF', 'failed', 'Missing required file']]) {
      const id = await thread(text)
      await relay.approvePlan(id)
      expect(get(id).status).toBe(status)
      const said = JSON.stringify([get(id), relay.db.listMessages(chat)])
      expect(said).toContain(answer)
      expect(said).not.toContain('<brief>')
    }
  })

  it('hides the block when a provider reports it as the error', () => {
    const error = 'Could not finish.\n\n<brief>\ndecided: Half done.\n</brief>'
    const res = (relay as any).noteFrom('p', { ok: false, text: '', error, usage: {} }, { text: '' })
    expect(res.error).toBe('Could not finish.')
  })

  it('reads and hides the block', () => {
    expect(takeBrief('Hi\n<brief>\ndecided: A\nopen: none\n</brief>')).toEqual({ text: 'Hi', note: { decided: ['A'], open: [] } })
    for (const t of ['Hi\n<br', 'Hi\n<brief>\ndeci']) expect(hideBrief(t)).toBe('Hi')
    expect(hideBrief('a < b')).toBe('a < b')
    expect(briefText([{ planId: 'x', sessionId: '', title: 'T', decided: ['D.'], open: [], files: ['a'], state: 'ready', at: 1 }])).toBe('- T: D. Changed a (not merged into the project yet).')
  })
})

describe('lining up, replying and racing', () => {
  it('starts a lined-up task when the first one finishes', async () => {
    const a = await thread('Fix the cart')
    const b = await thread('Update the help page', { after: a })
    expect(threadState(get(b))).toBe('lined')
    await relay.approvePlan(a)
    await until(() => get(b).status === 'done')
  })

  it('does not start it when the first one fails', async () => {
    const a = await thread('BLOCKED_STEP')
    const b = await thread('Update the help page', { after: a })
    await relay.approvePlan(a)
    expect(get(a).status).toBe('failed')
    await new Promise((r) => setTimeout(r, 150))
    expect(get(b)).toMatchObject({ status: 'draft', after: a })
    await relay.startLined(b)
    expect(get(b).status).toBe('done')
  })

  it('delivers a reply sent while the thread was working', async () => {
    const a = await thread('Fix the cart SLOW_500')
    const run = relay.approvePlan(a)
    await until(() => get(a).status === 'running')
    await relay.steerThread(a, 'also the footer')
    expect(get(a).queued).toEqual(['also the footer'])
    await run
    await until(() => get(a).status === 'done' && !get(a).queued?.length)
    expect(relay.db.listMessages(chat).at(-1)!.content).toContain('also the footer')
  })

  it('races both providers on one request, each in its own copy', async () => {
    await relay.send(chat, 'EDIT_FILE new.txt=hello', { race: true })
    const two = plans()
    expect(two.map((p) => p.rows[0].assignment.engine).sort()).toEqual(['claude', 'codex'])
    expect(new Set(two.map((p) => p.race)).size).toBe(1)
    await Promise.all(two.map((p) => relay.approvePlan(p.id)))
    expect(new Set(two.map((p) => get(p.id).tree!.path)).size).toBe(2)
    expect(sharedFiles(plans(), threadFiles)).toEqual([])
  })

  it('sends a message to the thread the user picked', async () => {
    const a = await thread('Fix the cart page')
    await relay.approvePlan(a)
    expect(relay.guessThread(project, 'the cart page is still slow').threadId).toBe(a)
    await relay.send(chat, 'and the footer', { threadId: a })
    expect(plans()).toHaveLength(1)
    expect(projectState(plans())).toBe('ready')
  })
})
