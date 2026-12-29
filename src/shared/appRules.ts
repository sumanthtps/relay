// Starts work in a project when something happens in Slack or Linear. Thunder looks through the apps in ChatGPT and Codex, without a model.
export type RuleApp = 'slack' | 'linear'
export interface AppStart { at: number; key: string; title: string; url: string; sessionId: string | null; why: string; byHand?: boolean }
export interface AppRule {
  id: string
  app: RuleApp
  // Slack: a word written in a channel. Linear: given to me, or given a label.
  on: 'said' | 'assigned' | 'labeled'
  channel: string
  // The word in Slack, or the label in Linear.
  word: string
  // Slack: also when someone else writes it.
  anyone: boolean
  projectId: string
  prompt: string
  perDay: number
  enabled: boolean
  since: number
  // Linear: false until what was already there has been noted.
  noted: boolean
  seen: string[]
  started: AppStart[]
  lookedAt: number | null
  error: string | null
}

export const channelName = (text: string): string | null => /^#?([\p{Ll}\p{Lo}\p{N}_-]{1,80})$/u.exec(text.trim().toLowerCase())?.[1] ?? null
// One plain word, so it can never add a search filter of its own.
export const plainWord = (text: string): string | null => /^[\p{L}\p{N}_-]{2,40}$/u.test(text.trim()) ? text.trim() : null

export function ruleSays(r: Pick<AppRule, 'app' | 'on' | 'channel' | 'word' | 'anyone'>): string {
  if (r.app === 'slack') return `When ${r.anyone ? 'someone writes' : 'you write'} “${r.word}” in #${r.channel}`
  return r.on === 'assigned' ? 'When a Linear issue is given to you' : `When a Linear issue has the label ${r.word}`
}
