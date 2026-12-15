import { app, clipboard as clip } from 'electron'
const clipboard = clip as unknown as { writeText: (t: string) => void; read: () => Promise<unknown[]> }
import { readdirSync, statSync, readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, extname } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { Worker } from 'node:worker_threads'
import { mergeArtifacts, type scanArtifacts } from '../core/artifacts'
import type { Relay } from '../core/relay'
import { readConnectors, addConnector, removeConnector, PRIORITY_CONNECTORS } from '../core/connectors'
import { KNOWN, codexLogin } from '../core/connstatus'
import { INSTALL_COMMANDS } from '../core/env'
import { ghLogin, ghStatus } from '../core/review'
import type { ApprovalDecision, Effort, EngineId, OrchestratorMode, Profile, Settings } from '../shared/types'
import { hostname, platform, release, arch, homedir } from 'node:os'
import type { RoutingRule } from '../core/router'
import { fileUrl, isQuickLook, previewUrl, quickLook, VIDEO, AUDIO } from './preview'
import { sheetNames, readSheet } from './sheets'

const run = promisify(execFile)

export interface Host {
  browser: (action: import('../shared/types').BrowserAction) => Promise<string | void>
  openTerminal: (dir: string) => void
  openPathDefault: (p: string) => void
  saveFile: (name: string) => Promise<string | null>
  pickFolder: () => Promise<string | null>
  pickContext: () => Promise<string[]>
  pickFiles: () => Promise<string[]>
  openExternal: (url: string) => void
  reveal: (path: string) => void
  emit: (type: string, data: unknown) => void
}

const MIME: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' }
const VIEW_IMAGES = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.avif', '.bmp', '.ico'])

export function buildApi(relay: Relay, host: Host) {
  type Scan = Awaited<ReturnType<typeof scanArtifacts>>
  let scanner: Worker | undefined
  let running: Promise<Scan> | undefined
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
    browser: host.browser,
    state: () => ({
      settings: relay.getSettings(),
      projects: relay.db.listProjects(),
      sessions: relay.db.listSessions({}),
      engines: relay.engines.getStatus(),
      catalog: relay.catalog(),
      approvals: relay.pendingApprovals()
    }),
    refreshEngines: async () => {
      await relay.refreshEngines()
      return { engines: relay.engines.getStatus(), catalog: relay.catalog() }
    },
    saveSettings: (patch: Partial<Settings>) => relay.saveSettings(patch),
    openProject: async () => {
      const path = await host.pickFolder()
      return path ? relay.db.addProject(path) : null
    },
    addProject: (path: string) => relay.db.addProject(path),
    updateProject: (id: string, patch: { name?: string; pinned?: boolean }) => relay.db.updateProject(id, patch),
    removeProject: (id: string) => relay.db.removeProject(id),
    sessions: (opts: { projectId?: string | null; archived?: boolean; search?: string }) => relay.db.listSessions(opts),
    createSession: (o: { projectId: string | null; mode?: OrchestratorMode; model?: string; effort?: Effort }) => relay.createSession(o),
    updateSession: (id: string, patch: Record<string, unknown>) => relay.updateSession(id, patch as any),
    deleteSession: (id: string) => {
      relay.stop(id)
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
    openTerminalHere: (id: string) => host.openTerminal(relay.folderForRemote(id)),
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
    connectorStatus: (projectId: string | null, refresh = false) => relay.connectorStatus(relay.db.getProject(projectId)?.path ?? null, refresh),
    connectAction: async (id: string) => {
      const rows = await relay.connectorStatus(null)
      const row = rows.find((r) => r.id === id)
      if (!row) throw new Error('Unknown connector')
      if (row.action === 'account') { host.openExternal('https://claude.ai/settings/connectors'); return 'account' }
      if (row.action === 'codex_login' && relay.engines.codexCli.path && row.codex.name) { await codexLogin(relay.engines.codexCli.path, row.codex.name); await relay.connectorStatus(null, true); return 'logged_in' }
      if (row.action === 'add') {
        const k = KNOWN.find((x) => x.id === id)!
        const r = await addConnector({ claude: relay.engines.claudeCli.path, codex: relay.engines.codexCli.path }, { name: k.id, url: k.local?.url, command: k.local?.command }, { claude: true, codex: true })
        await relay.connectorStatus(null, true)
        if (r.claude?.startsWith('failed') && r.codex?.startsWith('failed')) throw new Error(r.claude)
        return 'added'
      }
      return 'none'
    },
    disconnectConnector: async (id: string) => {
      const rows = await relay.connectorStatus(null)
      const row = rows.find((r) => r.id === id)
      if (!row) return
      const bins = { claude: relay.engines.claudeCli.path, codex: relay.engines.codexCli.path }
      if (row.claude.name && !row.claude.account) await removeConnector(bins, row.claude.name, { claude: true, codex: false })
      if (row.codex.name) await removeConnector(bins, row.codex.name, { claude: false, codex: true })
      await relay.connectorStatus(null, true)
    },
    outputFolder: (sessionId: string) => { const o = relay.outputFolder(sessionId); try { mkdirSync(o.path, { recursive: true }) } catch { } return o },
    setOutputFolder: async (sessionId: string, mode: 'pick' | 'reset') => {
      if (mode === 'reset') return relay.setOutputFolder(sessionId, null)
      const p = await host.pickFolder()
      return p ? relay.setOutputFolder(sessionId, p) : relay.outputFolder(sessionId)
    },
    copyText: (text: string) => clipboard.writeText(text),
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
      const out: string[] = []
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
    send: async (id: string, text: string, imagePaths: string[] = [], forceMode?: OrchestratorMode, quote?: string | null, files: string[] = []) => {
      relay.checkSend(id)
      const images = imagePaths.map((path) => {
        const mediaType = MIME[extname(path).toLowerCase()]
        if (!mediaType || !statSync(path).isFile()) throw new Error(`Cannot attach ${path}`)
        if (statSync(path).size > 20_000_000) throw new Error('Images must be 20 MB or smaller.')
        return { path, mediaType, base64: readFileSync(path).toString('base64') }
      })
      relay.send(id, text, { images, forceMode, quote, files: files.filter((f) => existsSync(f)) }).catch((e) => host.emit('error', { sessionId: id, message: (e as Error).message }))
      return true
    },
    stop: (id: string, planId?: string) => relay.stop(id, planId),
    approvePlan: (planId: string) => {
      void relay.approvePlan(planId)
      return true
    },
    setAutoApprove: (id: string, enabled: boolean) => relay.setAutoApprove(id, enabled),
    cancelAutoApprove: (planId: string) => relay.cancelAutoApprove(planId),
    editPlanRow: (planId: string, rowId: string, patch: { model?: string; effort?: Effort; skip?: boolean }) => relay.editPlanRow(planId, rowId, patch),
    steerThread: (planId: string, text: string) => {
      relay.steerThread(planId, text).catch((e) => host.emit('error', { message: (e as Error).message }))
      return true
    },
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
    connectors: (projectId: string | null) => ({
      installed: readConnectors(relay.db.getProject(projectId)?.path ?? null),
      catalog: PRIORITY_CONNECTORS
    }),
    addConnector: async (id: string, targets: { claude: boolean; codex: boolean }) => {
      const c = PRIORITY_CONNECTORS.find((x) => x.id === id)
      if (!c) throw new Error('unknown connector')
      return addConnector({ claude: relay.engines.claudeCli.path, codex: relay.engines.codexCli.path }, { name: c.id, url: c.url, command: c.command }, targets)
    },
    addCustomConnector: (name: string, url: string, targets: { claude: boolean; codex: boolean }) =>
      addConnector({ claude: relay.engines.claudeCli.path, codex: relay.engines.codexCli.path }, { name, url }, targets),
    removeConnector: (name: string, targets: { claude: boolean; codex: boolean }) => removeConnector({ claude: relay.engines.claudeCli.path, codex: relay.engines.codexCli.path }, name, targets),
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
    addContextPaths: (projectId: string | null, paths: string[]) => {
      const have = new Set(relay.db.listPinned(projectId).map((i) => i.path))
      for (const p of paths) if (p && existsSync(p) && !have.has(p)) relay.db.pinItem(projectId, statSync(p).isDirectory() ? 'folder' : 'file', p)
      host.emit('context-changed', projectId)
      return relay.db.listPinned(projectId)
    },
    instructions: (projectId: string | null) => relay.projectInstructions(projectId),
    setInstructions: (projectId: string | null, text: string) => relay.setProjectInstructions(projectId, text),
    createSideChat: (parentId: string) => relay.createSideChat(parentId),
    sideChats: (parentId: string) => relay.listSideChats(parentId),
    schedules: () => relay.schedules(),
    saveSchedule: (t: Parameters<Relay['saveSchedule']>[0]) => relay.saveSchedule(t),
    deleteSchedule: (id: string) => relay.deleteSchedule(id),
    runSchedule: (id: string) => {
      void relay.runSchedule(id).catch((e) => host.emit('error', { message: (e as Error).message }))
      return true
    },
    artifacts: async () => {
      const { items, skipped, scanned } = await scan()
      return { items: mergeArtifacts([...relay.artifacts(), ...items]), skipped, scanned }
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
    memories: () => relay.memories(),
    addMemory: (text: string) => relay.addMemory(text, 'you'),
    editMemory: (id: string, text: string) => relay.editMemory(id, text),
    deleteMemory: (id: string) => relay.deleteMemory(id),
    importMemory: (text: string) => relay.importMemory(text),
    importMemoryFromTools: () => relay.importMemoryFromTools(),
    exportMemory: async () => {
      const target = await host.saveFile('relay-memory.zip')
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
    deleteAllLocalData: () => relay.deleteAllLocalData(),
    sessionStats: (id: string) => {
      const tpp = relay.engines.tokensPerPercent()
      const usage = relay.db.sessionUsage(id).map((u) => ({ ...u, percent: u.heavyEq / (tpp[u.engine as 'claude' | 'codex'] || 1) }))
      const msgs = relay.db.listMessages(id).filter((m) => m.role === 'assistant' && (m.meta as any)?.usage)
      const last = msgs[msgs.length - 1]
      const lu = (last?.meta as any)?.usage
      return { usage, lastContextTokens: lu ? lu.inputTokens + lu.cacheReadTokens + lu.cacheWriteTokens : null, lastModel: (last?.meta as any)?.model ?? null }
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
