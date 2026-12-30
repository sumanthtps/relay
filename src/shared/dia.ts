import type { SlackDrafts } from './slack'
import type { Spend } from './prices'
export const levels = ['quarter', 'month', 'week', 'day'] as const
export type Level = (typeof levels)[number]
export const jobs = {
  morning: 'Morning brief',
  pending: 'Pending work',
  daily: 'Daily summary',
  weekly: 'Weekly summary',
  quarter: 'Quarter plan',
  month: 'Month plan',
  week: 'Week plan',
  day: 'Day plan',
  calendar: 'Refresh calendar',
  prep: 'Meeting prep',
  after: 'Meeting recap',
  digest: 'Tech digest',
  ask: 'Question'
}
export type Job = keyof typeof jobs
export const sources = ['google-calendar', 'gmail', 'slack', 'notion', 'linear', 'github'] as const
export type Source = (typeof sources)[number]
export interface DiaSettings {
  enabled: boolean
  ai: boolean
  morning: string
  weekends: boolean
  summary: string
  weekly: number
  digest: string
  lead: number
  plans: boolean
  transcribe: boolean
  quietStart: string
  quietEnd: string
  mode: 'Quiet' | 'Normal' | 'Eager'
  // One model for Dia and the assistant, from either plan.
  model: string
  // When that plan runs out: the other plan's light model, or wait for the reset.
  out: 'other' | 'wait'
  // Ask before she sends, pays, deletes, posts or changes an account.
  risk: boolean
  allowance: number
  sources: Source[]
  topics: Record<string, number>
  muted: string[]
  feeds: string[]
  channels: string[]
  categories: string[]
  count: number
  videoSearch: boolean
  login: boolean
  notes: string
  watch?: string
  every?: number
  tasks?: string[]
  note?: boolean
  // Write replies to Slack direct messages and leave them there as drafts.
  slackDrafts?: boolean
  // Minutes before a meeting to say it is about to start. 0 is never.
  headsUp?: number
}
export const defaults: DiaSettings = {
  enabled: false,
  ai: false,
  morning: '08:30',
  weekends: false,
  summary: '18:00',
  weekly: 5,
  digest: '09:00',
  lead: 15,
  plans: true,
  transcribe: false,
  quietStart: '21:00',
  quietEnd: '08:00',
  mode: 'Normal',
  model: 'gpt-6-luna',
  out: 'other',
  risk: true,
  allowance: 300000,
  sources: [],
  topics: { 'LLM agents': 1, RAG: 1, evaluation: 1, MLOps: 1, 'computer vision': 1, Rust: 1, Electron: 1 },
  muted: [],
  feeds: ['https://techcrunch.com/feed/', 'https://www.theverge.com/rss/index.xml'],
  channels: [],
  categories: ['cs.AI', 'cs.CL', 'cs.LG', 'cs.CV'],
  count: 5,
  videoSearch: false,
  login: false,
  notes: '',
  watch: '',
  every: 3,
  tasks: [],
  note: true,
  slackDrafts: false,
  headsUp: 0
}
export interface Entry {
  id: string
  title: string
  source: string
  url: string
  detail: string
  at: number
  due?: number
  urgent?: boolean
  who?: string
}
export interface DiaItem extends Entry {
  status: 'open' | 'done' | 'snoozed' | 'archived'
  until?: number
  first: number
  completedAt?: number
  pinned?: boolean
  priority?: TaskPriority
  tags?: string[]
  estimate?: number
  // When it is planned for. Due says when it has to be finished.
  start?: number
  repeat?: Repeat
  repeatDay?: number
  // Shared by every turn of a repeating to-do, and the turn made when this one ended.
  series?: string
  nextId?: string
  steps?: Step[]
  // The time she already reminded you about.
  reminded?: number
  captureKey?: string
  dueOverride?: boolean
  // Set when Dia picks this for a day. It floats, with a reason and sometimes a reply ready to send.
  day?: string
  why?: string
  draft?: string
  // Dia thinks this is finished. Only the person can agree.
  proof?: { text: string; url?: string; refused?: boolean }
  // Someone else has it now. It stays away until it is time to ask again.
  waiting?: { who: string; since: number }
  // Kept, with no date and out of the way.
  someday?: boolean
  // How often it was put off to another day.
  delays?: number
  // Minutes before the due time to remind you.
  remind?: number
  // Every second week, say. From done means the next one counts from when this one was finished.
  every?: number
  fromDone?: boolean
  // Time worked on it, and when the clock was started if it is running.
  spent?: number
  timing?: number
  // The meeting or person to bring it up with.
  raise?: string
  // Shows how many days are left.
  countdown?: boolean
  // The chat it is worked on in.
  chat?: string
}
export interface Habit { id: string; title: string; at: number; weekdays?: boolean; days: string[] }
export interface Checklist { id: string; name: string; steps: string[] }
export const repeats = ['day', 'weekday', 'week', 'month', 'year'] as const
export type Repeat = (typeof repeats)[number]
export interface Step { text: string; done: boolean }
export const taskPriorities = ['low', 'normal', 'high', 'urgent'] as const
export type TaskPriority = (typeof taskPriorities)[number]
export interface TaskEdit {
  title?: string
  detail?: string
  due?: number | null
  start?: number | null
  repeat?: Repeat | null
  steps?: Step[]
  priority?: TaskPriority
  tags?: string[]
  estimate?: number | null
  pinned?: boolean
  // Until says when to ask again.
  waiting?: { who: string; until?: number } | null
  someday?: boolean
  remind?: number | null
  every?: number | null
  fromDone?: boolean
  raise?: string | null
  countdown?: boolean
  chat?: string | null
}
export interface TaskCapture extends TaskEdit {
  title: string
  url?: string
  captureKey?: string
}
export interface TaskStatusChange {
  id: string
  status: DiaItem['status']
  until?: number
  completedAt?: number
}
export interface Ref { title: string; who?: string; at?: number; why?: string; url?: string; source?: string; goal?: string; owner?: string; due?: number; draft?: string; item?: string }
export interface RunData {
  glance?: string
  top?: Ref[]
  urgent?: Ref[]
  agenda?: string[]
  context?: Ref[]
  questions?: string[]
  decisions?: string[]
  actions?: Ref[]
  done?: string[]
  slipped?: string[]
  next?: string[]
  goals?: string[]
  changes?: Change[]
  // What an answer is about, most important first, and one line for the rest.
  items?: Ref[]
  rest?: string
}
// Something the assistant offers to do. Nothing happens until you agree.
export interface Change {
  kind: 'todo' | 'goal' | 'event' | 'move' | 'done' | 'drop' | 'steps'
  title: string
  item?: string
  due?: number
  start?: number
  end?: number
  minutes?: number
  steps?: string[]
  repeat?: Repeat
  level?: Level
  // A day inside the week, month or quarter the goal is for.
  when?: number
}
export interface Meeting extends Entry {
  start: number
  end: number
  notes: string
  // Your own time, such as a focus block or an appointment: nobody else is invited, so it is not prepared or transcribed.
  alone?: boolean
  consent?: number
  transcript?: string
  recap?: string
  prep?: string
  prepData?: RunData
  recapData?: RunData
  pinned?: boolean
  // How much of the transcript the recap already covers.
  caught?: number
}
export interface DigestItem extends Entry {
  topics: string[]
  score: number
  vote: number
  why: string
  saved?: boolean
  read?: boolean
  dismissed?: boolean
}
export interface DiaPlan {
  id: string
  level: Level
  period: string
  goals: string
  accepted: boolean
  parent?: string
  at: number
  completedGoals?: string[]
}
// An app she could not read, why, and what puts it right.
export interface Unread { source: Source; why: string; fix: 'connect' | 'choose' | 'retry' }
// The last time each app was read, and what went wrong if the last try failed.
export type Reads = Partial<Record<Source, { at?: number; tried: number; found?: number; trouble?: Unread }>>
export interface DiaRun {
  id: string
  job: Job
  at: number
  ended?: number
  status: 'running' | 'done' | 'failed'
  tokens: number
  // What each kind of token would cost. Older runs did not record it.
  spent?: Spend
  text: string
  late: boolean
  meeting?: string
  links: Entry[]
  data?: RunData
  skipped?: string[]
  unread?: Unread[]
  asked?: string
  applied?: boolean
  pinned?: boolean
}
// unknown: tokens from older runs, which cannot be priced.
export type DiaSpend = Spend & { unknown: number }
export interface DiaState {
  settings: DiaSettings
  runs: DiaRun[]
  items: DiaItem[]
  plans: DiaPlan[]
  meetings: Meeting[]
  digest: DigestItem[]
  today: number
  week: number
  spend?: { today: DiaSpend; week: DiaSpend }
  reads?: Reads
  slack?: SlackDrafts
  // Finished work by day, kept after the items themselves expire.
  days: Record<string, number>
  habits?: Habit[]
  checklists?: Checklist[]
  // Minutes that finished to-dos took, by title.
  took?: Record<string, number[]>
}
export function dateKey(d: Date) {
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-')
}
export function planGoals(text: string) {
  return [...new Set(text.split('\n').map((line) => line.trim()).filter(Boolean))]
}
export function taskPriority(task: DiaItem): TaskPriority {
  return task.priority ?? (task.urgent ? 'urgent' : 'normal')
}
export function period(level: Level, date: Date) {
  const d = new Date(date)
  if (level === 'quarter') return d.getFullYear() + ' Q' + (1 + Math.floor(d.getMonth() / 3))
  if (level === 'month') return dateKey(d).slice(0, 7)
  if (level === 'week') d.setDate(d.getDate() - ((d.getDay() + 6) % 7))
  return dateKey(d)
}
