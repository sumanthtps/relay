import { overLine, type FocusOver } from '../../shared/focus'
import type { Trial } from '../../shared/trial'
import { assistantTitle } from '../../shared/assistant'
import { useSyncExternalStore } from 'react'
import { localModelInfo, localModelName, type ChatModelInfo, type InstalledModel } from '../../shared/localModels'
import type { LearnAsk } from '../../shared/learn'
import { reviewAsksOf, type ReviewAsk } from '../../shared/sidebar'
import type { BriefEntry } from '../../shared/brief'
import { splitQuote } from '../../shared/quotes'
import type { ApprovalRequest, Chore, Repeat, TidyPlan, WebSite, WebState, Handover, QueuedMessage, ChatMessage, EngineStatus, ModelInfo, Plan, Project, RelayEvent, Session, Settings } from '../../shared/types'

export const shelfTabs = { recents: 'Recent', artifacts: 'Files', code: 'Code', scheduled: 'Scheduled' }
export type ShelfTab = keyof typeof shelfTabs
export type Page = 'chat' | 'extensions' | 'usage' | 'projects' | 'review' | 'dia' | 'dia-ai' | ShelfTab
export const isShelfTab = (page: Page): page is ShelfTab => Object.hasOwn(shelfTabs, page)

export interface LaneState {
  text: string
  thinking: string
  events: RelayEvent[]
}

export interface State {
  noteDialog?: { sessionId: string; text?: string }
  creator?: 'skill' | 'command' | 'record'
  browsing: boolean
  web: Record<string, WebState>
  webMenu?: boolean
  webExts: import('../../shared/webext').WebExtState
  webSites: Record<string, WebSite>
  chores: Chore[]
  tabPicker?: boolean
  ready: boolean
  settings: Settings | null
  projects: Project[]
  sessions: Session[]
  engines: EngineStatus[]
  catalog: ModelInfo[]
  localModels: InstalledModel[]
  approvals: ApprovalRequest[]
  queues: Record<string, QueuedMessage[]>
  handovers: Record<string, Handover | null>
  currentProjectId: string | null
  currentSessionId: string | null
  page: Page
  river: string | null
  briefs: Record<string, BriefEntry[]>
  diaTarget?: {job: string; id: string}
  pane: 'panel' | null
  contextVersion: number
  quote: Record<string, string[]>
  drafts: Record<string, string>
  kept: Record<string, unknown>
  sideChat: Record<string, string | null>
  settingsOpen: boolean
  projectSettings: string | null
  projectSettingsTab?: string
  projectMeta: Record<string, any>
  settingsTab: string | null
  viewer: string | null
  fileTabs: string[]
  canBack: boolean
  remote: Record<string, { key: string; running: boolean; url: string | null; output: string; error: string | null; question: string | null; connected?: boolean }>
  canForward: boolean
  sidebarHidden: boolean
  openPlanId: string | null
  messages: Record<string, ChatMessage[]>
  plans: Record<string, Plan[]>
  lanes: Record<string, LaneState>
  newThreadTick?: number
  crTick?: number
  reviewId?: string | null
  extVersion?: number
  autoApprove: Record<string, number>
  toast: string | null
  undo?: () => void
  unread: string[]
  later: Record<string, number>
  reviewAsks: ReviewAsk[]
  attach?: { sessionId: string; paths: string[] }
  homeId?: string
  shelfQuery?: string
  // True once Thunder has chosen what to show first.
  landed?: boolean
  startError?: string
  chatError?: { id: string; message: string }
  fill?: { sessionId: string; text: string }
  filing: boolean
  terming: boolean
  terms: Record<string, import('../../shared/types').TermInfo[]>
  shown: Record<string, Record<string, import('../../shared/types').Shown>>
  filesVersion: number
  tidies: Record<string, TidyPlan | null>
  waits: Record<string, import('../../shared/types').Wait>
  goals: Record<string, import('../../shared/types').Goal>
  // A thread's changes are on screen, so the river gives them room.
  readingChanges: boolean
  notes: Record<string, import('../../shared/threadNotes').ThreadNote[]>
  goalDrafts: Record<string, import('../../shared/types').GoalDraft | null>
  rewound: Record<string, import('../../shared/types').Rewound | null>
  repeats: Record<string, Repeat | null>
  // One suggestion at a time, in the chat whose work brought it.
  learnAsk: { sessionId: string; ask: LearnAsk } | null
  backups: number
  trials: Trial[]
  newVersion: { version: string; url: string } | null
  behind: Record<string, { id: string; text: string }[]>
  login: { engine: string; url?: string; text?: string; done?: boolean; ok?: boolean; error?: string } | null
  palette: boolean
  messageJump?: string
  profile: import('../../shared/types').Profile | null
  memories: import('../../shared/types').MemoryItem[]
  schedules: import('../../shared/types').ScheduledTask[]
  eventRules: import('../../shared/types').EventRule[]
  appRules: import('../../shared/appRules').AppRule[]
  doLater: import('../../shared/later').Later | null
  tickets: import('../../shared/tickets').Ticket[]
  focus: import('../../shared/focus').Focus | null
  // Home opens on what is waiting.
  showNeeds: boolean
  undoName?: string
}

const stored = <T>(key: string, empty: T): T => {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? 'null')
    return value && typeof value === 'object' && Array.isArray(value) === Array.isArray(empty) ? value as T : empty
  } catch { return empty }
}

let state: State = {
  browsing: false,
  filing: false,
  terming: false,
  terms: {},
  shown: {},
  filesVersion: 0,
  tidies: {},
  waits: {},
  goals: {},
  readingChanges: false,
  notes: {},
  goalDrafts: {},
  rewound: {},
  repeats: {},
  learnAsk: null,
  backups: 0,
  trials: [],
  newVersion: null,
  behind: {},
  web: {},
  webSites: {},
  webExts: { list: [], offer: null, busy: false },
  chores: [],
  ready: false,
  settings: null,
  projects: [],
  sessions: [],
  engines: [],
  catalog: [],
  localModels: [],
  approvals: [],
  queues: {},
  handovers: {},
  currentProjectId: null,
  currentSessionId: null,
  page: 'chat',
  river: null,
  briefs: {},
  pane: window.innerWidth < 1180 ? null : 'panel',
  contextVersion: 0,
  drafts: {},
  kept: {},
  quote: {},
  sideChat: {},
  settingsOpen: false,
  projectSettings: null,
  projectMeta: {},
  settingsTab: null,
  viewer: null,
  fileTabs: [],
  canBack: false,
  remote: {},
  canForward: false,
  sidebarHidden: false,
  openPlanId: null,
  messages: {},
  plans: {},
  lanes: {},
  autoApprove: {},
  toast: null,
  unread: stored<string[]>('thunder:unread', []).filter((x) => typeof x === 'string'),
  later: stored<Record<string, number>>('thunder:later', {}),
  reviewAsks: [],
  login: null,
  palette: false,
  profile: null,
  memories: [],
  schedules: [],
  doLater: null,
  appRules: [],
  tickets: [],
  focus: null,
  showNeeds: false,
  eventRules: []
}

const listeners = new Set<() => void>()

export const quietSessions = new Set<string>()
export function getState(): State {
  return state
}

interface View {
  reviewId?: string | null
  page: Page
  river: string | null
  sessionId: string | null
  planId: string | null
}
const back: View[] = []
const fwd: View[] = []
let navigating = false
const viewOf = (s: State): View => ({ page: s.page, river: s.river, reviewId: s.reviewId, sessionId: s.currentSessionId, planId: s.openPlanId })
const same = (a: View, b: View) => a.page === b.page && a.river === b.river && a.reviewId === b.reviewId && a.sessionId === b.sessionId && a.planId === b.planId

export function set(patch: Partial<State> | ((s: State) => Partial<State>)): void {
  const p = typeof patch === 'function' ? patch(state) : patch
  const before = viewOf(state)
  state = { ...state, ...p }
  if (state.page !== 'review') state.reviewId = undefined
  if (p.currentSessionId && !('browsing' in p) && !state.web[p.currentSessionId]?.tabs.length) state = { ...state, browsing: false }
  if (p.openPlanId || p.sideChat) state = { ...state, browsing: false }
  // One thing beside the chat at a time.
  if (!('terming' in p) && (p.browsing || p.filing || p.pane || p.openPlanId || p.sideChat)) state = { ...state, terming: false }
  if (p.currentSessionId && !('terming' in p) && !state.terms[p.currentSessionId]?.length) state = { ...state, terming: false }
  if (p.terming) state = { ...state, browsing: false, filing: false }
  if (!('filing' in p) && (p.browsing || p.pane || p.openPlanId || p.sideChat || p.currentSessionId)) state = { ...state, filing: false }
  const after = viewOf(state)
  if (!navigating && state.ready && !same(before, after) && (before.sessionId || before.page !== 'chat')) {
    back.push(before)
    if (back.length > 100) back.shift()
    fwd.length = 0
  }
  state = { ...state, canBack: usable(back), canForward: usable(fwd) }
  for (const l of listeners) l()
}

// A chat or project that has gone since is skipped, so Back always lands somewhere.
const alive = (v: View) => (!v.sessionId || state.sessions.some((x) => x.id === v.sessionId)) && (!v.river || state.projects.some((p) => p.id === v.river))
const usable = (list: View[]) => list.findLast(alive) !== undefined

function go(from: View[], to: View[]): void {
  let v = from.pop()
  while (v && (!alive(v) || same(v, viewOf(state)))) v = from.pop()
  if (!v) { set({}); return }
  to.push(viewOf(state))
  navigating = true
  const sid = v.sessionId
  set({ page: v.page, river: v.river, reviewId: v.reviewId, currentSessionId: sid, currentProjectId: state.sessions.find((x) => x.id === sid)?.projectId ?? null, openPlanId: v.planId })
  navigating = false
  if (v.sessionId) setUnread(v.sessionId, false)
  if (v.sessionId && !state.messages[v.sessionId]) void loadChat(v.sessionId)
}

export const goBack = () => go(back, fwd)
export const goForward = () => go(fwd, back)

// Like useState, for what is typed and not sent yet. It is still there after a visit to another page. Setting undefined forgets it.
export const readLater = (): void => void api.call('later').then((doLater) => set({ doLater }), () => undefined)

export function useKept<T>(key: string, initial: T): [T, (next: T | undefined | ((now: T) => T | undefined)) => void] {
  const read = (s: State) => key in s.kept ? s.kept[key] as T : initial
  const value = useStore(read)
  return [value, (next) => set((s) => {
    const to = typeof next === 'function' ? (next as (now: T) => T | undefined)(read(s)) : next, kept = { ...s.kept, [key]: to }
    if (to === undefined) delete kept[key]
    return { kept }
  })]
}

export function useStore<T>(sel: (s: State) => T): T {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    () => sel(state)
  )
}

export const api = window.relay

let toastTimer: ReturnType<typeof setTimeout> | null = null
export function toast(msg: string, undo?: () => void, undoName?: string): void {
  set({ toast: msg, undo, undoName })
  if (toastTimer) clearTimeout(toastTimer)
  if (state.settings?.popups !== 'keep') toastTimer = setTimeout(() => set({ toast: null, undo: undefined }), undo ? 7000 : 4500)
}

export function setUnread(id: string, on: boolean): void {
  if (state.unread.includes(id) === on) return
  const unread = on ? [id, ...state.unread] : state.unread.filter((x) => x !== id)
  localStorage.setItem('thunder:unread', JSON.stringify(unread))
  set({ unread })
}

export function putOff(key: string, until: number | null): void {
  const later = Object.fromEntries(Object.entries(state.later).filter(([k, at]) => k !== key && at > Date.now()))
  if (until) later[key] = until
  localStorage.setItem('thunder:later', JSON.stringify(later))
  set({ later })
}

export function readStored(key: string | null): void {
  if (key === 'thunder:unread') set({ unread: stored<string[]>(key, []) })
  if (key === 'thunder:later') set({ later: stored<Record<string, number>>(key, {}) })
}

let reviewTimer: ReturnType<typeof setTimeout> | null = null
export function refreshReviewAsks(wait = 0): void {
  if (reviewTimer) clearTimeout(reviewTimer)
  reviewTimer = setTimeout(() => {
    void api.call('crList').then((list) => set({ reviewAsks: reviewAsksOf(list) })).catch(() => {})
  }, wait)
}

// A step tested by a finished Oracle keeps the words it was tested with.
export const specLocked = (plan: Plan, row: Plan['rows'][number]) => row.role === 'implementer' && plan.rows.some((r) => r.role === 'oracle' && r.status === 'done' && row.dependsOn.includes(r.id))
export const specOpen = (plan: Plan, row: Plan['rows'][number]) => row.status === 'pending' && !specLocked(plan, row) && !['oracle', 'evaluator'].includes(row.role ?? '')

// A step edited and not saved, on a page that may not be open now.
function unsavedSpec(id: string): boolean {
  const plan = Object.values(state.plans).flat().find((p) => p.id === id)
  return !!plan?.rows.some((r) => {
    const d = state.kept[`spec:${id}:${r.id}`] as { goal: string; acceptance: string } | undefined
    return d && specOpen(plan, r) && (d.goal !== r.goal || d.acceptance !== r.acceptance)
  })
}

export function approveDraft(id: string): void {
  const editor = document.querySelector<HTMLTextAreaElement>(`textarea[data-spec-plan="${CSS.escape(id)}"]`)
  if (editor || unsavedSpec(id)) {
    editor?.focus()
    toast('Save or discard the open spec before running this plan.')
    return
  }
  void safe(api.call('approvePlan', id))
}

export async function safe<T>(p: Promise<T>): Promise<T | null> {
  try {
    return await p
  } catch (e) {
    toast((e as Error).message)
    return null
  }
}

// The name the day page goes by: "Sumanth’s Assistant".
export const titleOf = (s: Pick<State, 'settings' | 'profile'>) => assistantTitle(s.settings?.assistantName, s.profile)
export const useAssistant = () => useStore(titleOf)

export function laneKey(sessionId: string, subtaskId: string | null): string {
  return `${sessionId}:${subtaskId ?? 'main'}`
}

const AWAY_MS = 3600e3
const SEEN = 'thunder:seen'
const longAway = () => { const t = Number(localStorage.getItem(SEEN)); return t > 0 && Date.now() - t >= AWAY_MS }
export function noteSeen(): void { localStorage.setItem(SEEN, String(Date.now())) }

export async function loadState(initialChatId?: string, restore = true): Promise<void> {
  const s = await api.call('state')
  const firstProject = state.currentProjectId
  void api.call('profile').then((profile) => set({ profile }))
  void api.call('recentPlans').then((list) => {
    const by: Record<string, import('../../shared/types').Plan[]> = {}
    for (const p of [...list].reverse()) (by[p.sessionId] ??= []).push(p)
    set((st) => ({ plans: { ...by, ...st.plans } }))
  })
  void api.call('schedules').then((schedules) => set({ schedules }))
  readLater()
  void api.call('appRules').then((appRules) => set({ appRules }))
  void api.call('focus').then((focus) => set({ focus }))
  void api.call('tickets').then((tickets) => set({ tickets }))
  void api.call('eventRules').then((eventRules) => set({ eventRules }))
  void api.call('chores').then((chores) => set({ chores }))
  set({ ready: true, settings: s.settings, projects: s.projects, sessions: s.sessions, engines: s.engines, catalog: s.catalog, approvals: s.approvals, waits: s.waits, goals: s.goals, currentProjectId: firstProject })
  void refreshLocalModels()
  if (!restore) return
  refreshReviewAsks()
  try { await restoreChat(s.sessions, initialChatId) } catch (e) { toast((e as Error).message) }
  set({ landed: true })
  for (const msg of early.splice(0)) handleEvent(msg)
}

async function restoreChat(sessions: Session[], initialChatId?: string): Promise<void> {
  if (initialChatId && (sessions.some((session) => session.id === initialChatId) || !state.landed)) {
    await openSession(initialChatId)
  } else if (!state.currentSessionId) {
    const away = !state.landed && longAway()
    const v = away ? null : await api.call('lastView')
    if (away && !state.currentSessionId && state.page === 'chat') await newChat(null)
    else if (v?.sessionId && !state.currentSessionId && state.page === 'chat' && state.sessions.some((x) => x.id === v.sessionId)) {
      await openSession(v.sessionId, { planId: v.planId, remember: false })
    }
  }
}

export async function loadDetachedThread(planId: string): Promise<Plan | null> {
  await loadState(undefined, false)
  const plan = await api.call('getPlan', planId)
  if (!plan) return null
  await loadSessionData(plan.sessionId)
  if (!state.sessions.some((x) => x.id === plan.sessionId)) return null
  return state.plans[plan.sessionId]?.find((x) => x.id === planId) ?? null
}

export async function openSession(id: string | null, options: { planId?: string | null; remember?: boolean } = {}): Promise<boolean> {
  let sess = state.sessions.find((x) => x.id === id)
  // An archived chat is not in the list, and a deleted one is nowhere.
  if (id && !sess) {
    try { sess = (await api.call('sessionDetail', id)).session ?? undefined } catch (e) { toast((e as Error).message); return false }
    if (!sess) { toast('That chat was deleted.'); return false }
    const found = sess
    set((s) => ({ sessions: upsert(s.sessions, found) }))
  }
  if (id) setUnread(id, false)
  set({ currentSessionId: id, page: 'chat', openPlanId: options.planId ?? null, currentProjectId: sess?.projectId ?? null,
    ...(options.planId ? { pane: 'panel' as const } : {}) })
  if (id && sess && !sess.parentId && options.remember !== false) {
    localStorage.setItem(`relay.last.${sess.projectId ?? 'none'}`, id)
    localStorage.setItem('relay.lastAny', id)
    void safe(api.call('setLastView', { sessionId: id, planId: options.planId ?? null }))
  }
  if (id) await loadChat(id)
  return true
}

// A chat that cannot be read says so under its messages, with a way to try again.
export async function loadChat(id: string): Promise<void> {
  if (state.chatError) set({ chatError: undefined })
  try { await loadSessionData(id) } catch (e) { set({ chatError: { id, message: (e as Error).message } }) }
}

export async function loadSessionData(id: string): Promise<void> {
  if (!id) return
  const d = await api.call('sessionDetail', id)
  if (!d.session) return
  const lanes: Record<string, LaneState> = { ...state.lanes }
  for (const k of Object.keys(lanes)) if (k.startsWith(id + ':')) lanes[k] = { ...lanes[k], events: [] }
  for (const e of d.events) {
    const k = laneKey(id, e.subtaskId)
    const lane = lanes[k] ?? { text: '', thinking: '', events: [] }
    if (e.kind === 'text' && e.payload.final) lanes[k] = { ...lane, text: state.lanes[k]?.text || String(e.payload.text ?? '') }
    else lanes[k] = { ...lane, events: [...lane.events, e] }
  }
  const lastPlan = d.plans[d.plans.length - 1]
  const isSide = !!d.session.parentId || state.currentSessionId !== id
  set((st) => ({
    messages: { ...st.messages, [id]: d.messages },
    queues: { ...st.queues, [id]: d.queue },
    handovers: { ...st.handovers, [id]: d.handover },
    shown: { ...st.shown, [id]: d.shown },
    rewound: { ...st.rewound, [id]: d.rewound },
    plans: { ...st.plans, [id]: d.plans },
    lanes,
    currentProjectId: isSide ? st.currentProjectId : d.session!.projectId,
    approvals: [...st.approvals.filter((a) => a.sessionId !== id), ...d.approvals],
    openPlanId: isSide ? st.openPlanId
      : st.openPlanId && d.plans.some((p) => p.id === st.openPlanId) ? st.openPlanId
      : lastPlan && ['draft', 'running', 'paused'].includes(lastPlan.status) ? lastPlan.id : null
  }))
}

function upsert<T extends { id: string }>(list: T[], item: T, front = false): T[] {
  const i = list.findIndex((x) => x.id === item.id)
  if (i >= 0) {
    const copy = list.slice()
    copy[i] = item
    return copy
  }
  return front ? [item, ...list] : [...list, item]
}

// Links, notifications and the menu can arrive before there is a chat list to act on.
const WAITS = new Set(['open-session', 'open-thread', 'open-review', 'open-dia', 'open-file', 'ask-files', 'front-window', 'menu'])
const early: { type: string; data: any }[] = []

export function handleEvent(msg: { type: string; data: any }): void {
  const d = msg.data
  if (!state.landed && WAITS.has(msg.type) && !/^#(thread=|menubar)/.test(location.hash)) { early.push(msg); return }
  switch (msg.type) {
    case 'session': {
      const was = state.sessions.find((x) => x.id === d.id)?.status
      const seen = state.currentSessionId === d.id && ['chat', 'projects'].includes(state.page)
      if (d.status === 'idle' && (was === 'running' || was === 'planning') && !d.parentId && !seen && !(d.projectId && state.plans[d.id]?.some((x) => !x.resolvedAt)) && !/^#(thread=|menubar)/.test(location.hash)) setUnread(d.id, true)
      set((s) => ({ sessions: upsert(s.sessions, d as Session, !(d as Session).parentId).sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt) }))
      break
    }
    case 'message': {
      const m = d as ChatMessage
      set((s) => {
        const list = s.messages[m.sessionId] ?? []
        const lanes = { ...s.lanes }
        if (m.role === 'assistant' && m.meta && (m.meta as any).streaming === false) {
          const k = laneKey(m.sessionId, (m.meta as any).kind === 'final' ? `final:${(m.meta as any).planId}` : null)
          if (lanes[k]) lanes[k] = { ...lanes[k], text: '', thinking: '' }
        }
        if (m.role === 'assistant' && m.meta && (m.meta as any).streaming === true) {
          const k = laneKey(m.sessionId, (m.meta as any).kind === 'final' ? `final:${(m.meta as any).planId}` : null)
          lanes[k] = { text: '', thinking: '', events: lanes[k]?.events ?? [] }
        }
        return { messages: { ...s.messages, [m.sessionId]: upsert(list, m) }, lanes }
      })
      break
    }
    case 'plan': {
      const p = d as Plan
      set((s) => ({
        plans: { ...s.plans, [p.sessionId]: upsert(s.plans[p.sessionId] ?? [], p) },
        openPlanId: s.currentSessionId === p.sessionId && s.openPlanId === null && ['draft', 'paused'].includes(p.status) ? p.id : s.openPlanId,
        pane: s.currentSessionId === p.sessionId && ['draft', 'paused'].includes(p.status) ? 'panel' : s.pane
      }))
      break
    }
    case 'event': {
      const e = d as RelayEvent
      const k = laneKey(e.sessionId, e.subtaskId)
      set((s) => {
        const lane = s.lanes[k] ?? { text: '', thinking: '', events: [] }
        let next: LaneState
        if (e.kind === 'status' && ['running', 'steer', 'retry'].includes(String(e.payload.state))) next = { ...lane, text: '', thinking: '', events: [...lane.events, e] }
        else if (e.kind === 'text') next = e.payload.final ? { ...lane, text: String(e.payload.text ?? '') } : { ...lane, text: lane.text + String(e.payload.delta ?? '') }
        else if (e.kind === 'thinking') next = { ...lane, thinking: (lane.thinking + String(e.payload.delta ?? '')).slice(-2000) }
        else next = { ...lane, events: [...lane.events, e].slice(-300) }
        return { lanes: { ...s.lanes, [k]: next } }
      })
      break
    }
    case 'approval':
      set((s) => ({ approvals: upsert(s.approvals, d as ApprovalRequest) }))
      break
    case 'approval-resolved':
      set((s) => ({ approvals: s.approvals.filter((a) => a.id !== d.id) }))
      break
    case 'queue':
      set((s) => ({ queues: { ...s.queues, [d.sessionId]: d.queue } }))
      break
    case 'handover':
      set((s) => ({ handovers: { ...s.handovers, [d.sessionId]: d.handover } }))
      break
    case 'messages':
      set((s) => ({ messages: { ...s.messages, [d.sessionId]: d.messages } }))
      break
    case 'web':
      set((s) => ({ web: { ...s.web, [d.sid]: d.state } }))
      break
    case 'web-exts':
      set({ webExts: d })
      break
    case 'web-menu':
      set({ webMenu: d })
      break
    case 'shown':
      set((s) => ({ shown: { ...s.shown, [d.sessionId]: { ...s.shown[d.sessionId], [d.key]: d.show } } }))
      break
    case 'terms':
      set((s) => ({ terms: { ...s.terms, [d.sessionId]: d.terms } }))
      break
    case 'tidy':
      set((s) => ({ tidies: { ...s.tidies, [d.sessionId]: d.plan }, filesVersion: s.filesVersion + 1, ...(d.plan?.state === 'planned' && s.currentSessionId === d.sessionId && s.page === 'chat' ? { filing: true, viewer: null } : {}) }))
      break
    case 'wait':
    case 'goal':
      set((s) => {
        const [k, value] = msg.type === 'wait' ? ['waits', d.wait] as const : ['goals', d.goal] as const
        const next: Record<string, unknown> = { ...s[k] }
        if (value) next[d.key] = value
        else delete next[d.key]
        return { [k]: next }
      })
      break
    case 'rewound':
      set((s) => ({ rewound: { ...s.rewound, [d.sessionId]: d.rewound } }))
      break
    case 'behind':
      set((s) => ({ behind: { ...s.behind, [d.sessionId]: d.list } }))
      break
    case 'trial':
      set((s) => ({ trials: [d, ...s.trials.filter((t) => t.id !== d.id)].sort((a, b) => b.at - a.at) }))
      break
    case 'new-version':
      set({ newVersion: d })
      break
    case 'backup':
      set((s) => ({ backups: s.backups + 1 }))
      break
    case 'learned':
      set({ learnAsk: d })
      break
    case 'repeat':
      set((s) => ({ repeats: { ...s.repeats, [d.sessionId]: d } }))
      break
    case 'front-window':
      void takeWindow(d)
      break
    case 'ask-files':
      void newChat().then(() => { const id = getState().currentSessionId; if (id) set({ page: 'chat', attach: { sessionId: id, paths: d } }) })
      break
    case 'chores':
      set({ chores: d })
      break
    case 'web-sites':
      set({ webSites: d })
      break
    case 'web-show':
      if (state.currentSessionId === d.sid && state.page === 'chat') set({ browsing: true, viewer: null })
      break
    case 'brief':
      set((s) => ({ briefs: { ...s.briefs, [d.projectId]: d.entries } }))
      break
    case 'context-changed':
      set((s) => ({ contextVersion: s.contextVersion + 1 }))
      break
    case 'catalog':
      set({ catalog: d })
      break
    case 'status':
      set({ engines: d as EngineStatus[] })
      break
    case 'settings':
      set({ settings: d as Settings })
      break
    case 'auto-approve':
      set((s) => ({ autoApprove: { ...s.autoApprove, [d.planId]: d.startsAt } }))
      break
    case 'login':
      set((s) => ({ login: { ...(s.login && s.login.engine === d.engine ? s.login : { engine: d.engine }), ...d } }))
      break
    case 'open-session':
      if (quietSessions.has(d) && getState().page !== 'chat') break
      void openSession(d)
      break
    case 'open-review':
      set({ page: 'review', reviewId: d })
      break
    case 'open-thread':
      if (quietSessions.has(d.sessionId) && getState().page !== 'chat') break
      void safe(openThread(d.sessionId, d.planId))
      break
    case 'fullscreen':
      document.documentElement.toggleAttribute('data-fullscreen', !!d)
      break
    case 'open-dia':
      set({ page: d.job === 'desktop' ? 'dia' : 'dia-ai', diaTarget: d, settingsOpen: false })
      break
    case 'dia-error':
      toast(String(d))
      break
    case 'code-review':
      set((s) => ({ crTick: (s.crTick ?? 0) + 1 }))
      if (!location.hash.startsWith('#thread=')) refreshReviewAsks(500)
      break
    case 'extensions':
      set((s) => ({ extVersion: (s.extVersion ?? 0) + 1 }))
      break
    case 'project-meta':
      set((s) => ({ projectMeta: { ...s.projectMeta, [d.projectId]: d.meta } }))
      break
    case 'plan-deleted':
      set((s) => ({ plans: { ...s.plans, [d.sessionId]: (s.plans[d.sessionId] ?? []).filter((p) => p.id !== d.id) }, messages: { ...s.messages, [d.sessionId]: (s.messages[d.sessionId] ?? []).filter((m) => (m.meta as any)?.planId !== d.id) }, openPlanId: s.openPlanId === d.id ? null : s.openPlanId }))
      break
    case 'remote':
      set((st) => ({ remote: { ...st.remote, [d.key]: d } }))
      break
    case 'profile':
      set({ profile: d })
      break
    case 'memories':
      set({ memories: d })
      break
    case 'focus':
      set({ focus: d })
      break
    case 'focus-over': {
      // Only the main window tells it.
      const o = d as FocusOver
      if (location.hash) break
      if (o.byHand && o.waiting) void showNeeds()
      else if (o.byHand) toast(overLine(o).replace(/\n/g, ' '))
      else toast(`Focus time is over. ${overLine(o).replace(/\n/g, ' ')}`, o.waiting ? () => void showNeeds() : undefined, 'See them')
      break
    }
    case 'show-needs':
      void showNeeds()
      break
    case 'tickets':
      set({ tickets: d })
      break
    case 'event-rules':
      set({ eventRules: d })
      break
    case 'app-rules':
      set({ appRules: d })
      break
    case 'later':
      set({ doLater: d })
      break
    case 'schedules':
      set({ schedules: d })
      break
    case 'error':
      toast(d.message)
      break
    case 'fatal':
      if (state.ready) toast(`Part of Thunder did not start: ${d}`)
      else set({ startError: String(d) })
      break
    case 'ready':
      void loadState().catch((e) => { if (!state.ready) set({ startError: (e as Error).message }) })
      break
    case 'open-file':
      set((s) => ({ viewer: d, fileTabs: s.fileTabs.includes(d) ? s.fileTabs : [...s.fileTabs, d] }))
      break
    case 'menu':
      if (!state.settings?.onboarded && !['settings', 'provider-settings', 'shortcuts', 'close-all'].includes(d)) { toast('Sign in or choose local models first.'); break }
      void menuAction(d)
      if (d === 'new-chat') void newChat(null)
      if (d === 'open-project') void openProject()
      if (d === 'settings') set({ settingsOpen: true })
      if (d === 'provider-settings') set({ settingsOpen: true, settingsTab: 'accounts' })
      if (d === 'search') set({ palette: true })
      if (d === 'toggle-pane') set((s) => ({ browsing: false, filing: false, terming: false, pane: s.browsing || s.filing || s.terming ? 'panel' : s.pane ? null : 'panel' }))
      if (d === 'toggle-terminal') set((s) => s.currentSessionId && s.page === 'chat' ? { terming: !s.terming } : {})
      if (d === 'toggle-sidebar') set((s) => ({ sidebarHidden: !s.sidebarHidden }))
      if (d === 'back') goBack()
      if (d === 'forward') goForward()
      if (d === 'shortcuts') set({ settingsOpen: true, settingsTab: 'shortcuts' })
      if (d === 'close-all') set({ viewer: null, fileTabs: [], pane: null, browsing: false, projectSettings: null, settingsOpen: false })
      break
  }
}

// Puts a picture of another app's window in the message being written. Without an open chat, it starts one.
export async function takeWindow(shot: Awaited<ReturnType<typeof api.call<'frontWindow'>>>): Promise<void> {
  if ('error' in shot) {
    toast(shot.error)
    if (shot.screen) void api.call('diaOpenScreenSettings')
    return
  }
  const id = state.page === 'chat' ? state.currentSessionId : null
  set({ settingsOpen: false, palette: false, viewer: null, projectSettings: null })
  if (id) set({ attach: { sessionId: id, paths: [shot.path] } })
  else { await newChat(null, [shot.path]); set({ page: 'chat' }) }
  requestAnimationFrame(() => document.getElementById('composer')?.focus())
}

export async function newChat(projectId: string | null = null, paths: string[] = []): Promise<void> {
  const home = projectId ? null : await safe(api.call('homeChat'))
  const s = home?.session ?? (projectId ? await safe(api.call('createSession', { projectId })) : null)
  if (s) {
    set((st) => ({ ...(home ? { homeId: s.id } : {}), sessions: upsert(st.sessions.filter((x) => x.id !== home?.dropped), s, true), ...(paths.length ? { attach: { sessionId: s.id, paths } } : {}) }))
    await openSession(s.id)
    if (home) requestAnimationFrame(() => document.getElementById('composer')?.focus())
  }
}

export async function showNeeds(): Promise<void> {
  set({ page: 'chat', settingsOpen: false })
  await newChat(null)
  set({ showNeeds: true })
}

export const addFoundProject = (p: Project) => set((s) => ({ projects: upsert(s.projects, p, true) }))

export async function openProject(): Promise<void> {
  const p = await safe(api.call('openProject'))
  if (p) {
    set((s) => ({ projects: upsert(s.projects, p, true) }))
    await openProjectChat(p.id)
  }
}

export async function refreshLocalModels(): Promise<void> {
  const models = await api.call('installedLocalModels').catch(() => undefined)
  if (models) set({ localModels: models })
}

export function modelInfo(id: string | undefined): ChatModelInfo | undefined {
  const local = localModelName(id)
  return local ? localModelInfo(local) : state.catalog.find((m) => m.id === id)
}

// A project opens on its river, with its latest chat underneath.
export async function openRiver(projectId: string, planId: string | null = null): Promise<void> {
  const last = localStorage.getItem(`relay.last.${projectId}`)
  const chats = state.sessions.filter((x) => !x.parentId && !x.archived && x.projectId === projectId)
  let chat = chats.find((x) => x.id === last) ?? chats[0]
  if (!chat) {
    const made = await safe(api.call('createSession', { projectId }))
    if (!made) return
    set((st) => ({ sessions: upsert(st.sessions, made, true) }))
    chat = made
  }
  set({ page: 'projects', river: projectId, currentProjectId: projectId, currentSessionId: chat.id, openPlanId: planId, browsing: false })
  localStorage.setItem(`relay.last.${projectId}`, chat.id)
  localStorage.setItem('relay.lastAny', chat.id)
  void safe(api.call('setLastView', { sessionId: chat.id, planId }))
  void api.call('projectPlans', projectId).then((list) => set((st) => {
    const plans = { ...st.plans }
    for (const id of new Set(list.map((p) => p.sessionId))) plans[id] = list.filter((p) => p.sessionId === id)
    return { plans }
  }))
  void api.call('brief', projectId).then((entries) => set((st) => ({ briefs: { ...st.briefs, [projectId]: entries } })))
  await loadChat(chat.id)
  if (!planId) set({ openPlanId: null })
}

export async function openProjectChat(projectId: string | null): Promise<void> {
  if (projectId) return openRiver(projectId)
  const last = localStorage.getItem(`relay.last.${projectId ?? 'none'}`)
  const candidates = state.sessions.filter((x) => !x.parentId && !x.archived && x.projectId === projectId)
  const pick = candidates.find((x) => x.id === last) ?? candidates[0]
  set({ currentProjectId: projectId })
  if (pick) await openSession(pick.id)
  else await newChat(projectId)
}

// A thread in a project opens on that project's river, with its own chat underneath.
export async function openRiverThread(projectId: string, sessionId: string, planId: string): Promise<void> {
  localStorage.setItem(`relay.last.${projectId}`, sessionId)
  await openRiver(projectId, planId)
}

export async function openThread(sessionId: string, planId: string): Promise<void> {
  if (state.page !== 'chat' || state.currentSessionId !== sessionId) {
    await openSession(sessionId, { planId })
    return
  }
  set({ openPlanId: planId, pane: 'panel' })
  void safe(api.call('setLastView', { sessionId, planId }))
}

export function addQuote(id: string, text: string): void {
  set((s) => ({ quote: { ...s.quote, [id]: (s.quote[id] ?? []).some((q) => splitQuote(q).text === text) ? s.quote[id]! : [...(s.quote[id] ?? []), text] } }))
  window.getSelection()?.removeAllRanges()
}

export async function askInSideChat(session: Session, text: string): Promise<void> {
  let sideId = getState().sideChat[session.id] ?? null
  if (!sideId) {
    const side = await safe(api.call('createSideChat', session.id))
    if (!side) return
    sideId = side.id
    set((s) => ({ sessions: [...s.sessions.filter((x) => x.id !== side.id), side] }))
  }
  set((s) => ({ sideChat: { ...s.sideChat, [session.id]: sideId }, pane: 'panel' }))
  addQuote(sideId, text)
}

export function orderedThreads(plans: Plan[]): Plan[] {
  const open = plans.filter((p) => !p.resolvedAt)
  return [...open.filter((p) => p.pinned).reverse(), ...open.filter((p) => !p.pinned).reverse(), ...plans.filter((p) => p.resolvedAt).reverse()]
}

const closedStack: string[] = []
let lastSession: string | null = null

export async function menuAction(d: string): Promise<void> {
  const st = getState()
  const sess = st.sessions.find((x) => x.id === st.currentSessionId)
  const plans = sess ? st.plans[sess.id] ?? [] : []
  const plan = plans.find((p) => p.id === st.openPlanId)
  if (d === 'reopen') {
    for (let id = closedStack.pop(); id; id = closedStack.pop()) if (id !== st.currentSessionId && await openSession(id)) break
    syncMenuState()
    return
  }
  if (d === 'side-chat' && sess) {
    await askInSideChat(sess, '')
    return
  }
  if (d === 'new-thread' && sess?.projectId) {
    set((s) => ({ pane: 'panel', browsing: false, openPlanId: null, newThreadTick: (s.newThreadTick ?? 0) + 1 }))
    return
  }
  if ((d === 'prev-thread' || d === 'next-thread' || d === 'resolve-thread') && plan) {
    if (d === 'resolve-thread') { await api.call('updateThread', plan.id, { resolved: !plan.resolvedAt }); toast(plan.resolvedAt ? 'Thread reopened' : 'Thread resolved'); return }
    const list = orderedThreads(plans)
    const next = list[list.findIndex((p) => p.id === plan.id) + (d === 'prev-thread' ? -1 : 1)]
    if (next) set({ openPlanId: next.id })
  }
}

export function syncMenuState(): void {
  const st = getState()
  const unused = (id: string | null) => !!id && id === st.homeId && st.sessions.find((x) => x.id === id)?.title === 'New chat'
  if (lastSession && !unused(lastSession) && lastSession !== st.currentSessionId && !closedStack.includes(lastSession)) closedStack.push(lastSession)
  lastSession = st.currentSessionId
  const sess = st.sessions.find((x) => x.id === st.currentSessionId)
  void api.call('menuState', { session: !!sess && !unused(sess.id), project: !!sess?.projectId, thread: !!st.openPlanId, canBack: st.canBack, canForward: st.canForward, closed: closedStack.length > 0 }).catch(() => {})
}
