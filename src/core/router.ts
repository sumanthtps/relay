import type { Assignment, EngineId, EngineState, ModelInfo, PlanSubtask, SubtaskKind, Tier } from '../shared/types'
import { compareTier, effortForTier, preferredModel, supportedEffort, tierUp } from './catalog'
import { connectorIdForTool } from './connstatus'

export interface RoutingRule {
  id: string
  match: { kind?: SubtaskKind; connector?: string; keyword?: string }
  engine: EngineId | null
  modelId: string | null
  tier: Tier | null
  priority: number
}

export interface EngineView {
  engine: EngineId
  state: EngineState
  // Null until the tool has said how much is used.
  usedPercent: number | null
}

export interface RouteContext {
  catalog: ModelInfo[]
  engines: EngineView[]
  rules: RoutingRule[]
  preferEngine: EngineId
  needsImages?: (s: PlanSubtask) => boolean
  pinnedEngine?: (s: PlanSubtask) => EngineId | null
  connectorRoute?: (s: PlanSubtask) => { engine: EngineId; model?: string; label: string } | null
  writerEngine?: EngineId | null
  // The model you agreed to for this kind of step, after Auto compared them.
  learned?: (s: PlanSubtask) => string | null
}

export const KIND_DEFAULT_TIER: Record<SubtaskKind, Tier> = {
  connector_read: 'light',
  connector_write: 'light',
  search_code: 'light',
  summarize: 'light',
  extract: 'light',
  edit_small: 'mid',
  edit_multi: 'mid',
  refactor: 'mid',
  debug_hard: 'mid',
  test_write: 'mid',
  docs: 'mid',
  review: 'heavy',
  answer: 'mid'
}

export function connectorsOf(s: PlanSubtask): string[] {
  return [...new Set(s.toolsNeeded.flatMap((tool) => {
    const id = connectorIdForTool(tool)
    return id ? [id] : []
  }))]
}

export function baseTier(s: PlanSubtask): Tier {
  let tier = KIND_DEFAULT_TIER[s.kind] ?? s.suggestedTier ?? 'mid'
  if (s.difficulty >= 4 && compareTier(tier, 'mid') < 0) tier = 'mid'
  if (s.difficulty >= 4 && (s.kind === 'debug_hard' || s.kind === 'refactor' || s.kind === 'edit_multi')) tier = 'heavy'
  if (s.difficulty >= 5) tier = 'heavy'
  if (s.difficulty <= 1 && tier === 'mid' && (s.kind === 'docs' || s.kind === 'answer')) tier = 'light'
  if (connectorsOf(s).includes('chrome') && tier === 'light') tier = 'mid'
  return tier
}

function usable(view: EngineView | undefined): boolean {
  return !!view && (view.state === 'available' || view.state === 'near_limit')
}

export function pickEngine(ctx: RouteContext, tier: Tier, avoid: EngineId | null = null): EngineId | null {
  const views = ctx.engines.filter((v) => usable(v) && preferredModel(ctx.catalog, v.engine, tier))
  if (!views.length) return null
  const ranked = [...views].sort((a, b) => {
    if (avoid) {
      if (a.engine === avoid && b.engine !== avoid) return 1
      if (b.engine === avoid && a.engine !== avoid) return -1
    }
    const an = a.state === 'near_limit' ? 1 : 0
    const bn = b.state === 'near_limit' ? 1 : 0
    if (an !== bn) return an - bn
    if (tier !== 'heavy' && a.usedPercent !== null && b.usedPercent !== null && Math.abs(a.usedPercent - b.usedPercent) >= 25) return a.usedPercent - b.usedPercent
    if (a.engine === ctx.preferEngine) return -1
    if (b.engine === ctx.preferEngine) return 1
    return 0
  })
  return ranked[0].engine
}

function ruleMatches(rule: RoutingRule, s: PlanSubtask): boolean {
  if (rule.match.kind && rule.match.kind !== s.kind) return false
  if (rule.match.connector && !connectorsOf(s).includes(connectorIdForTool(`mcp__${rule.match.connector}__*`) ?? '')) return false
  if (rule.match.keyword && !`${s.title} ${s.goal}`.toLowerCase().includes(rule.match.keyword.toLowerCase())) return false
  return true
}

// Your rules, connectors, a second tool for reviews, and a plan that runs low all come first.
function learnedModel(s: PlanSubtask, ctx: RouteContext): ModelInfo | null {
  const id = connectorsOf(s).length ? null : ctx.learned?.(s)
  const m = id ? ctx.catalog.find((x) => x.id === id) : undefined
  if (!m || ctx.engines.find((e) => e.engine === m.engine)?.state !== 'available') return null
  const pinned = ctx.pinnedEngine?.(s)
  if ((pinned && pinned !== m.engine) || (s.kind === 'review' && ctx.writerEngine === m.engine)) return null
  return m
}

export function routeSubtask(s: PlanSubtask, ctx: RouteContext): Assignment {
  const rule = [...ctx.rules].sort((a, b) => b.priority - a.priority).find((r) => ruleMatches(r, s))
  let tier = baseTier(s)
  const reasons: string[] = []
  if (rule?.tier) {
    tier = rule.tier
    reasons.push('your rule')
  } else reasons.push(reasonForKind(s, tier))

  const route = ctx.connectorRoute?.(s)
  const asked = !route && s.askedEngine && usable(ctx.engines.find((e) => e.engine === s.askedEngine)) ? s.askedEngine : null
  const learned = rule || route || asked ? null : learnedModel(s, ctx)
  if (learned) {
    tier = learned.tier
    reasons.splice(0, reasons.length, 'learned on this Mac')
  }
  const pinned = route?.engine ?? ctx.pinnedEngine?.(s) ?? null
  let engine: EngineId | null = null
  if (rule?.engine && usable(ctx.engines.find((e) => e.engine === rule.engine))) engine = rule.engine
  if (learned) engine = learned.engine
  if (asked) {
    engine = asked
    reasons.splice(0, reasons.length, `you asked for ${asked === 'claude' ? 'Claude' : 'Codex'}`)
  }
  if (pinned) {
    engine = pinned
    reasons.push(route ? `${route.label} on ${pinned === 'claude' ? 'Claude Code' : 'Codex'}` : `needs ${pinned === 'claude' ? 'Claude Code' : 'Codex'}`)
  }
  if (!engine) {
    const avoid = s.kind === 'review' ? (ctx.writerEngine ?? null) : null
    engine = pickEngine(ctx, tier, avoid)
    if (avoid && engine && engine !== avoid) reasons.push('other tool reviews')
  }
  if (!engine) engine = ctx.engines.find(usable)?.engine ?? ctx.preferEngine

  const connectorModel = route?.model ? ctx.catalog.find((m) => m.id === route.model && m.engine === engine) : undefined
  if (route?.model && !connectorModel) throw new Error(`The selected model for ${route.label} is unavailable. Update it in Connectors.`)
  if (connectorModel && ctx.needsImages?.(s) && !connectorModel.images) throw new Error(`The selected model for ${route!.label} cannot read images. Choose another model in Connectors.`)
  let model = connectorModel ??
    (rule?.modelId && rule.engine === engine ? ctx.catalog.find((m) => m.id === rule.modelId && m.engine === engine) : null) ?? learned ?? preferredModel(ctx.catalog, engine, tier)
  if (!model) {
    let t: Tier | null = tier
    while (t && !model) {
      t = tierUp(t)
      if (t) model = preferredModel(ctx.catalog, engine, t)
    }
    model = model ?? ctx.catalog.find((m) => m.engine === engine && m.isDefault) ?? ctx.catalog.find((m) => m.engine === engine) ?? ctx.catalog[0]
    tier = model.tier
  }
  if (s.askedEngine && s.askedEngine !== engine) reasons.push(`${s.askedEngine === 'claude' ? 'Claude' : 'Codex'} could not take it`)
  if (ctx.needsImages?.(s) && !model.images) {
    const alt = ctx.catalog.find((m) => m.engine === engine && m.tier === tier && m.images)
    if (alt) model = alt
  }
  tier = model.tier
  return {
    subtaskId: s.id,
    engine,
    model: model.id,
    effort: supportedEffort(model, effortForTier(tier, s.difficulty)),
    tier,
    reason: reasons.filter(Boolean).join(', '),
    pinned: !!pinned,
    ...(connectorModel ? { modelPinned: true } : {})
  }
}

function reasonForKind(s: PlanSubtask, tier: Tier): string {
  switch (s.kind) {
    case 'connector_read':
      return 'connector lookup, no reasoning'
    case 'connector_write':
      return 'connector write, asks first'
    case 'search_code':
    case 'summarize':
    case 'extract':
      return 'read and summarise'
    case 'answer':
      return 'question'
    case 'review':
      return 'final review'
    default:
      return tier === 'heavy' ? 'hard step' : tier === 'mid' ? 'routine edit' : 'small step'
  }
}

export function routePlan(subtasks: PlanSubtask[], ctx: RouteContext, existing: Assignment[] = []): Assignment[] {
  const counts = { claude: 0, codex: 0 }
  for (const a of existing) counts[a.engine]++
  const out: Assignment[] = []
  const writers = new Map<string, Set<EngineId>>()
  for (const s of subtasks) {
    const upstream = new Set(s.dependsOn.flatMap((id) => [...(writers.get(id) ?? [])]))
    const writerEngine = upstream.size === 1 ? [...upstream][0] : ctx.writerEngine
    // Balance equally eligible workers. Rules, connector pins, review independence
    // and capacity checks still take precedence over this tie-breaker.
    const preferEngine = counts.claude === counts.codex ? ctx.preferEngine : counts.claude < counts.codex ? 'claude' : 'codex'
    const a = routeSubtask(s, { ...ctx, writerEngine, preferEngine })
    counts[a.engine]++
    writers.set(s.id, ['edit_small', 'edit_multi', 'refactor', 'debug_hard', 'test_write', 'docs'].includes(s.kind) ? new Set([a.engine]) : upstream)
    out.push(a)
  }
  return out
}

export const FAILOVER_PAIRS: Record<string, string> = {
  haiku: 'gpt-6-luna',
  sonnet: 'gpt-6.2-sol',
  opus: 'gpt-6.2-astra',
  'gpt-6-luna': 'haiku',
  'gpt-6.2-sol': 'sonnet',
  'gpt-6.1-terra': 'sonnet',
  'gpt-6.2-astra': 'opus',
  'gpt-6.3-astra': 'opus'
}

export function failoverAssignment(a: Assignment, ctx: RouteContext): Assignment | null {
  const other: EngineId = a.engine === 'claude' ? 'codex' : 'claude'
  if (a.pinned || !usable(ctx.engines.find((e) => e.engine === other))) return null
  const pairId = FAILOVER_PAIRS[a.model]
  const model = (pairId && ctx.catalog.find((m) => m.id === pairId)) || preferredModel(ctx.catalog, other, a.tier) || ctx.catalog.find((m) => m.engine === other && m.isDefault)
  if (!model) return null
  return { ...a, engine: other, model: model.id, tier: model.tier, effort: supportedEffort(model, a.effort), reason: `moved: ${a.engine === 'claude' ? 'Claude' : 'Codex'} limit reached`, pinned: false }
}

export function escalateAssignment(a: Assignment, ctx: RouteContext): Assignment | null {
  if (a.modelPinned) return null
  const next = tierUp(a.tier)
  if (!next) return null
  const model = preferredModel(ctx.catalog, a.engine, next)
  if (!model) return null
  return { ...a, tier: next, model: model.id, effort: supportedEffort(model, effortForTier(next, 3)), reason: `escalated from ${a.model}` }
}
