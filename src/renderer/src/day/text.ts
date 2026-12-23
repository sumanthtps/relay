import { jobs, type DiaRun, type Meeting, type Ref, type RunData } from '../../../shared/dia'
import { clock, plain } from '../../../shared/dia-day'
import { api, openSession, safe, toast } from '../store'

export const sourceName = (source: string) => ({
  'google-calendar': 'Google Calendar', gmail: 'Gmail', github: 'GitHub', slack: 'Slack', notion: 'Notion', linear: 'Linear', youtube: 'YouTube', Manual: 'Added by you'
})[source] ?? source
export function openLink(url: string) {
  if (url.startsWith('relay:')) void openSession(url.slice(6))
  else if (/^https?:\/\//.test(url)) window.open(url, '_blank', 'noopener')
}
export async function copyText(text: string, label: string) { if ((await safe(api.call('copyText', text))) !== null) toast(label + ' copied') }
export async function saveText(name: string, text: string) { if (await safe(api.call('diaSaveMarkdown', name, text))) toast('Saved') }

const line = (r: Ref) => [r.url ? `[${r.title}](${r.url})` : r.title, r.owner, r.due && new Date(r.due).toLocaleDateString(), r.why].filter(Boolean).join(' · ')
function sections(d?: RunData) {
  const parts: [string, string[] | undefined][] = [['Agenda', d?.agenda], ['Background', d?.context?.map(line)], ['Decisions', d?.decisions], ['Actions', d?.actions?.map(line)], ['Questions', d?.questions], ['Done', d?.done], ['Slipped', d?.slipped], ['Next', d?.next]]
  return [d?.glance && plain(d.glance), ...parts.filter(([, rows]) => rows?.length).map(([title, rows]) => `## ${title}\n\n${rows!.map((r) => '- ' + r).join('\n')}`)].filter(Boolean).join('\n\n')
}
export const reportText = (run: DiaRun) => ['# ' + jobs[run.job], new Date(run.at).toLocaleString(), run.data ? sections(run.data) : run.text].filter(Boolean).join('\n\n')
export const recapText = (m: Meeting) => ['# ' + m.title, `${new Date(m.start).toLocaleDateString()}, ${clock(m.start)} to ${clock(m.end)}`, m.notes.trim() && '## Notes\n\n' + m.notes.trim(), m.recapData ? sections(m.recapData) : m.recap].filter(Boolean).join('\n\n')
