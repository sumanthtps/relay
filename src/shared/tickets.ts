// A Linear ticket that work was started from, and the update waiting to be posted back.
export interface TicketDraft { text: string; at: number; state: 'ready' | 'posting' | 'unsure' | 'posted' | 'skipped' }
export interface Ticket { key: string; url: string; title: string; projectId: string; sessionId: string; at: number; draft?: TicketDraft }

const LINK = /https:\/\/linear\.app\/([\w-]+)\/issue\/([a-z][a-z0-9]*-\d+)(\/[\w%.-]*)?(?:[?#][^\s<>)\]]*)?/i

export function ticketLink(text: string): { at: number; word: string; url: string; key: string; team: string; slug: string } | null {
  const m = LINK.exec(text)
  if (!m) return null
  const key = m[2]!.toUpperCase(), space = m[1]!.toLowerCase()
  const word = m[0].replace(/[.,;:!?]+$/, '')
  return { at: m.index, word, url: `https://linear.app/${space}/issue/${key}`, key, team: `${space}/${key.split('-')[0]}`, slug: (m[3] ?? '').slice(1).replace(/[-_.]+/g, ' ').trim() }
}

// Where each team's last ticket went. Oldest first, so the newest wins.
export const teamProjects = (tickets: Ticket[]): Record<string, string> =>
  Object.fromEntries([...tickets].sort((a, b) => a.at - b.at).map((t) => [ticketLink(t.url)?.team ?? '', t.projectId]))
