export type EngineId = 'claude' | 'codex'
export type Tier = 'light' | 'mid' | 'heavy'
export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max'
export type OrchestratorMode = 'off' | 'auto' | 'on'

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

export type RelayEventKind = 'text' | 'thinking' | 'tool_call' | 'tool_result' | 'diff' | 'approval' | 'usage' | 'status' | 'error'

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
}

export interface LimitWindow {
  label: string
  usedPercent: number
  resetsAt: number | null
  windowMins: number | null
  exact: boolean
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
  windows: LimitWindow[]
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
}

export interface Assignment {
  subtaskId: string
  engine: EngineId
  model: string
  effort: Effort
  tier: Tier
  reason: string
  pinned: boolean
}

export interface UsageRange {
  low: number
  high: number
  confidence: 'low' | 'medium' | 'high'
}

export interface PlanRow extends PlanSubtask {
  assignment: Assignment
  estimate: Record<EngineId, UsageRange>
  status: SubtaskStatus
  resultSummary: string | null
  attempts: number
}

export type SubtaskStatus = 'pending' | 'running' | 'done' | 'failed' | 'skipped' | 'blocked'
export type PlanStatus = 'draft' | 'approved' | 'running' | 'done' | 'failed' | 'cancelled' | 'paused'

export interface Plan {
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

export interface ApprovalRequest {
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
  status: 'idle' | 'planning' | 'awaiting_approval' | 'running' | 'error'
  pinned: boolean
  archived: boolean
  nativeSessionId: string | null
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

export interface Settings {
  defaultMode: OrchestratorMode
  defaultModel: string
  defaultEngine: EngineId
  defaultEffort: Effort
  autoApprove: boolean
  autoApproveDelaySec: number
  nearLimitPercent: number
  maxWorkersPerEngine: number
  budgetPercentPerPlan: number
  theme: 'dark' | 'light' | 'system'
  claudePathOverride: string | null
  codexPathOverride: string | null
  onboarded: boolean
}

export const DEFAULT_SETTINGS: Settings = {
  defaultMode: 'auto',
  defaultModel: 'sonnet',
  defaultEngine: 'claude',
  defaultEffort: 'medium',
  autoApprove: true,
  autoApproveDelaySec: 3,
  nearLimitPercent: 80,
  maxWorkersPerEngine: 2,
  budgetPercentPerPlan: 25,
  theme: 'dark',
  claudePathOverride: null,
  codexPathOverride: null,
  onboarded: false
}
