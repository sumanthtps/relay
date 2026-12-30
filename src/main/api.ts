import { lookBack } from '../core/week'
import { stamp } from '../core/backup'
import type { Better, TrialPick } from '../shared/trial'
import { firstLook } from '../core/firstLook'
import type { CheckCommand } from '../shared/checks'
import { copiedFiles } from './copied'
import { barState, hideBar, sizeBar, stopDiaInBar } from './menubar'
import type { BarPlace } from '../shared/menuBar'
import type { GoalDraft } from '../shared/types'
import { addSpend, noSpend, type Spend } from '../shared/prices'
import { diaApi } from './dia'
import { localModelsApi } from './localModels'
import { z } from 'zod'
import type { LearnGroup } from '../shared/learn'
import type { JobId } from '../shared/jobModels'
import { installedModels } from '../core/localModels'
import { localModelInfo } from '../shared/localModels'
import { createExtension, type ExtensionDraft } from '../core/authoring'
import { app, shell, nativeImage, clipboard as clip } from 'electron'
import { lstat } from 'node:fs/promises'
const clipboard = clip as unknown as { writeText: (t: string) => void; read: () => Promise<unknown[]> }
import { rmSync, readdirSync, statSync, statfsSync, readFileSync, existsSync, mkdirSync, writeFileSync, cpSync } from 'node:fs'
import { join, extname } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { Worker } from 'node:worker_threads'
import { mergeArtifacts, type ClaudeImport, type scanArtifacts } from '../core/artifacts'
import { copyInto, findInside, firstWords, readLast, saveLast, stories, withState } from '../core/shelf'
import { readShelves, type ShelfState } from '../shared/shelf'
import type { Relay } from '../core/relay'
import { loadImages } from '../core/chat'
import type { ConnectorPreference } from '../core/connstatus'
import { ACCOUNT_PAGE, addServer, connectApp, parseServer, probeServer, removeApp } from '../core/connectors'
import type { Reach } from '../core/reach'
import type { ApiDraft, ApiRequest } from '../core/apis'
import { gitCommit, gitStage, gitRevert, gitPush, gitState, gitSwitch, openPr } from '../core/gitreview'
import type { FindingDisposition, ReviewConfig, ReviewMode } from '../core/codereview'
import type { GuidanceChange, GuidanceKind } from '../shared/reviewGuidance'
import type { DiffAnchor } from '../shared/reviewDiff'
import type { AppNote } from '../shared/reviewApps'
import { listPullQueue, mergesByViewer, type MergeCursor, type PullQueueKind } from '../core/pullQueues'
import { INSTALL_COMMANDS } from '../core/env'
import { ghLogin, ghStatus } from '../core/review'
import { listRepos, repoFolder } from '../core/repoFolder'
import { repoName } from '../shared/github'
import { DEFAULT_SETTINGS, type ApprovalDecision, type Effort, type StepEdit, type BuildAction, type EngineId, type OrchestratorMode, type Profile, type Settings } from '../shared/types'
import { hostname, platform, release, arch, homedir } from 'node:os'
import type { RoutingRule } from '../core/router'
import { fileUrl, isQuickLook, previewUrl, quickLook, VIDEO, AUDIO } from './preview'
import { sheetNames, readSheet } from './sheets'

const run = promisify(execFile)

// The tabs open in Chrome and Safari. Only their names and addresses come over, and only when asked.
async function outsideTabs(): Promise<{ app: string; title: string; url: string }[]> {
  const script = `
    const out = []
    for (const app of ['Google Chrome', 'Safari']) {
      const a = Application(app)
      if (!a.running()) continue
      for (const w of a.windows()) {
        try { for (const t of w.tabs()) out.push({ app, title: app === 'Safari' ? t.name() : t.title(), url: t.url() }) } catch (e) {}
      }
    }
    JSON.stringify(out)`
  let text = ''
  try { text = (await run('/usr/bin/osascript', ['-l', 'JavaScript', '-e', script], { timeout: 90_000 })).stdout }
  catch (e) {
    if (/-1743|not auth/i.test((e as Error).message)) throw new Error('macOS did not allow this. Turn it on in System Settings, under Privacy & Security, Automation.')
    throw new Error('Could not read the open tabs.')
  }
  return (JSON.parse(text) as { app: string; title: string; url: string }[]).filter((t) => /^https?:/i.test(t.url)).slice(0, 60)
}

export interface Host {
  trust: (id: number) => void
  untrust: (id: number) => void
  browser: (action: import('../shared/types').BrowserAction) => Promise<unknown>
  webExts: (action: import('../shared/webext').WebExtAction) => Promise<import('../shared/webext').WebExtState>
  openTerminal: (dir: string) => void
  terms: import('../core/terms').Terms
  frontWindow: () => Promise<import('./front-window').FrontWindow>
  windowKey: (on: boolean) => void
  openThreadWindow: (planId: string) => void
  openChatWindow: (sessionId: string) => void
  openProviderSettings: () => void
  openPlace: (place: BarPlace) => void
  restart: () => void
  setMenuState: (st: Record<string, boolean>) => void
  openPathDefault: (p: string) => Promise<void>
  saveFile: (name: string) => Promise<string | null>
  pickFolder: () => Promise<string | null>
  pickContext: () => Promise<string[]>
  pickFiles: () => Promise<string[]>
  pickAnyFiles: () => Promise<string[]>
  openExternal: (url: string) => void
  reveal: (path: string) => void
  emit: (type: string, data: unknown) => void
  emitTo: (sender: number, type: string, data: unknown) => void
}

const MIME: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' }
const VIEW_IMAGES = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.avif', '.bmp', '.ico'])

export function buildApi(relay: Relay, host: Host) {
  const dia = diaApi(relay, host.emit, host.emitTo, host)
  const reviewer = relay.codeReviewer
  let connecting: AbortController | undefined
  const connectorBins = () => ({ claude: relay.engines.claudeCli.path, codex: relay.engines.codexCli.path })
  type Scan = Awaited<ReturnType<typeof scanArtifacts>>
  const workFolders = () => relay.db.listProjects().flatMap((p) => [p.path, ...relay.repos(p.id).map((r) => r.path)])
  const claudeImports = () => relay.db.kvGet<ClaudeImport[]>('artifacts:claude') ?? []
  let scanner: Worker | undefined
  let running: Promise<Scan> | undefined
  let finding = 0
  function scan(): Promise<Scan> {
    if (running) return running
    const worker = scanner ??= new Worker(join(import.meta.dirname, 'artifacts.js'))
    running = new Promise<Scan>((resolve, reject) => {
      const onMessage = (msg: { progress?: unknown; result?: Scan; error?: string }) => {
        if (msg.progress) host.emit('artifact-progress', msg.progress)
        else if (msg.result) resolve(msg.result)
        else reject(new Error(msg.error))
      }
      const onError = (e: Error) => { scanner = undefined; reject(e) }
      worker.on('message', onMessage)
      worker.once('error', onError)
      worker.once('exit', () => { scanner = undefined; reject(new Error('Artifact scanner stopped. Refresh to retry.')) })
      worker.postMessage({ home: homedir(), documents: !!relay.getSettings().scanCodexOutputs })
      worker.unref()
    }).finally(() => {
      worker.removeAllListeners('message')
      worker.removeAllListeners('error')
      worker.removeAllListeners('exit')
      running = undefined
    })
    return running
  }
  return {
    ...dia,
    diaOpenProviderSettings: host.openProviderSettings,
    ...localModelsApi({
      emit: host.emit,
      prefs: (name) => relay.localPrefs(name),
      read: (key) => relay.db.kvGet(key),
      write: (key, value) => relay.db.kvSet(key, value),
      removed: (name) => {
        const id = localModelInfo(name).id
        const cfg = reviewer.config()
        if (cfg.reviewers.some((r) => r.model === id)) reviewer.setConfig({ reviewers: cfg.reviewers.filter((r) => r.model !== id) })
        if (relay.getSettings().defaultModel === id) relay.saveSettings({ defaultModel: DEFAULT_SETTINGS.defaultModel, defaultEngine: DEFAULT_SETTINGS.defaultEngine })
      }
    }),
    installedLocalModels: () => installedModels().catch(() => []),
    pickLocalAttachments: host.pickAnyFiles,
    browser: host.browser,
    webExts: host.webExts,
    files: (id: string, dir?: string) => relay.files(id, dir),
    findFiles: (id: string, words: string, dir?: string) => relay.findFiles(id, words, dir),
    filePlaces: () => {
      const cloud = join(homedir(), 'Library', 'CloudStorage')
      const drives = existsSync(cloud) ? readdirSync(cloud).filter((n) => n.startsWith('GoogleDrive-')).map((n, i, all) => ({ name: all.length > 1 ? `Google Drive (${n.slice(12)})` : 'Google Drive', path: join(cloud, n) })) : []
      const icloud = join(homedir(), 'Library', 'Mobile Documents', 'com~apple~CloudDocs')
      return [...(existsSync(icloud) ? [{ name: 'iCloud Drive', path: icloud }] : []), ...drives]
    },
    tidy: (id: string) => relay.tidy(id),
    changeTidy: (id: string, what: 'move' | 'cancel' | 'undo', moves?: import('../shared/types').TidyMove[]) => relay.changeTidy(id, what, moves),
    findSkills: (words: string) => relay.findSkills(words),
    skillText: (source: string, id: string) => relay.skillText(source, id),
    addSkill: (source: string, id: string, sha: string) => relay.addSkill(source, id, sha),
    skillOnce: (source: string, id: string, sha: string) => relay.skillOnce(source, id, sha),
    addedSkills: () => relay.addedSkills(),
    skillUpdates: () => relay.skillUpdates(),
    removeSkill: (id: string) => relay.removeSkill(id),
    refuseRepeat: (words: string[]) => relay.refuseRepeat(words),
    draftSkill: (texts: string[]) => relay.draftSkill(texts),
    writeSkill: (about: string, kind: 'skill' | 'command') => relay.writeSkill(about, kind),
    makeCommand: (d: { name: string; description: string; body: string }) => relay.makeCommand(d),
    makeSkill: (d: { name: string; description: string; body: string }) => relay.makeSkill(d),
    chores: () => relay.chores(),
    saveChore: (c: Parameters<Relay['saveChore']>[0]) => relay.saveChore(c),
    deleteChore: (id: string) => relay.deleteChore(id),
    runChore: (id: string) => relay.runChore(id, undefined),
    outsideTabs: () => outsideTabs(),
    webSites: () => relay.webSites(),
    setWebSite: (site: string, patch: Partial<import('../shared/types').WebSite>) => relay.setWebSite(site, patch),
    state: () => ({
      settings: relay.getSettings(),
      projects: relay.db.listProjects(),
      sessions: relay.db.listSessions({}),
      engines: relay.engines.getStatus(),
      catalog: relay.catalog(),
      approvals: relay.pendingApprovals(),
      waits: relay.waits(),
      goals: relay.goals()
    }),
    cancelWait: (key: string) => relay.cancelWait(key),
    goNow: (key: string) => void relay.goNow(key).catch((e) => host.emit('error', { message: (e as Error).message })),
    setGoal: (key: string, goal: GoalDraft) => relay.setGoal(key, goal),
    changeGoal: (key: string, change: 'pause' | 'resume' | 'clear', more?: number) => relay.changeGoal(key, change, more),
    rewindPreview: (id: string, messageId: string) => relay.rewindPreview(id, messageId),
    rewind: (id: string, messageId: string, o: { files: string[] | null; chat: boolean; now: string | null }) => relay.rewind(id, messageId, o),
    undoRewind: (id: string) => relay.undoRewind(id),
    refreshEngines: async () => {
      await relay.refreshEngines()
      return { engines: relay.engines.getStatus(), catalog: relay.catalog() }
    },
    saveSettings: (patch: Partial<Settings>) => {
      const saved = relay.saveSettings(patch)
      if ('windowKey' in patch) host.windowKey(saved.windowKey)
      return saved
    },
    frontWindow: () => host.frontWindow(),
    limitPace: () => relay.limitPace(),
    trials: () => relay.trials.list(),
    trialTasks: () => relay.trials.past(),
    trialCost: (p: TrialPick) => relay.trials.cost(p),
    trialStart: (p: TrialPick) => relay.trials.start(p),
    trialStop: () => relay.trials.stop(),
    trialChoose: (id: string, taskId: string, mine: Better) => relay.trials.choose(id, taskId, mine),
    newVersion: () => relay.newVersion(),
    hideVersion: () => relay.hideVersion(),
    lookForVersion: () => relay.lookForVersion(true),
    backupState: () => relay.backupState(),
    backupSave: async () => {
      const file = await host.saveFile(`Thunder ${stamp(Date.now())}.thunderbackup`)
      return file ? relay.backup(file.endsWith('.thunderbackup') ? file : `${file}.thunderbackup`) : null
    },
    backupFolder: async () => {
      const folder = await host.pickFolder()
      return folder ? relay.saveSettings({ backupFolder: folder }) : null
    },
    backupNow: () => relay.autoBackup(),
    backupOpen: async () => {
      const [file] = await host.pickAnyFiles()
      return file ? relay.openBackup(file) : null
    },
    backupRestore: (undo: boolean) => { relay.restoreBackup(undo === true); host.restart() },
    moveProject: async (id: string) => {
      const path = await host.pickFolder()
      return path ? relay.moveProject(id, path) : null
    },
    menuBarState: barState,
    menuBarStopDia: stopDiaInBar,
    menuBarHide: hideBar,
    menuBarSize: (width: number, height: number, sender?: number) => sizeBar(sender!, z.number().min(1).max(2000).parse(width), z.number().min(1).max(4000).parse(height)),
    menuBarOpen: (place: BarPlace) => { hideBar(); host.openPlace(place) },
    jobModels: () => relay.jobModels(),
    learned: () => relay.learned(),
    answerLearned: (group: LearnGroup, model: string, yes: boolean) => relay.answerLearned(group, z.string().max(100).parse(model), z.boolean().parse(yes)),
    forgetLearned: () => relay.forgetLearned(),
    setJobModel: (id: JobId, model: string | null) => relay.setJobModel(z.enum(['quick', 'edits', 'bugs', 'review']).parse(id), model),
    openProject: async () => {
      const path = await host.pickFolder()
      return path ? relay.db.addProject(path) : null
    },
    addProject: (path: string) => relay.db.addProject(path),
    pickProjectContext: () => host.pickContext(),
    lookAt: async (path: string) => {
      const p = z.string().max(4000).startsWith('/').parse(path)
      const look = await firstLook(p)
      const had = relay.db.listProjects().find((x) => x.path === p)
      return had ? { ...look, name: had.name, instructions: relay.projectInstructions(had.id), tasks: [], known: true } : look
    },
    githubRepos: () => listRepos(workFolders()),
    githubRepoFolder: (name: string) => {
      const ref = repoName(z.string().max(300).parse(name))
      if (!ref) throw new Error('That repository name is not valid.')
      return repoFolder(ref, workFolders())
    },
    startTasks: (id: string, tasks: string[]) => relay.startTasks(z.string().parse(id), z.array(z.string().trim().min(1).max(300)).max(5).parse(tasks)),
    createProject: async (o: { name: string; instructions?: string; paths?: string[] }) => {
      const name = String(o.name ?? '').trim().slice(0, 80)
      if (!name) throw new Error('Give the project a name')
      const paths = [...new Set((o.paths ?? []).filter((p) => typeof p === 'string' && p.startsWith('/') && existsSync(p)))]
      const folder = paths.find((p) => { try { return statSync(p).isDirectory() } catch { return false } })
      let root = folder
      if (!root) {
        root = join(homedir(), 'Documents', 'Thunder', 'Projects', name.replace(/[\\/:*?"<>|]+/g, '-'))
        mkdirSync(root, { recursive: true })
      }
      const existing = relay.db.listProjects().find((p) => p.path === root)
      const project = existing ?? relay.db.addProject(root, name)
      if (existing && existing.name !== name) relay.db.updateProject(existing.id, { name })
      if (o.instructions?.trim()) relay.setProjectInstructions(project.id, o.instructions.trim().slice(0, 20000))
      const have = new Set(relay.db.listPinned(project.id).map((i) => i.path))
      for (const p of paths) {
        if (p === root || have.has(p)) continue
        // Another Git folder is a repository the project's threads may change too.
        if (statSync(p).isDirectory() && await relay.addRepo(project.id, p).then(() => true, () => false)) continue
        let kind = 'file'
        try { kind = statSync(p).isDirectory() ? 'folder' : 'file' } catch { continue }
        relay.db.pinItem(project.id, kind, p)
      }
      relay.emit('context-changed', project.id)
      return { ...project, name }
    },
    updateProject: (id: string, patch: { name?: string; pinned?: boolean }) => relay.db.updateProject(id, patch),
    removeProject: (id: string) => relay.db.removeProject(id),
    projectMeta: (id: string) => relay.projectMeta(id),
    fileLines: (path: string) => relay.fileLines(path),
    ruleIdeas: (id: string) => relay.ruleIdeas(id),
    settleRule: (projectId: string, id: string, rule: string | null) => relay.settleRule(projectId, id, rule),
    projectRisks: (id: string) => relay.projectRisks(id),
    forgetRisks: (id: string) => relay.forgetRisks(id),
    setProjectMeta: (id: string, patch: Partial<import('../core/relay').ProjectMeta>) => relay.setProjectMeta(id, patch),
    revealPath: (p: string) => host.reveal(p),
    ensureMemoryFile: (projectId: string, name: 'CLAUDE.md' | 'AGENTS.md') => {
      const p = relay.db.getProject(projectId)
      if (!p) throw new Error('Project not found')
      const f = join(p.path, name)
      if (!existsSync(f)) writeFileSync(f, `# ${p.name}\n\n`)
      return f
    },
    sessions: (opts: { projectId?: string | null; archived?: boolean; search?: string }) => relay.db.listSessions(opts).filter((s) => !opts.archived || s.id !== relay.db.kvGet<string>('service:session')),
    createSession: (o: { projectId: string | null; mode?: OrchestratorMode; model?: string; effort?: Effort }) => relay.createSession(o),
    homeChat: () => relay.homeChat(),
    updateSession: (id: string, patch: Record<string, unknown>) => relay.updateSession(id, patch as any),
    deleteSession: (id: string) => {
      relay.stop(id)
      void relay.forgetChat(id)
      host.terms.forget(id)
      relay.db.deleteSession(id)
    },
    sessionDetail: (id: string) => relay.sessionDetail(id),
    recentPlans: () => relay.db.recentPlans(),
    setLastView: (v: { sessionId: string | null; planId: string | null }) => relay.db.kvSet('ui:last', v),
    lastView: () => {
      const v = relay.db.kvGet<{ sessionId: string | null; planId: string | null }>('ui:last')
      if (v?.sessionId && relay.db.getSession(v.sessionId)) return v
      const recent = relay.db.listSessions({})[0]
      return recent ? { sessionId: recent.id, planId: null } : null
    },
    remoteState: (id: string) => relay.remoteState(id),
    setRemote: (id: string, on: boolean) => relay.setRemote(id, on),
    answerRemote: (id: string, yes: boolean) => relay.remote.answer(id, yes),
    terms: (id: string) => host.terms.list(id),
    openTerm: (id: string, cols: number, rows: number) => host.terms.open(id, relay.folderForRemote(id), cols, rows),
    showTerm: (term: string) => host.terms.show(term),
    hideTerm: (term: string) => host.terms.hide(term),
    typeTerm: (term: string, text: string) => host.terms.type(term, String(text)),
    sizeTerm: (term: string, cols: number, rows: number) => host.terms.resize(term, cols, rows),
    seenTerm: (term: string, n: number) => host.terms.seen(term, n),
    clearTerm: (term: string) => host.terms.clear(term),
    closeTerm: (term: string) => host.terms.close(term),
    openTerminalAt: (dir: string) => { if (relay.db.listProjects().some((p) => p.path === dir)) host.openTerminal(dir) },
    chatInstructions: (id: string) => relay.chatInstructions(id),
    setChatInstructions: (id: string, text: string) => relay.setChatInstructions(id, text),
    chatFolder: (id: string) => relay.chatFolder(id),
    useRelayFolder: (id: string) => {
      const path = relay.useRelayFolder(id)
      host.emit('context-changed', id)
      return path
    },
    pickChatFolder: async (id: string) => {
      const p = await host.pickFolder()
      if (p) {
        relay.setChatFolder(id, p)
        host.emit('context-changed', id)
      }
      return p
    },
    chatOutputs: (id: string) => relay.chatOutputs(id),
    openPath: (p: string) => host.reveal(p),
    openInApp: (p: string) => host.openPathDefault(p),
    readFile: async (p: string) => {
      const st = statSync(p)
      const ext = extname(p).toLowerCase()
      const base = { path: p, size: st.size, mtime: st.mtimeMs }
      if (st.isDirectory()) return { kind: 'dir' as const, ...base, size: 0, entries: readdirSync(p).filter((n) => !n.startsWith('.')).slice(0, 300) }
      if (VIEW_IMAGES.has(ext)) return { kind: 'image' as const, ...base, url: fileUrl(p) }
      if (ext === '.pdf') return { kind: 'pdf' as const, ...base, url: fileUrl(p) }
      if (VIDEO[ext] || AUDIO[ext]) return { kind: 'media' as const, ...base, media: VIDEO[ext] ? ('video' as const) : ('audio' as const), url: fileUrl(p) }
      if (/^\.(xlsx|xlsm|xls|xlsb|ods|numbers)$/.test(ext)) {
        try { return { kind: 'sheet' as const, ...base, sheets: sheetNames(p), text: null as string | null, truncated: false } } catch { }
      }
      if (isQuickLook(ext)) {
        const html = await quickLook(p)
        return html ? { kind: 'office' as const, ...base, url: previewUrl(html) } : { kind: 'binary' as const, ...base }
      }
      const buf = readFileSync(p).subarray(0, 2_000_000)
      const binary = buf.subarray(0, 8000).includes(0)
      if (binary) return { kind: 'binary' as const, ...base }
      const text = buf.toString('utf8')
      const truncated = st.size > 2_000_000
      if (ext === '.csv' || ext === '.tsv') return { kind: 'sheet' as const, ...base, sheets: sheetNames(p), text, truncated }
      return { kind: 'text' as const, ...base, text, truncated }
    },
    readSheet: (p: string, index: number) => readSheet(p, index),
    logs: (sessionId: string) => relay.logs(sessionId),
    crConfig: () => reviewer.config(),
    crSetConfig: (patch: Partial<ReviewConfig>) => reviewer.setConfig(patch),
    crEditGuidance: (kind: GuidanceKind, change: GuidanceChange) => reviewer.editGuidance(kind, change),
    crList: () => reviewer.list(),
    crGet: (id: string) => reviewer.get(id),
    crPullQueue: (kind: Exclude<PullQueueKind, 'merged'>) => listPullQueue(kind),
    crMergePage: (cursor: MergeCursor | null) => mergesByViewer(cursor),
    crStart: (url: string, mode?: ReviewMode) => reviewer.start(url, undefined, mode),
    crStartMany: (urls: string[], mode?: ReviewMode) => reviewer.startMany(urls, mode),
    crPreflight: (urls: string[], mode?: ReviewMode, sessionId?: string) => reviewer.preflight(urls, mode, sessionId ? relay.chatFolder(sessionId) : undefined),
    crRerun: (id: string, files?: string[], onlyNew?: boolean) => reviewer.rerun(id, files, onlyNew),
    crChecks: (id: string) => reviewer.checks(id),
    crAddInline: (id: string, path: string, anchor: DiffAnchor, body: string) => reviewer.addInline(id, path, anchor, body),
    crDeleteInline: (id: string, commentId: string) => reviewer.deleteInline(id, commentId),
    crDisposition: (id: string, commentId: string, value: FindingDisposition | null) => reviewer.disposition(id, commentId, value),
    crStop: (id: string) => reviewer.stop(id),
    crDelete: (id: string) => reviewer.delete(id),
    crSend: (id: string, commentId: string) => reviewer.send(id, commentId),
    crSendReview: (id: string, event: 'COMMENT' | 'APPROVE' | 'REQUEST_CHANGES', ids: string[], summary?: string, channel?: string) => reviewer.sendReview(id, event, ids, summary, channel),
    crUndo: (key: string) => reviewer.undo(key),
    crAsk: (id: string, text: string, at?: { file: string; line: number }) => reviewer.ask(id, text, at),
    crProve: (id: string, commentId: string, sure?: boolean) => reviewer.prove(id, commentId, sure === true),
    crStopProof: (id: string, commentId: string) => reviewer.stopProof(id, commentId),
    crGuess: (id: string) => reviewer.guess(id),
    crStanding: (url: string, files: string[]) => reviewer.standing(url, files),
    crCommits: (url: string) => reviewer.commits(url),
    crCommitDiff: (url: string, sha: string) => reviewer.commitDiff(url, sha),
    crLater: (url: string, title: string, until: number | null) => reviewer.later(url, title, until),
    crSince: (id: string) => reviewer.since(id),
    crThreads: (url: string) => reviewer.threads(url),
    crAnswerThread: (url: string, commentId: number, text: string) => reviewer.answerThread(url, commentId, text),
    crResolveThread: (threadId: string, resolved: boolean) => reviewer.resolveThread(threadId, resolved),
    crCare: (url: string) => relay.prCare.get(url),
    crSetCare: (url: string, on: boolean) => relay.prCare.set(url, on),
    crCareAgain: (url: string) => { void relay.prCare.again(url) },
    crCareDecide: (url: string, id: string, send: boolean) => relay.prCare.decide(url, id, send),
    crPeople: (url: string) => reviewer.people(url),
    crAskPerson: (url: string, login: string) => reviewer.askPerson(url, login),
    crTryLocal: (model: string) => reviewer.tryLocal(model),
    crAddSource: (repo: string, link: string) => reviewer.addSource(repo, link),
    crEditSource: (repo: string, sourceId: string, on: boolean | null) => reviewer.editSource(repo, sourceId, on),
    crSyncApp: (repo: string) => reviewer.syncApp(repo),
    crAddNote: (repo: string, text: string) => reviewer.addNote(repo, text),
    crForgetNote: (repo: string, noteId: string) => reviewer.forgetNote(repo, noteId),
    crRestoreNote: (repo: string, note: AppNote) => reviewer.restoreNote(repo, note),
    crFix: async (id: string, commentId: string, said?: { file: string; line: number | null; text: string }, where?: 'copy' | 'folder') => {
      const folder = where === 'folder' ? await host.pickFolder() : null
      if (where === 'folder' && !folder) return null
      return reviewer.fixInThread(id, commentId, said, where && { copy: where === 'copy', folder: folder ?? undefined })
    },
    crRead: (url: string) => reviewer.read(url),
    crDraftReply: (id: string, file: string, line: number | null, thread: string) => reviewer.draftReply(id, file, line, thread),
    crUpdateComment: (id: string, commentId: string, patch: { title?: string; detail?: string; suggestion?: string | null; severity?: 'high' | 'medium' | 'low'; aside?: boolean }) => reviewer.updateComment(id, commentId, patch),
    crDiff: (id: string) => reviewer.diff(id),
    crFile: (id: string, path: string) => reviewer.fileAt(id, path),
    crStartLocal: (sessionId: string, mode?: ReviewMode) => reviewer.startLocal(relay.chatFolder(sessionId), sessionId, mode),
    crLatestLocal: async (sessionId: string) => { const st = await gitState(relay.chatFolder(sessionId)); return st.root ? reviewer.latestFor(st.root) : null },
    gitState: (sessionId: string) => gitState(relay.chatFolder(sessionId)),
    gitCommit: (sessionId: string, message: string) => gitCommit(relay.chatFolder(sessionId), message),
    gitStage: (sessionId: string, path: string, on: boolean) => gitStage(relay.chatFolder(sessionId), path, on),
    gitRevert: (sessionId: string, path: string) => gitRevert(relay.chatFolder(sessionId), path),
    gitPush: (sessionId: string, seen?: string[]) => gitPush(relay.chatFolder(sessionId), seen),
    gitSwitch: (sessionId: string, branch: string, create = false) => gitSwitch(relay.chatFolder(sessionId), branch, create),
    gitOpenPr: async (sessionId: string) => { const url = await openPr(relay.chatFolder(sessionId)); if (/^https:\/\//.test(url)) host.openExternal(url); return url },
    crReply: (id: string, commentId: string, text: string) => reviewer.reply(id, commentId, text),
    crResolve: (id: string, commentId: string, resolved: boolean) => reviewer.resolve(id, commentId, resolved),
    createExtension: (draft: ExtensionDraft) => {
      const result = createExtension(draft)
      relay.refreshExtensions()
      return result
    },
    extensions: async (sessionId: string | null, refresh = false) => {
      const s = sessionId ? relay.db.getSession(sessionId) : null
      let cwd = homedir()
      try { if (s) cwd = relay.chatFolder(s.id) } catch { }
      return relay.extensions(cwd, refresh)
    },
    react: (sessionId: string, messageId: string, emoji: string) => relay.react(sessionId, messageId, emoji),
    updateThread: (planId: string, patch: { title?: string; pinned?: boolean; resolved?: boolean; remindAt?: number | null; asks?: [] }) => relay.updateThread(planId, patch),
    deleteThread: (planId: string) => relay.deleteThread(planId),
    threadLink: (planId: string) => `thunder://thread/${planId}`,
    exportThread: async (planId: string) => {
      const plan = relay.db.getPlan(planId)
      if (!plan) throw new Error('Thread not found')
      const file = await host.saveFile(`${plan.title.replace(/[/:\\]/g, '-').slice(0, 60)}.md`)
      if (!file) return null
      writeFileSync(file, relay.threadMarkdown(planId))
      host.reveal(file)
      return file
    },
    openThreadWindow: (planId: string) => host.openThreadWindow(planId),
    openChatWindow: (sessionId: string) => host.openChatWindow(sessionId),
    revealChatFolder: (sessionId: string) => host.reveal(relay.chatFolder(sessionId)),
    forkSession: (sessionId: string) => {
      const src = relay.db.getSession(sessionId)
      if (!src) throw new Error('Chat not found')
      const copy = relay.createSession({ projectId: src.projectId, mode: src.mode, model: src.model, engine: src.engine, effort: src.effort, title: 'Fork of ' + src.title })
      for (const m of relay.db.listMessages(sessionId)) relay.db.addMessage({ sessionId: copy.id, role: m.role, content: m.content, meta: m.meta, createdAt: m.createdAt })
      relay.setChatInstructions(copy.id, relay.chatInstructions(sessionId))
      return relay.db.getSession(copy.id) ?? copy
    },
    exportChat: async (sessionId: string) => {
      const s = relay.db.getSession(sessionId)
      if (!s) throw new Error('Chat not found')
      const body = ['# ' + s.title, '', ...relay.db.listMessages(sessionId).filter((m) => m.role === 'user' || m.role === 'assistant').map((m) => `**${m.role === 'user' ? 'You' : 'Thunder'}**\n\n${m.content}\n`)].join('\n')
      const file = await host.saveFile(s.title.replace(/[\\/:*?"<>|]+/g, '-').slice(0, 80) + '.md')
      if (!file) return null
      writeFileSync(file, body)
      host.reveal(file)
      return file
    },
    menuState: (st: Record<string, boolean>) => host.setMenuState(st),
    getPlan: (planId: string) => relay.db.getPlan(planId),
    connectorStatus: (projectId: string | null, refresh = false) => relay.connectorStatus(relay.db.getProject(projectId)?.path ?? null, refresh),
    connectorInventory: (projectId: string | null, refresh = false) => relay.connectorInventory(relay.db.getProject(projectId)?.path ?? null, refresh),
    connectApp: async (projectId: string | null, id: string, engine: EngineId) => {
      const row = (await relay.connectorStatus(relay.db.getProject(projectId)?.path ?? null)).find((r) => r.id === id)
      connecting?.abort()
      const mine = connecting = new AbortController()
      try {
        const result = await connectApp(connectorBins(), row, id, engine, mine.signal)
        if (result === 'account') host.openExternal(ACCOUNT_PAGE[engine])
        return result
      } finally { if (connecting === mine) connecting = undefined }
    },
    stopConnecting: () => { connecting?.abort() },
    checkServer: (text: string) => probeServer(parseServer(text)),
    addConnectorServer: async (name: string, text: string, engine: EngineId) => {
      connecting?.abort()
      const mine = connecting = new AbortController()
      try { await addServer(connectorBins()[engine], engine, name, parseServer(text), mine.signal) } finally { if (connecting === mine) connecting = undefined }
    },
    removeConnectorServer: async (projectId: string | null, id: string, engine: EngineId) => {
      const row = (await relay.connectorStatus(relay.db.getProject(projectId)?.path ?? null)).find((r) => r.id === id)
      if (row) await removeApp(connectorBins(), row, engine)
    },
    apis: () => relay.apis.list(),
    saveApi: (projectId: string | null, draft: ApiDraft) => relay.saveApi(draft, relay.db.getProject(projectId)?.path ?? null),
    removeApi: (id: string) => relay.removeApi(id),
    testApi: (draft: ApiDraft, request: ApiRequest) => relay.apis.test(draft, request),
    callApi: (id: string, request: ApiRequest) => relay.apis.call(id, request),
    reach: () => relay.reach(),
    setReach: (patch: Partial<Reach>) => relay.setReach(patch),
    answerApp: (sessionId: string, noteId: string, on: boolean) => { relay.answerApp(sessionId, noteId, on).catch((e) => host.emit('error', { sessionId, message: (e as Error).message })) },
    useReport: (projectId: string | null) => relay.useReport(relay.db.getProject(projectId)?.path ?? homedir()),
    checkupDue: () => relay.checkupDue(),
    checkupSeen: () => relay.checkupSeen(),
    shareSkill: (name: string) => relay.shareSkill(name),
    skillCopies: (name: string) => relay.skillCopies(name),
    keepSkill: (name: string, engine: EngineId) => relay.keepSkill(name, engine),
    skillFile: async (sessionId: string | null, name: string) => {
      let cwd = homedir()
      try { if (sessionId) cwd = relay.chatFolder(sessionId) } catch { }
      const file = (await relay.extensions(cwd)).find((e) => e.name === name && e.path && extname(e.path) === '.md')?.path
      return file ? readFileSync(file, 'utf8').slice(0, 60_000) : null
    },
    setConnectorPreference: (projectId: string | null, id: string, preference: ConnectorPreference | null) =>
      relay.setConnectorPreference(relay.db.getProject(projectId)?.path ?? null, id, preference),
    outputFolder: (sessionId: string) => { const o = relay.outputFolder(sessionId); try { mkdirSync(o.path, { recursive: true }) } catch { } return o },
    setOutputFolder: async (sessionId: string, mode: 'pick' | 'reset') => {
      if (mode === 'reset') return relay.setOutputFolder(sessionId, null)
      const p = await host.pickFolder()
      return p ? relay.setOutputFolder(sessionId, p) : relay.outputFolder(sessionId)
    },
    copyText: (text: string) => clipboard.writeText(text),
    diaSaveMarkdown: async (name: string, body: string) => {
      if (!/^[\w-]{1,80}$/.test(name) || body.length > 2_000_000) throw Error('Dia export is too large or has an invalid name.')
      const file = await host.saveFile(name + '.md')
      if (!file) return false
      writeFileSync(file, body)
      return true
    },
    gonePaths: (paths: string[]) => paths.filter((p) => !existsSync(p)),
    savePastedImage: (base64: string, mime: string) => {
      const ext = mime === 'image/jpeg' ? 'jpg' : mime === 'image/gif' ? 'gif' : mime === 'image/webp' ? 'webp' : 'png'
      const dir = join(app.getPath('userData'), 'pastes')
      mkdirSync(dir, { recursive: true })
      const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)
      const file = join(dir, `Pasted image ${stamp}-${Math.random().toString(36).slice(2, 6)}.${ext}`)
      writeFileSync(file, Buffer.from(base64, 'base64'))
      return file
    },
    clipboardFiles: async () => {
      // Electron can miss some of several copied files, so macOS is asked directly as well.
      const out: string[] = await copiedFiles()
      const items: any[] = await (clipboard as any).read().catch(() => [])
      for (const it of items) {
        if (!it.types?.includes('text/uri-list')) continue
        const blob = await it.getType('text/uri-list')
        const text: string = typeof blob === 'string' ? blob : await blob.text()
        for (const line of text.split(/\r?\n/)) if (line.startsWith('file://')) out.push(decodeURIComponent(new URL(line).pathname))
      }
      return [...new Set(out)].filter((p) => existsSync(p))
    },
    thumbUrl: (p: string) => fileUrl(p),
    resolvePath: (sessionId: string | null, raw: string) => {
      const clean = raw.replace(/^[`'"]|[`'"]$/g, '').replace(/:(\d+)(:\d+)?$/, '')
      const s = sessionId ? relay.db.getSession(sessionId) : null
      const proj = s ? relay.db.getProject(s.projectId) : null
      const bases = [proj?.path, s ? (relay.db.kvGet<string>(`cwd:session:${s.parentId ?? s.id}`) ?? null) : null, homedir()].filter(Boolean) as string[]
      const rel = clean.replace(/^\.?\//, '')
      const direct = clean.startsWith('/') ? [clean, ...bases.map((b) => join(b, rel))] : clean.startsWith('~/') ? [join(homedir(), clean.slice(2))] : bases.map((b) => join(b, clean))
      const candidates = [...direct, ...direct.flatMap((c) => (extname(c) ? [] : [`${c}.md`, `${c}.mdx`, join(c, 'index.md')]))]
      return candidates.find((c) => existsSync(c)) ?? null
    },
    externalSessions: (projectId: string | null) => relay.externalSessions(projectId),
    importSession: (e: { engine: EngineId; nativeId: string; title: string }, projectId: string | null) => relay.importSession(e, projectId),
    send: async (id: string, text: string, imagePaths: string[] = [], forceMode?: OrchestratorMode, quote?: string | null, files: string[] = [], extra: { newThread?: boolean; threadId?: string | null; after?: string | null; race?: boolean; when?: 'now' | 'after'; goal?: GoalDraft | null; picture?: boolean } = {}) => {
      const kept = files.filter((f) => existsSync(f))
      if (extra.goal && extra.when && relay.isBusy(id)) relay.setGoal(id, extra.goal)
      if (extra.when && relay.isBusy(id)) return relay.post(id, text, { images: imagePaths, files: kept, quote, when: extra.when })
      relay.checkSend(id)
      const images = loadImages(imagePaths)
      relay.send(id, text, { images, forceMode, quote, files: kept, newThread: !!extra.newThread, threadId: extra.threadId, after: extra.after, race: extra.race, goal: extra.goal, picture: !!extra.picture }).catch((e) => host.emit('error', { sessionId: id, message: (e as Error).message }))
      return 'sent' as const
    },
    changeQueue: (id: string, item: string, change: 'remove' | 'first' | 'now') => relay.changeQueue(id, item, change),
    editMessage: (id: string, messageId: string, text: string) => {
      relay.editMessage(id, messageId, text).catch((e) => host.emit('error', { sessionId: id, message: (e as Error).message }))
    },
    showVersion: (id: string, messageId: string, n: number) => relay.showVersion(id, messageId, n),
    secondOpinion: (id: string, messageId: string) => relay.secondOpinion(id, messageId),
    bringBack: (sideId: string, messageId: string) => relay.bringBack(sideId, messageId),
    showOffer: (id: string, key: string) => relay.showOffer(id, key),
    showWorks: (id: string, key: string, how?: { command?: string; every?: boolean }) => relay.showWorks(id, key, how),
    setShowEvery: (id: string, key: string, every: boolean) => relay.setShowEvery(id, key, every),
    stopShow: (key: string) => relay.stopShow(key),
    shorten: (id: string) => relay.shorten(id),
    undoShorten: (id: string) => relay.undoShorten(id),
    setHandover: (id: string, patch: { brief?: string; whole?: boolean }) => relay.setHandover(id, patch),
    stop: (id: string, planId?: string) => relay.stop(id, planId),
    configureBuild: (id: string, action: BuildAction, target?: string) => relay.configureBuild(id, action, target),
    prepareRetry: (id: string, revise?: string) => relay.prepareRetry(id, revise),
    approvePlan: (planId: string, guidance?: string, wave?: number) => {
      void relay.approvePlan(planId, guidance, wave).catch((e) => host.emit('error', { message: e.message }))
      return true
    },
    setAutoApprove: (id: string, enabled: boolean) => relay.setAutoApprove(id, enabled),
    cancelAutoApprove: (planId: string) => relay.cancelAutoApprove(planId),
    setThreadModel: (planId: string, patch: { model?: string; effort?: Effort }, rowId?: string) => relay.setThreadModel(planId, patch, rowId),
    editPlanRow: (planId: string, rowId: string, patch: StepEdit) => relay.editPlanRow(planId, rowId, patch),
    steerThread: (planId: string, text: string, goal?: GoalDraft | null) => {
      if (goal) relay.setGoal(planId, goal)
      relay.steerThread(planId, text).catch((e) => host.emit('error', { message: (e as Error).message }))
      return true
    },
    addRepo: async (projectId: string, path?: string) => {
      const picked = path ?? await host.pickFolder()
      return picked ? relay.addRepo(projectId, picked) : null
    },
    removeRepo: (projectId: string, name: string) => relay.removeRepo(projectId, name),
    findChecks: (projectId: string) => relay.findChecks(projectId),
    setChecks: (projectId: string, on: boolean, steps: CheckCommand[]) => relay.setChecks(projectId, on, steps),
    checkThread: (planId: string) => { void relay.checkThread(planId).catch((e) => host.emit('error', { message: (e as Error).message })); return true },
    sendChecks: (planId: string) => { void relay.sendChecks(planId).catch((e) => host.emit('error', { message: (e as Error).message })); return true },
    settleExtra: (planId: string, key: string, undo: boolean) => relay.settleExtra(planId, key, undo),
    sendCross: (planId: string) => { void relay.sendCross(planId).catch((e) => host.emit('error', { message: (e as Error).message })); return true },
    skipChecks: (planId: string) => { relay.skipChecks(planId); return true },
    walkThread: (planId: string) => relay.walkThread(planId),
    threadChanges: (planId: string) => relay.threadChanges(planId),
    mergeThread: (planId: string) => relay.mergeThread(planId),
    undoMergeThread: (planId: string) => relay.undoMergeThread(planId),
    catchUpThread: (planId: string) => relay.catchUpThread(planId),
    mergeOrder: (planId: string, firstId: string | null) => relay.mergeOrder(planId, firstId),
    startLined: (planId: string) => { void relay.startLined(planId).catch((e) => host.emit('error', { message: (e as Error).message })); return true },
    guessThread: (projectId: string, text: string) => relay.guessThread(projectId, text),
    projectPlans: (projectId: string) => relay.projectPlans(projectId),
    raceBlocked: (projectId: string) => relay.raceBlocked(projectId),
    brief: (projectId: string) => relay.brief(projectId),
    editBrief: (projectId: string, planId: string, patch: { decided?: string[]; open?: string[] } | null) => relay.editBrief(projectId, planId, patch),
    rememberPlan: (planId: string) => relay.rememberPlanChoices(planId),
    planOnOneModel: (planId: string, model: string) => relay.runPlanOnOneModel(planId, model),
    planTotals: (planId: string) => {
      const p = relay.db.getPlan(planId)
      return p ? relay.planTotals(p) : null
    },
    answerQuestions: (id: string, values: string[][]) => relay.answerQuestions(id, values),
    resolveApproval: (id: string, d: ApprovalDecision) => relay.resolveApproval(id, d),
    rules: () => relay.db.listRules(),
    saveRule: (r: RoutingRule) => relay.db.saveRule(r),
    deleteRule: (id: string) => relay.db.deleteRule(id),
    allowRules: () => [...relay.db.allowRules()],
    removeAllowRule: (k: string) => relay.db.removeAllowRule(k),
    usage: () => relay.usageReport(),
    spend: (where: { projectId?: string | null; sessionId: string }) => relay.spendReport(where),
    sessionUsage: (id: string) => {
      const tpp = relay.engines.tokensPerPercent()
      return relay.db.sessionUsage(id).map((u) => ({ ...u, percent: u.heavyEq / (tpp[u.engine as 'claude' | 'codex'] || 1) }))
    },
    claudeLogin: () => {
      void relay.engines
        .startClaudeLogin(
          (url) => {
            host.emit('login', { engine: 'claude', url })
            host.openExternal(url)
          },
          (text) => host.emit('login', { engine: 'claude', text })
        )
        .then((ok) => host.emit('login', { engine: 'claude', done: true, ok }))
        .catch((e) => host.emit('login', { engine: 'claude', done: true, ok: false, error: (e as Error).message }))
      return true
    },
    claudeLoginCode: (code: string) => relay.engines.submitClaudeLoginCode(code),
    cancelClaudeLogin: () => relay.engines.cancelClaudeLogin(),
    codexLogin: async (deviceCode = false) => {
      const r = await relay.engines.startCodexLogin(deviceCode)
      if (!deviceCode) host.openExternal(r.url)
      return r
    },
    cancelCodexLogin: (id: string) => relay.engines.cancelCodexLogin(id),
    logout: (e: EngineId) => relay.engines.logout(e),
    installCommand: (e: EngineId) => INSTALL_COMMANDS[e],
    projectContext: async (projectId: string | null) => {
      const p = relay.db.getProject(projectId)
      if (!p || !existsSync(p.path)) return null
      const memory: { name: string; text: string }[] = []
      for (const name of ['CLAUDE.md', 'AGENTS.md']) {
        const f = join(p.path, name)
        if (existsSync(f)) memory.push({ name, text: readFileSync(f, 'utf8').slice(0, 4000) })
      }
      let branch: string | null = null
      try {
        branch = (await run('git', ['-C', p.path, 'rev-parse', '--abbrev-ref', 'HEAD'], { timeout: 5000 })).stdout.trim()
      } catch {
        branch = null
      }
      const files = safeList(p.path)
      return { project: p, memory, branch, files, pinned: relay.db.listPinned(p.id) }
    },
    pin: (projectId: string | null, path: string) => relay.db.pinItem(projectId, statSync(path).isDirectory() ? 'folder' : 'file', path),
    unpin: (id: string) => relay.db.unpinItem(id),
    pickImages: () => host.pickFiles(),
    addContext: async (projectId: string | null) => {
      const paths = await host.pickContext()
      const have = new Set(relay.db.listPinned(projectId).map((i) => i.path))
      for (const p of paths) if (!have.has(p)) relay.db.pinItem(projectId, statSync(p).isDirectory() ? 'folder' : 'file', p)
      host.emit('context-changed', projectId)
      return relay.db.listPinned(projectId)
    },
    contextItems: (projectId: string | null) => relay.db.listPinned(projectId),
    projectFiles: async (projectId: string) => {
      const store = join(relay.dataDir, 'project-files', projectId)
      const pins = new Set(relay.db.kvGet<string[]>(`pinned:context:${projectId}`) ?? [])
      const items = relay.db.listPinned(projectId).map((i) => {
        let size = 0, mtime = 0, isDir = i.kind === 'folder', exists = i.kind === 'drive'
        if (i.kind !== 'drive') try { const st = statSync(i.path); size = st.size; mtime = st.mtimeMs; isDir = st.isDirectory(); exists = true } catch { }
        return { ...i, name: i.kind === 'drive' ? 'Google Drive item' : i.path.split('/').pop() ?? i.path, size, mtime, isDir, exists, stored: i.path.startsWith(store + '/'), pinned: pins.has(i.path) }
      })
      let used = 0
      const walk = (d: string, depth: number) => { let n: string[] = []; try { n = readdirSync(d) } catch { return } for (const x of n) { const p = join(d, x); try { const st = statSync(p); if (st.isDirectory()) { if (depth < 4) walk(p, depth + 1) } else used += st.size } catch { } } }
      walk(store, 0)
      let free = 0
      try { const st = statfsSync(relay.dataDir); free = st.bavail * st.bsize } catch { }
      return { items, used, free, store }
    },
    uploadContext: async (projectId: string, mode: 'files' | 'folder') => {
      const picked = mode === 'folder' ? [await host.pickFolder()].filter(Boolean) as string[] : await host.pickAnyFiles()
      const store = join(relay.dataDir, 'project-files', projectId)
      mkdirSync(store, { recursive: true })
      for (const src of picked) {
        let dest = join(store, src.split('/').pop()!)
        for (let i = 2; existsSync(dest); i++) dest = join(store, src.split('/').pop()!.replace(/(\.[^.]*)?$/, ` ${i}$1`))
        cpSync(src, dest, { recursive: true })
        relay.db.pinItem(projectId, statSync(dest).isDirectory() ? 'folder' : 'file', dest)
      }
      relay.emit('context-changed', projectId)
      return picked.length
    },
    newContextFolder: (projectId: string, name: string) => {
      const clean = name.replace(/[/:\\]/g, '-').trim()
      if (!clean) throw new Error('Name the folder')
      const dir = join(relay.dataDir, 'project-files', projectId, clean)
      if (existsSync(dir)) throw new Error('A folder with that name exists')
      mkdirSync(dir, { recursive: true })
      relay.db.pinItem(projectId, 'folder', dir)
      relay.emit('context-changed', projectId)
      return dir
    },
    linkContextFolder: async (projectId: string) => {
      const p = await host.pickFolder()
      if (!p) return null
      if (!relay.db.listPinned(projectId).some((i) => i.path === p)) relay.db.pinItem(projectId, 'folder', p)
      relay.emit('context-changed', projectId)
      return p
    },
    addDriveContext: (projectId: string, url: string) => {
      if (!/^https:\/\/(drive|docs)\.google\.com\//.test(url)) throw new Error('Paste a Google Drive or Docs link')
      if (!relay.db.listPinned(projectId).some((i) => i.path === url)) relay.db.pinItem(projectId, 'drive', url)
      relay.emit('context-changed', projectId)
      return true
    },
    addContextFiles: (projectId: string, paths: string[], pin = false) => {
      const files = [...new Set(paths)].map((path) => {
        if (!existsSync(path)) throw new Error(`Cannot find ${path}. Check whether it was moved or deleted.`)
        return { path, folder: statSync(path).isDirectory() }
      })
      const have = new Set(relay.db.listPinned(projectId).map((i) => i.path))
      for (const { path, folder } of files) if (!have.has(path)) relay.db.pinItem(projectId, folder ? 'folder' : 'file', path)
      if (pin) {
        const key = `pinned:context:${projectId}`
        const pinned = relay.db.kvGet<string[]>(key) ?? []
        relay.db.kvSet(key, [...new Set([...pinned, ...paths])])
      }
      relay.emit('context-changed', projectId)
      return files.length
    },
    pinContext: (projectId: string, path: string, pinned: boolean) => {
      const list = new Set(relay.db.kvGet<string[]>(`pinned:context:${projectId}`) ?? [])
      if (pinned) list.add(path)
      else list.delete(path)
      relay.db.kvSet(`pinned:context:${projectId}`, [...list])
    },
    removeContext: async (projectId: string, id: string) => {
      const item = relay.db.listPinned(projectId).find((i) => i.id === id)
      if (!item) return
      relay.db.unpinItem(id)
      if (item.path.startsWith(join(relay.dataDir, 'project-files', projectId) + '/')) await shell.trashItem(item.path).catch(() => {})
      relay.emit('context-changed', projectId)
    },
    addContextPaths: (projectId: string | null, paths: string[]) => {
      const have = new Set(relay.db.listPinned(projectId).map((i) => i.path))
      for (const p of paths) if (p && existsSync(p) && !have.has(p)) relay.db.pinItem(projectId, statSync(p).isDirectory() ? 'folder' : 'file', p)
      host.emit('context-changed', projectId)
      return relay.db.listPinned(projectId)
    },
    instructions: (projectId: string | null) => relay.projectInstructions(projectId),
    setInstructions: (projectId: string | null, text: string) => relay.setProjectInstructions(projectId, text),
    askBehind: (id: string, text: string, m: { images?: string[]; files?: string[]; quote?: string | null }) => relay.askBehind(id, text, m),
    createSideChat: (parentId: string) => relay.createSideChat(parentId),
    sideChats: (parentId: string) => relay.listSideChats(parentId),
    focus: () => relay.focusTime.get(),
    startFocus: (minutes: number | null, later?: Record<string, number>) => relay.focusTime.start(minutes, later),
    endFocus: () => relay.focusTime.end(),
    weekBack: (weeks?: number) => lookBack(relay, Math.min(0, Math.round(Number(weeks) || 0))),
    tickets: () => relay.tickets.list(),
    startTicket: (o: { text: string; projectId: string; like?: string }) => relay.tickets.start(o),
    postTicket: (sessionId: string, text: string) => relay.tickets.post(sessionId, String(text ?? '')),
    skipTicket: (sessionId: string) => relay.tickets.skip(sessionId),
    eventRules: () => relay.githubEvents.list(),
    saveEventRule: (r: Parameters<Relay['githubEvents']['save']>[0]) => relay.githubEvents.save(r),
    deleteEventRule: (id: string) => relay.githubEvents.delete(id),
    startEventNow: (id: string, issue: number) => relay.githubEvents.startNow(id, issue),
    projectRepo: async (id: string) => { const p = relay.db.getProject(id); const at = p ? (await gitState(p.path).catch(() => null))?.remote : null; return at && /^[\w.-]+\/[\w.-]+$/.test(at) ? at : '' },
    appRules: () => relay.appRules.list(),
    saveAppRule: (r: Parameters<Relay['appRules']['save']>[0]) => relay.appRules.save(r),
    deleteAppRule: (id: string) => relay.appRules.delete(id),
    startAppRuleNow: (id: string, key: string) => relay.appRules.startNow(id, key),
    later: () => relay.later.state(),
    saveLater: (o: Parameters<Relay['later']['save']>[0]) => relay.later.save(o),
    deleteLater: (id: string) => relay.later.delete(id),
    setLater: (o: Parameters<Relay['later']['set']>[0]) => relay.later.set(o),
    runLater: (id: string) => relay.later.start(id),
    schedules: () => relay.schedules(),
    saveSchedule: (t: Parameters<Relay['saveSchedule']>[0]) => relay.saveSchedule(t),
    deleteSchedule: (id: string) => relay.deleteSchedule(id),
    runSchedule: (id: string) => {
      void relay.runSchedule(id).catch((e) => host.emit('error', { message: (e as Error).message }))
      return true
    },
    artifacts: async () => {
      const { items, skipped, scanned } = await scan()
      const all = [...relay.artifacts(), ...items]
      const found = withState(mergeArtifacts(all, claudeImports()), stories(all, relay.db.allNativeIds()))
      void saveLast(relay.dataDir, found).catch(() => {})
      return { items: found, skipped, scanned }
    },
    shelfLast: () => readLast(relay.dataDir),
    shelf: () => readShelves(relay.db.kvGet('shelf')),
    saveShelf: (next: ShelfState) => {
      const saved = readShelves(next)
      relay.db.kvSet('shelf', saved)
      host.emit('shelf', saved)
      return saved
    },
    shelfWords: (path: string) => firstWords(path),
    // A newer search stops the one before it.
    shelfFind: (find: string[], paths: string[]) => { const turn = ++finding; return findInside(find, paths, () => turn === finding) },
    shelfCopy: async (paths: string[]) => {
      const folder = await host.pickFolder()
      return folder ? { folder, ...await copyInto(paths, folder) } : null
    },
    artifactThumbnail: async (path: string, large = false) => {
      if (!/\.(png|jpe?g|gif|webp|avif|bmp|tiff?|heic|pdf|docx?|pptx?|xlsx?|key|pages|numbers|txt|md|rtf)$/i.test(path)) return null
      try {
        const st = await lstat(path)
        if (!st.isFile() || st.size > 50_000_000) return null
        const image = await nativeImage.createThumbnailFromPath(path, large ? { width: 420, height: 420 } : { width: 200, height: 104 })
        return image.isEmpty() ? null : image.toDataURL()
      } catch { return null }
    },
    importClaudeArtifacts: async () => {
      const paths = await host.pickAnyFiles()
      if (!paths.length) return false
      const at = Date.now()
      const imports = new Map(claudeImports().map((entry) => [entry.path, entry]))
      for (const path of paths) imports.set(path, { path, at })
      relay.db.kvSet('artifacts:claude', [...imports.values()])
      return true
    },
    removeClaudeImport: (path: string) => {
      relay.db.kvSet('artifacts:claude', claudeImports().filter((entry) => entry.path !== path))
      return true
    },
    postReview: (sessionId: string, messageId: string, include: number[]) => relay.postPrReview(sessionId, messageId, include),
    githubStatus: () => ghStatus(),
    githubLogin: () => {
      const ev = ghLogin()
      ev.on('code', (code: string, url: string) => {
        host.emit('login', { engine: 'github', code, url })
        host.openExternal(url)
      })
      ev.on('done', (ok: boolean, error: string | null) => host.emit('login', { engine: 'github', done: true, ok, error }))
      return true
    },
    sharedNotes: (sessionId: string) => relay.sharedNotes(sessionId),
    saveNote: (sessionId: string, id: string | null, title: string, text: string) => relay.saveNote(sessionId, id, title, text),
    deleteNote: (sessionId: string, id: string) => relay.deleteNote(sessionId, id),
    moveRemembered: (sessionId: string, messageId: string, where: 'all' | 'here' | 'none') => relay.moveRemembered(sessionId, messageId, where),
    memories: () => relay.memories(),
    addMemory: (text: string) => relay.addMemory(text, 'you'),
    editMemory: (id: string, text: string) => relay.editMemory(id, text),
    deleteMemory: (id: string) => relay.deleteMemory(id),
    importMemory: (text: string) => relay.importMemory(text),
    importMemoryFromTools: () => relay.importMemoryFromTools(),
    exportMemory: async () => {
      const target = await host.saveFile('thunder-memory.zip')
      if (!target) return null
      await relay.exportMemory(target)
      host.reveal(target)
      return target
    },
    setGlobalInstructions: (text: string) => relay.setGlobalInstructions(text),
    profile: () => relay.profile(),
    saveProfile: (p: Partial<Profile>) => relay.saveProfile(p),
    pickPhoto: async () => {
      const files = await host.pickFiles()
      const f = files[0]
      if (!f) return null
      const mime = MIME[extname(f).toLowerCase()]
      if (!mime || mime === 'image/gif') throw new Error('Use a PNG, JPEG or WebP image')
      if (statSync(f).size > 10 * 1024 * 1024) throw new Error('The photo must be 10 MB or smaller')
      return relay.saveProfile({ photo: `data:${mime};base64,${readFileSync(f).toString('base64')}` })
    },
    device: () => ({ name: hostname(), platform: `${platform()} ${release()}`, arch: arch(), engines: relay.engines.getStatus().map((e) => ({ engine: e.engine, version: e.cliVersion, path: e.cliPath, source: e.cliSource })) }),
    testNotification: () => host.emit('test-notification', null),
    deleteAllLocalData: async () => { await relay.deleteAllLocalData(); rmSync(join(app.getPath('userData'), 'pastes'), { recursive: true, force: true }) },
    sessionStats: (id: string) => {
      const tpp = relay.engines.tokensPerPercent()
      const usage = relay.db.sessionUsage(id).map((u) => ({ ...u, percent: u.heavyEq / (tpp[u.engine as 'claude' | 'codex'] || 1) }))
      const spend: Record<string, Spend> = {}
      for (const r of relay.db.usageRows(0, { sessionId: id })) addSpend(spend[r.engine] ??= noSpend(), r.engine, r.model, r.tokens)
      const msgs = relay.db.listMessages(id).filter((m) => m.role === 'assistant' && (m.meta as any)?.usage)
      const last = msgs[msgs.length - 1]
      const lu = (last?.meta as any)?.usage
      return { usage, spend, lastContextTokens: lu ? lu.inputTokens + lu.cacheReadTokens + lu.cacheWriteTokens : null, lastModel: (last?.meta as any)?.model ?? null }
    },
    openExternal: (url: string) => host.openExternal(url),
    reveal: (path: string) => host.reveal(path)
  }
}

function safeList(dir: string): { name: string; isDir: boolean; mtime: number }[] {
  try {
    return readdirSync(dir)
      .filter((n) => !n.startsWith('.') && n !== 'node_modules')
      .slice(0, 300)
      .map((n) => {
        const st = statSync(join(dir, n))
        return { name: n, isDir: st.isDirectory(), mtime: st.mtimeMs }
      })
      .sort((a, b) => b.mtime - a.mtime)
  } catch {
    return []
  }
}

export type RelayApi = ReturnType<typeof buildApi>
