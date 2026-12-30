import type { Extra } from './extras'
import type { RepoRisk } from './repoRisk'
import type { Answered } from './answered'
import type { ThreadChecks } from './checks'
import type { CrossCheck } from './crossCheck'
import type { WorkStep } from './steps'
export type EngineId = 'claude' | 'codex'
export type Tier = 'light' | 'mid' | 'heavy'
export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max'
export type OrchestratorMode = 'off' | 'auto' | 'on'
export type PermMode = 'manual' | 'acceptEdits' | 'plan' | 'auto' | 'full'

export interface ModelInfo {
  engine: EngineId
  id: string
  label: string
  tier: Tier
  efforts: Effort[]
  defaultEffort: Effort
  images: boolean
  isDefault?: boolean
}

export type RelayEventKind = 'text' | 'thinking' | 'tool_call' | 'tool_result' | 'diff' | 'approval' | 'usage' | 'status' | 'error' | 'steps'

export interface RelayEvent {
  id: string
  sessionId: string
  subtaskId: string | null
  kind: RelayEventKind
  at: number
  payload: Record<string, unknown>
}

export interface Usage {
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  // The part of cacheWriteTokens kept for an hour, which costs more.
  cacheWriteLongTokens?: number
}

export interface LimitWindow {
  label: string
  usedPercent: number
  resetsAt: number | null
  windowMins: number | null
  exact: boolean
  // The provider did not say when it resets, so resetsAt is Thunder's own guess.
  resetGuessed?: boolean
}

export type EngineState = 'available' | 'near_limit' | 'exhausted' | 'signed_out' | 'missing'

export interface EngineStatus {
  engine: EngineId
  cliPath: string | null
  cliVersion: string | null
  cliSource: string
  signedIn: boolean
  account: string | null
  plan: string | null
  state: EngineState
  resetsAt: number | null
  resetGuessed?: boolean
  windows: LimitWindow[]
  // spendable: the plan can go past its limit on credits. left: Codex's balance, when it says.
  credits: { label: string; detail: string; exact: boolean; spendable?: boolean; using?: boolean; left?: number } | null
  error: string | null
}

export type SubtaskKind =
  | 'connector_read'
  | 'connector_write'
  | 'search_code'
  | 'summarize'
  | 'extract'
  | 'edit_small'
  | 'edit_multi'
  | 'refactor'
  | 'debug_hard'
  | 'test_write'
  | 'docs'
  | 'review'
  | 'answer'

export interface PlanSubtask {
  id: string
  title: string
  kind: SubtaskKind
  goal: string
  inputs: string[]
  dependsOn: string[]
  toolsNeeded: string[]
  difficulty: number
  acceptance: string
  suggestedTier: Tier
  // The tool you named for this step.
  askedEngine?: EngineId | null
}

export interface Assignment {
  subtaskId: string
  engine: EngineId
  model: string
  effort: Effort
  tier: Tier
  reason: string
  pinned: boolean
  modelPinned?: boolean
}

export interface UsageRange {
  low: number
  high: number
  confidence: 'low' | 'medium' | 'high'
}

export interface PlanRow extends PlanSubtask {
  role?: 'oracle' | 'implementer' | 'evaluator'
  skipRequested?: boolean
  queuedAt?: number
  startedAt?: number
  finishedAt?: number
  waitReason?: 'provider' | 'workspace'
  evidence?: StepEvidence
  // The model's own list for this step, as it last reported it.
  steps?: WorkStep[]
  dispute?: string
  previousFailure?: string
  revision?: number
  guidance?: string
  usage?: Usage
  answered?: Answered
  assignment: Assignment
  estimate: Record<EngineId, UsageRange>
  status: SubtaskStatus
  resultSummary: string | null
  attempts: number
}

export type SubtaskStatus = 'pending' | 'running' | 'done' | 'failed' | 'skipped' | 'blocked'
export type PlanStatus = 'draft' | 'approved' | 'running' | 'done' | 'failed' | 'cancelled' | 'paused'

export function stepKey(plan: Plan, row: PlanRow): string {
  return `${plan.id}/${row.id}${row.revision ? `/retry${row.revision}` : ''}`
}

export interface StepEvidence {
  usedTools?: boolean
  checks: { command: string; passed: boolean; output?: string }[]
  files: string[]
  reads?: string[]
  latest?: Record<string, { passed: boolean; output?: string }>
}

export type BuildAction = 'review' | 'continuous' | 'oracle' | 'evaluate' | 'remove'

export interface StepEdit {
  model?: string
  effort?: Effort
  skip?: boolean
  goal?: string
  acceptance?: string
}

// A thread's own copy of a Git project. Its changes stay there until the user merges them.
// Another repository a project works in, beside its own folder.
export interface ProjectRepo { name: string; path: string }
// The name is only there for a project's other repositories. Their files are shown as name/path.
export interface ThreadTree { root: string; sub: string; path: string; base: string; name?: string }
export interface ThreadDiff {
  files: { path: string; added: number; removed: number; status: string; diff: string }[]
  added: number
  removed: number
}

export interface Plan {
  // Held for a limit, and when it carries on.
  waitUntil?: number
  tree?: ThreadTree
  // One more copy for each other repository of the project.
  trees?: ThreadTree[]
  diff?: Omit<ThreadDiff, 'files'> & { files: Omit<ThreadDiff['files'][number], 'diff'>[] }
  checks?: ThreadChecks
  // What the other provider said about a bigger change.
  cross?: CrossCheck
  // One case worked through by the thread itself, for its changes as they are now.
  example?: string
  // What only the person can answer or do, in the thread's own words, until they have.
  asks?: string[]
  // Parts of the changes that go beyond the request, until each is kept or undone.
  extras?: Extra[]
  mergedAt?: number | null
  startedAt?: number
  finishedAt?: number
  after?: string
  race?: string
  queued?: string[]
  mergeAfter?: string | null
  reviewWaves?: boolean
  // Made by a scheduled task. "packages" installs its own instead of sharing the project's.
  upkeep?: 'changes' | 'packages'
  workspace?: string
  revision?: number
  pinned?: boolean
  resolvedAt?: number | null
  remindAt?: number | null
  request?: string
  // What the chat was about when a single thread started from it.
  context?: string
  requestMessageId?: string
  imagePaths?: string[]
  plannerModel?: string
  id: string
  sessionId: string
  version: number
  title: string
  status: PlanStatus
  rows: PlanRow[]
  planningUsage: Usage | null
  withinBudget: boolean
  autoApprove: boolean
  createdAt: number
}

export interface UserQuestion {
  id: string
  question: string
  options: { label: string; description: string }[]
  multiple: boolean
  secret: boolean
}

// Work held until a plan's limit resets. The key is the chat, or the thread it belongs to.
export interface Wait {
  kind: 'send' | 'steer' | 'plan'
  sessionId: string
  planId?: string
  messageId?: string
  text: string
  images?: string[]
  files?: string[]
  quote?: string | null
  forceMode?: OrchestratorMode
  // Where a message in a project was going.
  to?: { newThread?: boolean; threadId?: string | null; after?: string | null; race?: boolean; goal?: GoalDraft | null }
  // Part of the reply was written before the limit.
  partway?: boolean
  engines: EngineId[]
  until: number
  // The provider did not say when, so this is a guess.
  about: boolean
  // The guessed time has passed, but sending could cost credits, so a person says when.
  ask?: boolean
}

export interface GoalDraft { text: string; check?: string; cap: number }

// A finish line for a chat or a thread. Spending is counted in percent of a 5-hour window.
export interface Goal extends GoalDraft {
  state: 'working' | 'checking' | 'paused' | 'done'
  used: number
  rounds: number
  why?: string
  capped?: boolean
  left?: string
  same?: number
  since: number
}

export interface RewindFile { path: string; change: 'back' | 'changed' | 'removed'; added: number; removed: number }

export interface RewindPreview {
  files: RewindFile[]
  now: string | null
  // Why files cannot be put back at all.
  reason: string | null
  cannot: { path: string; why: string }[]
  ran: boolean
  messages: number
}

export interface Rewound { text: string; at: number; files: number; chat: boolean }

// A message waiting for the reply before it to finish.
export interface QueuedMessage {
  id: string
  text: string
  images: string[]
  files: string[]
  quote: string | null
  at: number
}

// One "Show me it works" run: a change tried in a private copy, with pictures from before and after.
export interface Shown {
  state: 'waiting' | 'starting' | 'trying' | 'before' | 'done' | 'failed'
  // What is happening now, or why it failed.
  note: string
  command: string
  works?: 'yes' | 'no' | 'unclear'
  summary?: string
  shots: { caption: string; after: string; before?: string; missing?: string; phone?: boolean }[]
  // Share of a plan's 5-hour window this used.
  percent?: number
  model?: string
  at: number
}
export interface ShowOffer { command: string; every: boolean; known: boolean }

// A shell beside a chat. Busy while a program runs in it.
export interface TermInfo { id: string; sessionId: string; n: number; busy: boolean }

// How much of what a model can hold a chat takes up. The model reads all of it for every message.
export interface ChatFill { tokens: number; window: number | null }

export interface Handover {
  // The same model starts again from the brief, because the user shortened the chat.
  short?: boolean
  brief: string
  whole: boolean
  words: number
  from: string
}

export interface ApprovalRequest {
  // Deleting, paying, sending, posting or another step that is hard to undo.
  danger?: boolean
  // When Thunder says yes by itself, in Auto.
  autoAt?: number
  questions?: UserQuestion[]
  // Places that look like a secret in what a push would send. Never the value.
  secrets?: { id: string; file: string; line: number; kind: string }[]
  // What a repository would do by itself, asked before Claude or Codex opens it.
  risks?: { folder: string; list: RepoRisk[]; changed: boolean }
  onceOnly?: boolean
  id: string
  sessionId: string
  subtaskId: string | null
  engine: EngineId
  tool: string
  summary: string
  input: unknown
  sideEffect: 'read' | 'write' | 'exec' | 'unknown'
  createdAt: number
}

export type ApprovalDecision = 'allow_once' | 'allow_session' | 'always' | 'deny'

export interface Project {
  id: string
  name: string
  path: string
  pinned: boolean
  createdAt: number
}

export interface Session {
  id: string
  projectId: string | null
  title: string
  mode: OrchestratorMode
  model: string
  engine: EngineId
  effort: Effort
  permMode: PermMode
  status: 'idle' | 'planning' | 'awaiting_approval' | 'running' | 'error'
  pinned: boolean
  archived: boolean
  nativeSessionId: string | null
  parentId: string | null
  createdAt: number
  updatedAt: number
}

export interface ChatMessage {
  id: string
  sessionId: string
  role: 'user' | 'assistant' | 'system'
  content: string
  meta: Record<string, unknown> | null
  createdAt: number
}

export type AccentColor = 'indigo' | 'violet' | 'rose' | 'amber' | 'green' | 'teal' | 'graphite'

export interface Settings {
  defaultMode: OrchestratorMode
  defaultModel: string
  defaultEngine: EngineId
  defaultEffort: Effort
  defaultPermMode: PermMode
  autoApprove: boolean
  reviewWaves?: boolean
  balancePlans?: boolean
  crossCheck?: boolean
  autoApproveDelaySec: number
  stallMinutes?: number
  nearLimitPercent: number
  maxWorkersPerEngine: number
  budgetPercentPerPlan: number
  theme: 'dark' | 'light' | 'system'
  accentColor: AccentColor
  claudePathOverride: string | null
  codexPathOverride: string | null
  onboarded: boolean
  interfaceFont: 'system' | 'inter' | 'serif' | 'mono'
  responseFont: 'match' | 'system' | 'inter' | 'serif' | 'mono'
  transcriptWidth: 'narrow' | 'medium' | 'wide'
  zoom: number
  motion: 'system' | 'reduce' | 'full'
  contrast: 'system' | 'more' | 'normal'
  popups: 'auto' | 'keep'
  virtualization: boolean
  scrollOnSend: boolean
  singleKey: boolean
  codeThemeLight: string
  codeThemeDark: string
  codeFont: string
  codeFontSize: number
  failover: boolean
  // When every plan is used up, hold the work and carry on after the reset.
  waitForReset: boolean
  globalInstructions: string
  // Whose assistant it is. Empty means the name on the profile.
  assistantName: string
  memorySearch: boolean
  memoryGenerate: boolean
  memorySensitive: boolean
  notifyDone: boolean
  notifyApproval: boolean
  // Control-Option-W adds the window in front to a message, from any app.
  windowKey: boolean
  scanCodexOutputs: boolean
  keepAwake: 'never' | 'power' | 'always'
  menuBar: 'off' | 'icon' | 'number'
  backupEvery: 'off' | 'day' | 'week'
  backupFolder: string | null
  versionCheck: boolean
  // Auto compares models on this Mac's own results, and asks before it changes one.
  learnModels: boolean
  // How much Thunder may spend each time you agree to use credits: dollars for Claude, credits for Codex.
  creditCap: Record<EngineId, number>
}

export const DEFAULT_SETTINGS: Settings = {
  defaultMode: 'auto',
  defaultModel: 'sonnet',
  defaultEngine: 'claude',
  defaultEffort: 'medium',
  defaultPermMode: 'auto',
  autoApprove: true,
  reviewWaves: false,
  autoApproveDelaySec: 10,
  nearLimitPercent: 80,
  maxWorkersPerEngine: 2,
  budgetPercentPerPlan: 25,
  theme: 'dark',
  accentColor: 'indigo',
  claudePathOverride: null,
  codexPathOverride: null,
  onboarded: false,
  interfaceFont: 'system',
  responseFont: 'match',
  transcriptWidth: 'medium',
  zoom: 100,
  motion: 'system',
  contrast: 'system',
  popups: 'auto',
  virtualization: true,
  scrollOnSend: true,
  singleKey: true,
  codeThemeLight: 'relay-paper',
  codeThemeDark: 'relay-night',
  codeFont: '',
  codeFontSize: 13,
  failover: true,
  waitForReset: true,
  globalInstructions: '',
  assistantName: '',
  memorySearch: false,
  memoryGenerate: false,
  memorySensitive: false,
  notifyDone: true,
  notifyApproval: true,
  windowKey: true,
  scanCodexOutputs: false,
  balancePlans: true,
  crossCheck: true,
  learnModels: true,
  keepAwake: 'power',
  menuBar: 'icon',
  backupEvery: 'off',
  backupFolder: null,
  versionCheck: true,
  creditCap: { claude: 5, codex: 100 }
}

export interface SharedNote {
  id: string
  title: string
  text: string
  source: 'you' | EngineId
  updatedAt: number
}

export interface MemoryItem {
  id: string
  text: string
  source: 'you' | 'chat' | 'import'
  sessionId: string | null
  createdAt: number
}

export interface EventStart { at: number; number: number; title: string; url: string; sessionId: string | null; why: string; byHand?: boolean }

// Starts work in a project when something happens to an issue on GitHub.
export interface EventRule {
  id: string
  repo: string
  on: 'opened' | 'labeled' | 'assigned'
  label: string
  projectId: string
  prompt: string
  anyone: boolean
  perDay: number
  enabled: boolean
  since: number
  seen: string[]
  started: EventStart[]
  lookedAt: number | null
  error: string | null
}

export interface ScheduledTask {
  id: string
  title: string
  prompt: string
  projectId: string | null
  model: string
  effort: Effort
  mode: OrchestratorMode
  every: 'hourly' | 'daily' | 'weekdays' | 'weekly'
  // For weekly: 0 is Sunday.
  day?: number
  time: string
  // Makes a change in a copy of the project and leaves it to be merged.
  upkeep?: 'changes' | 'packages' | null
  planId?: string | null
  result?: string | null
  enabled: boolean
  sessionId: string | null
  lastRun: number | null
  nextRun: number | null
  lastOutcome?: 'started' | 'done' | 'failed' | 'skipped' | null
  lastError?: string | null
  pausedReason?: string | null
}

// One chat that worked on a file.
export interface Touch {
  engine: EngineId
  sessionId: string
  title: string
  at: number
  native?: boolean
}

export interface ArtifactItem {
  story?: Touch[]
  gone?: boolean
  size?: number
  // The repository it is in, by name.
  repo?: string
  engine: EngineId
  native?: boolean
  imported?: boolean
  projectId?: string | null
  id: string
  sessionId: string
  sessionTitle: string
  kind: 'diff' | 'file'
  path: string
  at: number
  diff: string | null
}

export interface Profile {
  name: string
  callName: string
  greeting: boolean
  work: string
  photo: string | null
}

export type BrowserAction = { sid: string } & ({ kind: 'navigate'; url: string; fresh?: boolean } |
  { kind: 'bounds'; x: number; y: number; width: number; height: number } |
  { kind: 'tab' | 'close-tab'; tab: number } | { kind: 'shot'; n: number } | { kind: 'teach'; on: boolean } |
  { kind: 'hide' | 'menu-close' | 'close' | 'back' | 'forward' | 'reload' | 'stop' | 'quote' | 'devtools' | 'phone' | 'point' | 'give' | 'forget' })

export type WebAccess = 'use' | 'read' | 'no'
export interface WebSite { access: WebAccess; signIn: boolean }
export interface WebTab { id: number; url: string; title: string; loading: boolean; back: boolean; forward: boolean; error: string; failedUrl: string; lamp: '' | 'work' | 'done' | 'need'; guest: boolean; ext?: string }
export interface WebStep { do: 'press' | 'fill'; kind: string; label: string; url: string; text?: string; secret?: boolean }
export interface Chore {
  id: string
  name: string
  kind: 'steps' | 'watch'
  sessionId: string
  url: string
  steps: WebStep[]
  every: 'daily' | 'monthly' | null
  time: string
  day?: number
  lastRun: number | null
  nextRun: number | null
  lastError: string | null
}
export interface WebState { tabs: WebTab[]; active: number | null; held: boolean; why: string; phone: boolean; shots: number; taught: WebStep[] | null }

export interface FileRow { name: string; path: string; dir: boolean; size: number; at: number; read?: boolean }
export interface TidyMove { from: string; to: string }
export interface TidyPlan { root: string; moves: TidyMove[]; state: 'planned' | 'moved'; made: string[]; error: string | null }
export interface SkillHit { source: string; id: string; name: string; installs: number; checks: { by: string; risk: string }[]; have?: boolean }
export interface SkillText { sha: string; text: string; files: string[]; scripts: string[]; print: string }
export interface AddedSkill { source: string; id: string; sha: string; print: string; at: number; update?: string | null; edited?: boolean }
export interface Repeat { sessionId: string; texts: string[]; words: string[]; have: { name: string; invoke: string; description: string } | null }
