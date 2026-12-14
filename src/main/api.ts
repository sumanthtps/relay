import { readdirSync, statSync, readFileSync, existsSync } from 'node:fs'
import { join, extname } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { Relay } from '../core/relay'
import { readConnectors, addConnector, removeConnector, PRIORITY_CONNECTORS } from '../core/connectors'
import { INSTALL_COMMANDS } from '../core/env'
import type { ApprovalDecision, Effort, EngineId, OrchestratorMode, Settings } from '../shared/types'
import type { RoutingRule } from '../core/router'

const run = promisify(execFile)

export interface Host {
  pickFolder: () => Promise<string | null>
  pickFiles: () => Promise<string[]>
  openExternal: (url: string) => void
  reveal: (path: string) => void
  emit: (type: string, data: unknown) => void
}

const MIME: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' }

export function buildApi(relay: Relay, host: Host) {
  return {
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
    externalSessions: (projectId: string | null) => relay.externalSessions(projectId),
    importSession: (e: { engine: EngineId; nativeId: string; title: string }, projectId: string | null) => relay.importSession(e, projectId),
    send: async (id: string, text: string, imagePaths: string[] = [], forceMode?: OrchestratorMode) => {
      const images = imagePaths
        .filter((p) => existsSync(p) && MIME[extname(p).toLowerCase()])
        .map((p) => ({ path: p, mediaType: MIME[extname(p).toLowerCase()], base64: readFileSync(p).toString('base64') }))
      relay.send(id, text, { images, forceMode }).catch((e) => host.emit('error', { sessionId: id, message: (e as Error).message }))
      return true
    },
    stop: (id: string) => relay.stop(id),
    approvePlan: (planId: string) => {
      void relay.approvePlan(planId)
      return true
    },
    cancelAutoApprove: (planId: string) => relay.cancelAutoApprove(planId),
    editPlanRow: (planId: string, rowId: string, patch: { model?: string; effort?: Effort; skip?: boolean }) => relay.editPlanRow(planId, rowId, patch),
    rememberPlan: (planId: string) => relay.rememberPlanChoices(planId),
    planOnOneModel: (planId: string, model: string) => relay.runPlanOnOneModel(planId, model),
    planTotals: (planId: string) => {
      const p = relay.db.getPlan(planId)
      return p ? relay.planTotals(p) : null
    },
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
