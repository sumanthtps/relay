import { EventEmitter } from 'node:events'
import type { ChildProcess } from 'node:child_process'
import { CodexAppServer, codexLimitWindows } from './codex/engine'
import { claudeAuthStatus, claudeLogin, claudeLogout } from './claude/engine'
import { locateCli, compareVersions, MIN_VERSIONS, type CliInfo } from './env'
import { CLAUDE_CATALOG, FALLBACK_CODEX_CATALOG, codexCatalog } from './catalog'
import { DEFAULT_TOKENS_PER_PERCENT, TokensPerPercentCalibrator } from './estimator'
import type { EngineId, EngineState, EngineStatus, LimitWindow, ModelInfo } from '../shared/types'

export interface EngineManagerOptions {
  overrides: { claude: string | null; codex: string | null }
  nearLimitPercent: number
  initialTokensPerPercent?: Partial<Record<EngineId, number>>
  onLimitSnapshot?: (engine: EngineId, w: LimitWindow) => void
}

interface ClaudeLimitState {
  windows: Map<string, LimitWindow>
  exhaustedUntil: number | null
}

export class EngineManager extends EventEmitter {
  claudeCli: CliInfo = { name: 'claude', path: null, version: null, source: 'missing' }
  codexCli: CliInfo = { name: 'codex', path: null, version: null, source: 'missing' }
  codex: CodexAppServer | null = null
  catalog: ModelInfo[] = [...CLAUDE_CATALOG, ...FALLBACK_CODEX_CATALOG]
  private status: Record<EngineId, EngineStatus>
  private claudeLimits: ClaudeLimitState = { windows: new Map(), exhaustedUntil: null }
  private codexExhaustedUntil: number | null = null
  private overageMark = false
  private guessed: Record<EngineId, boolean> = { claude: false, codex: false }
  readonly calibrators: Record<EngineId, TokensPerPercentCalibrator>
  private claudeLoginProc: ChildProcess | null = null

  constructor(private opts: EngineManagerOptions) {
    super()
    const blank = (engine: EngineId): EngineStatus => ({
      engine,
      cliPath: null,
      cliVersion: null,
      cliSource: 'missing',
      signedIn: false,
      account: null,
      plan: null,
      state: 'missing',
      resetsAt: null,
      windows: [],
      credits: null,
      error: null
    })
    this.status = { claude: blank('claude'), codex: blank('codex') }
    this.calibrators = {
      claude: new TokensPerPercentCalibrator(opts.initialTokensPerPercent?.claude ?? DEFAULT_TOKENS_PER_PERCENT.claude),
      codex: new TokensPerPercentCalibrator(opts.initialTokensPerPercent?.codex ?? DEFAULT_TOKENS_PER_PERCENT.codex)
    }
  }

  setNearLimit(p: number): void {
    this.opts.nearLimitPercent = p
    this.recompute('claude')
    this.recompute('codex')
  }

  setOverrides(o: { claude: string | null; codex: string | null }): void {
    this.opts.overrides = o
  }

  getStatus(): EngineStatus[] {
    return [this.status.claude, this.status.codex]
  }

  statusOf(e: EngineId): EngineStatus {
    return this.status[e]
  }

  tokensPerPercent(): Record<EngineId, number> {
    return { claude: this.calibrators.claude.value, codex: this.calibrators.codex.value }
  }

  expireLimits(now = Date.now()): void {
    for (const engine of ['claude', 'codex'] as const) {
      const st = this.status[engine]
      const fresh = st.windows.filter((w) => !w.resetsAt || w.resetsAt > now)
      if (fresh.length === st.windows.length && (!st.resetsAt || st.resetsAt > now)) continue
      st.windows = fresh
      if (engine === 'claude') this.claudeLimits.windows = new Map(fresh.map((w) => [w.label, w]))
      this.recompute(engine)
    }
  }

  async refreshAll(): Promise<EngineStatus[]> {
    await Promise.all([this.refreshClaude(), this.refreshCodex()])
    return this.getStatus()
  }

  async refreshClaude(): Promise<EngineStatus> {
    const st = this.status.claude
    this.claudeCli = await locateCli('claude', this.opts.overrides.claude)
    st.cliPath = this.claudeCli.path
    st.cliVersion = this.claudeCli.version
    st.cliSource = this.claudeCli.source
    st.error = null
    if (!this.claudeCli.path) {
      st.signedIn = false
      this.recompute('claude')
      return st
    }
    if (this.claudeCli.version && compareVersions(this.claudeCli.version, MIN_VERSIONS.claude) < 0) st.error = `Claude Code ${this.claudeCli.version} is older than the tested ${MIN_VERSIONS.claude}`
    try {
      const auth = await claudeAuthStatus(this.claudeCli.path)
      const subscription = auth.loggedIn && auth.authMethod !== 'api_key' && auth.apiProvider !== 'console'
      st.signedIn = subscription
      st.account = auth.email ?? null
      st.plan = auth.subscriptionType ? cap(auth.subscriptionType) : auth.loggedIn ? 'Claude plan' : null
      if (auth.loggedIn && !subscription) st.error = 'Signed in with an API key. Thunder only uses your Claude plan: sign in with Claude.'
    } catch (e) {
      st.signedIn = false
      st.error = `Could not read sign-in state: ${(e as Error).message.slice(0, 200)}`
    }
    st.windows = [...this.claudeLimits.windows.values()]
    this.recompute('claude')
    return st
  }

  async refreshCodex(): Promise<EngineStatus> {
    const st = this.status.codex
    this.codexCli = await locateCli('codex', this.opts.overrides.codex)
    st.cliPath = this.codexCli.path
    st.cliVersion = this.codexCli.version
    st.cliSource = this.codexCli.source
    st.error = null
    if (!this.codexCli.path) {
      st.signedIn = false
      this.recompute('codex')
      return st
    }
    if (this.codexCli.version && compareVersions(this.codexCli.version, MIN_VERSIONS.codex) < 0) st.error = `Codex ${this.codexCli.version} is older than the tested ${MIN_VERSIONS.codex}`
    try {
      const server = await this.ensureCodex()
      const acct = await server.readAccount()
      const a = acct.account
      st.signedIn = a?.type === 'chatgpt'
      st.account = a?.type === 'chatgpt' ? a.email : null
      st.plan = a?.type === 'chatgpt' ? `ChatGPT ${cap(String(a.planType))}` : null
      if (a && a.type !== 'chatgpt') st.error = 'Codex is signed in with an API key. Thunder only uses your ChatGPT plan.'
      if (st.signedIn) {
        try {
          const models = await server.listModels()
          const cx = codexCatalog(models as any)
          if (cx.length) {
            this.catalog = [...CLAUDE_CATALOG, ...cx]
            this.emit('catalog', this.catalog)
          }
        } catch {
          void 0
        }
        await this.refreshCodexLimits()
      }
    } catch (e) {
      st.signedIn = false
      st.error = `Codex app-server failed: ${(e as Error).message.slice(0, 200)}`
    }
    this.recompute('codex')
    return st
  }

  async ensureCodex(): Promise<CodexAppServer> {
    if (!this.codexCli.path) throw new Error('codex is not installed')
    if (!this.codex) {
      this.codex = new CodexAppServer(this.codexCli.path)
      this.codex.on('notification', (method: string, params: any) => this.onCodexNotification(method, params))
      this.codex.on('exit', () => this.emit('codex-exit'))
    }
    await this.codex.start()
    return this.codex
  }

  async refreshCodexLimits(): Promise<void> {
    if (!this.codex) return
    try {
      const rl = await this.codex.readRateLimits()
      this.applyCodexSnapshot(rl.rateLimits)
    } catch (e) {
      this.status.codex.error = `Could not read Codex limits: ${(e as Error).message.slice(0, 120)}`
    }
  }

  private applyCodexSnapshot(snapshot: any): void {
    const prev = this.status.codex.windows
    const fresh = codexLimitWindows(snapshot)
    const merged = fresh.length ? fresh : prev
    this.status.codex.windows = merged
    const c = snapshot?.credits
    if (c) {
      this.status.codex.credits = c.unlimited
        ? { label: 'Credits', detail: 'Unlimited', exact: true, spendable: true }
        : c.hasCredits
          ? { label: 'Credits', detail: `${c.balance ?? '?'} left`, exact: true, spendable: Number(c.balance ?? 1) !== 0, ...(Number.isFinite(parseFloat(c.balance)) ? { left: parseFloat(c.balance) } : {}) }
          : { label: 'Credits', detail: 'None on this plan', exact: true }
    }
    if (merged[0]) this.calibrators.codex.observePercent(merged[0].usedPercent)
    for (const w of fresh) this.opts.onLimitSnapshot?.('codex', w)
    if (fresh.length && !snapshot?.rateLimitReachedType && fresh.every((w) => w.usedPercent < 100)) this.codexExhaustedUntil = null
    if (snapshot?.rateLimitReachedType) {
      const reset = merged.filter((w) => w.usedPercent >= 100).map((w) => w.resetsAt ?? 0)
      this.codexExhaustedUntil = reset.length ? Math.max(...reset) : Date.now() + 15 * 60_000
    }
    this.recompute('codex')
  }

  private onCodexNotification(method: string, params: any): void {
    if (method === 'account/rateLimits/updated') this.applyCodexSnapshot(params?.rateLimits)
    else if (method === 'account/updated') void this.refreshCodex().then(() => this.emit('status', this.getStatus()))
    else if (method === 'account/login/completed') {
      this.emit('codex-login', params)
      void this.refreshCodex().then(() => this.emit('status', this.getStatus()))
    }
    this.emit('codex-notification', method, params)
  }

  recordClaudeOverage(o: { status: string | null; reason: string | null; using: boolean }): void {
    const detail = o.using ? 'In use now' : o.status === 'allowed' || o.status === 'allowed_warning' ? 'Available' : o.reason === 'org_level_disabled' ? 'Turned off by your organisation' : o.status === 'rejected' ? 'Off' : (o.status ?? 'Unknown')
    this.status.claude.credits = { label: 'Extra usage', detail, exact: true, spendable: o.using || o.status === 'allowed' || o.status === 'allowed_warning', using: o.using }
    // Paying for extra usage means a limit is already used up, even when Claude Code still says "allowed".
    if (o.using) {
      const resets = [...this.claudeLimits.windows.values()].filter((w) => w.usedPercent >= 100 && w.resetsAt).map((w) => w.resetsAt!)
      if (resets.length) this.guessed.claude = false
      else if ((this.claudeLimits.exhaustedUntil ?? 0) <= Date.now()) this.guessed.claude = true
      this.claudeLimits.exhaustedUntil = Math.max(this.claudeLimits.exhaustedUntil ?? 0, ...resets) || (this.claudeLimits.windows.get('5-hour')?.resetsAt ?? Date.now() + 30 * 60_000)
      this.overageMark = true
    } else if (this.overageMark) {
      this.overageMark = false
      this.claudeLimits.exhaustedUntil = null
    }
    this.recompute('claude')
  }

  recordClaudeRateLimit(info: { status: string; resetsAt: number | null; limitType: string | null; utilization: number | null }): void {
    const lt = info.limitType ?? 'five_hour'
    const label = lt === 'five_hour' ? '5-hour' : lt.startsWith('seven_day') ? `Weekly${lt.length > 9 ? ' ' + lt.slice(10).replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()) : ''}` : lt.includes('week') ? 'Weekly' : lt
    const pct = info.status === 'rejected' ? 100 : info.utilization !== null ? (info.utilization <= 1 ? info.utilization * 100 : info.utilization) : info.status === 'allowed_warning' ? Math.max(this.opts.nearLimitPercent, this.claudeLimits.windows.get(label)?.usedPercent ?? 0) : (this.claudeLimits.windows.get(label)?.usedPercent ?? 0)
    const w: LimitWindow = { label, usedPercent: Math.round(pct), resetsAt: info.resetsAt ?? Date.now() + (label.startsWith('Weekly') ? 10080 : 300) * 60_000, windowMins: label.startsWith('Weekly') ? 10080 : 300, exact: info.utilization !== null, ...(info.resetsAt ? {} : { resetGuessed: true }) }
    this.claudeLimits.windows.set(label, w)
    if (info.status === 'rejected') {
      this.claudeLimits.exhaustedUntil = info.resetsAt ?? Date.now() + 30 * 60_000
      this.guessed.claude = !info.resetsAt
    }
    if (w.exact && label === '5-hour') this.calibrators.claude.observePercent(w.usedPercent)
    this.opts.onLimitSnapshot?.('claude', w)
    this.status.claude.windows = [...this.claudeLimits.windows.values()]
    this.recompute('claude')
  }

  seedClaudeWindows(list: LimitWindow[]): void {
    for (const w of list) if (w.exact && (!w.resetsAt || w.resetsAt > Date.now())) this.claudeLimits.windows.set(w.label, w)
    this.status.claude.windows = [...this.claudeLimits.windows.values()]
    this.recompute('claude')
  }

  markExhausted(engine: EngineId, resetsAt: number | null): void {
    // Codex names no time with the refusal, but its windows usually do.
    const known = resetsAt ?? Math.max(0, ...this.status[engine].windows.filter((w) => w.usedPercent >= 95 && !w.resetGuessed && (w.resetsAt ?? 0) > Date.now()).map((w) => w.resetsAt!))
    this.guessed[engine] = !known
    const until = known || Date.now() + 30 * 60_000
    if (engine === 'claude') this.claudeLimits.exhaustedUntil = until
    else this.codexExhaustedUntil = until
    this.recompute(engine)
  }

  addEstimatedClaudeUsage(heavyEq: number): void {
    this.calibrators.claude.addUsage(heavyEq)
    const w = this.claudeLimits.windows.get('5-hour')
    if (w && !w.exact) {
      w.usedPercent = Math.min(100, w.usedPercent + heavyEq / this.calibrators.claude.value)
      this.status.claude.windows = [...this.claudeLimits.windows.values()]
    } else if (!w) {
      this.claudeLimits.windows.set('5-hour', { label: '5-hour', usedPercent: heavyEq / this.calibrators.claude.value, resetsAt: Date.now() + 300 * 60_000, windowMins: 300, exact: false, resetGuessed: true })
      this.status.claude.windows = [...this.claudeLimits.windows.values()]
    }
    this.recompute('claude')
  }

  private recompute(engine: EngineId): void {
    const st = this.status[engine]
    const until = engine === 'claude' ? this.claudeLimits.exhaustedUntil : this.codexExhaustedUntil
    let state: EngineState
    if (!st.cliPath) state = 'missing'
    else if (!st.signedIn) state = 'signed_out'
    else if (until && until > Date.now()) state = 'exhausted'
    else {
      const maxUsed = Math.max(0, ...st.windows.map((w) => w.usedPercent))
      state = maxUsed >= 100 ? 'exhausted' : maxUsed >= this.opts.nearLimitPercent ? 'near_limit' : 'available'
    }
    if (until && until <= Date.now()) {
      if (engine === 'claude') this.claudeLimits.exhaustedUntil = null
      else this.codexExhaustedUntil = null
    }
    st.state = state
    st.resetsAt = state === 'exhausted' ? (until ?? Math.max(...st.windows.filter((w) => w.usedPercent >= 100 && w.resetsAt).map((w) => w.resetsAt as number), -Infinity)) : null
    if (st.resetsAt === -Infinity) st.resetsAt = null
    st.resetGuessed = state === 'exhausted' && (this.guessed[engine] || !st.resetsAt)
    this.emit('status', this.getStatus())
  }

  async startClaudeLogin(onUrl: (url: string) => void, onText: (t: string) => void): Promise<boolean> {
    if (!this.claudeCli.path) await this.refreshClaude()
    if (!this.claudeCli.path) throw new Error('Claude Code is not installed')
    this.claudeLoginProc?.kill()
    const { proc, output } = claudeLogin(this.claudeCli.path)
    this.claudeLoginProc = proc
    output.on('url', onUrl)
    output.on('text', onText)
    return new Promise((resolve) => {
      proc.on('exit', async () => {
        this.claudeLoginProc = null
        const st = await this.refreshClaude()
        resolve(st.signedIn)
      })
    })
  }

  submitClaudeLoginCode(code: string): void {
    this.claudeLoginProc?.stdin?.write(code.trim() + '\n')
  }

  cancelClaudeLogin(): void {
    this.claudeLoginProc?.kill()
    this.claudeLoginProc = null
  }

  async logout(engine: EngineId): Promise<void> {
    if (engine === 'claude' && this.claudeCli.path) await claudeLogout(this.claudeCli.path)
    if (engine === 'codex' && this.codex) await this.codex.logout()
    if (engine === 'claude') await this.refreshClaude()
    else await this.refreshCodex()
  }

  async startCodexLogin(deviceCode = false): Promise<{ loginId: string; url: string; code: string | null }> {
    const s = await this.ensureCodex()
    const r = await s.startLogin(deviceCode ? 'chatgptDeviceCode' : 'chatgpt')
    if (r.type === 'chatgpt') return { loginId: r.loginId, url: r.authUrl, code: null }
    if (r.type === 'chatgptDeviceCode') return { loginId: r.loginId, url: r.verificationUrl, code: r.userCode }
    throw new Error(`unexpected login response ${r.type}`)
  }

  async cancelCodexLogin(loginId: string): Promise<void> {
    if (this.codex) await this.codex.cancelLogin(loginId).catch(() => undefined)
  }

  async shutdown(): Promise<void> {
    this.claudeLoginProc?.kill()
    await this.codex?.stop()
  }
}

function cap(s: string): string {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s
}
