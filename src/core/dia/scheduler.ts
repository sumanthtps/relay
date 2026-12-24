import { dateKey, period, levels, type DiaSettings, type Job, type Meeting } from '../../shared/dia'

export const minute = 60000
export function at(d: Date, time: string) {
  const [h, m] = time.split(':').map(Number)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m).getTime()
}
export function quiet(s: DiaSettings, d: Date) {
  const from = at(d, s.quietStart),
    to = at(d, s.quietEnd)
  return from <= to ? +d >= from && +d < to : +d >= from || +d < to
}
// Meetings have their own lane, so a digest that is still running never holds up a prep. A question has one too.
export const lane = (job: string): 'meeting' | 'day' | 'ask' => (job === 'ask' ? 'ask' : ['calendar', 'prep', 'after', 'invite'].includes(job) ? 'meeting' : 'day')
export type Fire = { job: Job | 'invite'; time: number; key: string; meeting?: string }
export function schedule(s: DiaSettings, now: Date, meetings: Meeting[]): Fire[] {
  const out: Fire[] = []
  for (let i = 0; i < 2; i++) {
    const d = new Date(now)
    d.setDate(d.getDate() + i)
    const add = (job: Job, time: string) => out.push({ job, time: at(d, time), key: job + ':' + dateKey(d) })
    if (s.ai) add('digest', s.digest)
    if (!s.enabled) continue
    const work = d.getDay() > 0 && d.getDay() < 6
    if (s.plans && work) {
      const previous = new Date(d)
      previous.setDate(d.getDate() - (d.getDay() === 1 ? 3 : 1))
      for (const level of levels.slice(0, 3)) if (period(level, d) !== period(level, previous)) add(level, '09:00')
    }
    if (work || s.weekends) add('morning', s.morning)
    add(d.getDay() === s.weekly ? 'weekly' : 'daily', s.summary)
  }
  if (s.enabled) {
    for (const [job, n] of [
      ['calendar', 30],
      ['pending', Math.max(1, Math.min(24, s.every ?? 3)) * 60]
    ] as const) {
      if (job === 'calendar' && !s.sources.includes('google-calendar')) continue
      const time = Math.floor(+now / (minute * n)) * minute * n
      for (const t of [time, time + n * minute]) out.push({ job, time: t, key: job + ':' + t })
    }
    for (const m of meetings) {
      if (m.alone) continue
      const add = (job: Fire['job'], time: number) => out.push({ job, time, meeting: m.id, key: job + ':' + m.id })
      if (+now < m.start && !m.prep) add('prep', m.start - s.lead * minute)
      if (s.transcribe && +now < m.end && !m.consent) add('invite', m.start)
      // A recap needs something that was said or written. Dia follows a transcript live, so that one is due at once.
      if (!m.recap && m.end >= at(now, '00:00') && (m.transcript || m.notes.trim())) add('after', m.end + (m.transcript ? 0 : 5 * minute))
    }
  }
  return out.sort((a, b) => a.time - b.time || Number(lane(a.job) === 'day') - Number(lane(b.job) === 'day'))
}
