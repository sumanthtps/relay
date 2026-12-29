import type { Entry } from '../../shared/dia'
import { web } from './digest'

// What an app answered, kept as it came. Nobody retypes it, so it is quick and nothing is lost on the way.
export interface Found { rows: Entry[]; unread?: number }
const when = (v: unknown) => { const n = typeof v === 'string' && /^\d{12,}$/.test(v) ? Number(v) : Date.parse(String(v ?? '')); return Number.isFinite(n) ? n : 0 }
const cut = (v: unknown, n: number) => String(v ?? '').replace(/[ \t\r]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim().slice(0, n)
const list = (v: any): any[] => (Array.isArray(v) ? v : [])

function mails(results: any[]): Found {
  const threads = new Map<string, any>()
  for (const r of results)
    for (const m of r.threads ? list(r.threads).flatMap((t) => list(t.messages)) : r.messages ? list(r.messages) : [r]) {
      const key = m.threadId ?? m.id, old = threads.get(key)
      if (!key) continue
      // The newest message speaks for the thread, with its full text when it was opened.
      if (!old || when(m.internalDate ?? m.date) >= when(old.internalDate ?? old.date)) threads.set(key, old?.id === m.id ? { ...old, ...m, plaintextBody: m.plaintextBody ?? old.plaintextBody } : m)
    }
  const rows = [...threads.values()].map((m): Entry => {
    const labels = list(m.labelIds).map(String), who = list(m.addressDisplayNames).find((a) => a.emailAddress === m.sender)?.displayName || cut(m.sender, 120), at = when(m.internalDate ?? m.date)
    const said = [labels.includes('UNREAD') && 'unread', labels.includes('STARRED') && 'starred', labels.includes('SENT') && 'I sent this'].filter(Boolean).join(', ')
    return { id: String(m.id), source: 'gmail', title: cut(m.subject || 'No subject', 300), url: web(String(m.viewUrl ?? '')) || 'https://mail.google.com/', who, at,
      detail: JSON.stringify({ from: who, sent: at ? new Date(at).toString().slice(0, 21) : undefined, state: said || 'read', says: cut(m.plaintextBody || m.snippet, 2500) }) }
  })
  return { rows, unread: rows.filter((r) => r.detail.includes('"state":"unread')).length }
}
function events(results: any[]): Found {
  const all = results.flatMap((r) => (r.events || r.items ? list(r.events ?? r.items) : r.start ? [r] : [])).filter((e) => e.start && e.status !== 'cancelled')
  return { rows: [...new Map(all.map((e) => [e.id, e])).values()].map((e): Entry => {
    const people = list(e.attendees).filter((a) => !a.self && !a.resource), time = (t: any) => (t?.dateTime ? new Date(t.dateTime).toString().slice(0, 21) : t?.date ? t.date + ', all day' : undefined)
    return { id: String(e.id), source: 'google-calendar', title: cut(e.summary || 'No title', 300), url: web(String(e.htmlLink ?? '')) || 'https://calendar.google.com/', at: when(e.start.dateTime ?? e.start.date),
      detail: JSON.stringify({ start: time(e.start), end: time(e.end), with: people.map((a) => a.displayName || a.email).slice(0, 12), myAnswer: list(e.attendees).find((a) => a.self)?.responseStatus, where: e.location, join: web(String(e.hangoutLink ?? list(e.conferenceData?.entryPoints).find((x) => x.entryPointType === 'video')?.uri ?? '')) || undefined, about: cut(e.description, 800) || undefined }) }
  }) }
}
// Room for one app's answer, shared between the calls that made it.
const room = 30000
export function found(source: string, texts: string[]): Found {
  const whole = texts.map((t) => { try { const v = JSON.parse(t); return v && typeof v === 'object' && !Array.isArray(v) ? v : undefined } catch { return undefined } })
  if (['gmail', 'google-calendar'].includes(source) && whole.every(Boolean)) {
    const known = source === 'gmail' ? mails(whole) : events(whole), empty = whole.every((v) => Object.values(v).every((x) => !Array.isArray(x) || !x.length) || v.calendars || v.defaultReminders)
    if (known.rows.length || empty) return { ...known, rows: known.rows.sort((a, b) => b.at - a.at).slice(0, 40) }
  }
  const said = texts.map((t) => t.trim()).filter((t) => t && !/^(\[\s*\]|\{\s*\})$/.test(t))
  return { rows: said.map((t, n) => ({ id: source + ':' + n, source, title: 'What the app answered', url: '', at: Date.now(), detail: t.slice(0, Math.floor(room / said.length)) })) }
}
