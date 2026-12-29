// A reply written for someone who messaged you on Slack. It is only ever a draft: you read it, change it and send it in Slack.
export interface SlackDraft {
  id: string
  who: string
  text: string
  link: string
  at: number
  // Slack keeps one draft in each conversation. When you already had one, yours stays and this one waits here.
  saved: boolean
  why?: string
  opened?: boolean
}
export interface SlackDrafts {
  on: boolean
  // 'add' means Slack is not in your ChatGPT yet.
  state: 'off' | 'new' | 'ok' | 'add' | 'trouble'
  why?: string
  checked?: number
  busy: boolean
  drafts: SlackDraft[]
}
export const SLACK_ADD = 'https://chatgpt.com/apps/slack/asdk_app_69a1d78e929881919bba0dbda1f6436d'
