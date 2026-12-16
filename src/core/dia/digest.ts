import { DOMParser } from '@xmldom/xmldom'
import { lookup } from 'node:dns/promises'
import { get } from 'node:https'
import ip from 'ipaddr.js'
import type { DiaSettings, DigestItem, Entry } from '../../shared/dia'
import { day } from './store'

export function web(value: string) {
  try {
    const u = new URL(value)
    if (['https:', 'http:'].includes(u.protocol) && !u.username && !u.password) return u.href
  } catch {}
  return ''
}
// Pin the public IPv4 address for this request, including each redirect.
async function read(url: string, signal: AbortSignal, redirects = 3): Promise<string> {
  const u = new URL(url)
  if (!web(url) || u.protocol !== 'https:' || u.port || redirects < 0) throw Error('Invalid feed')
  const { address } = await lookup(u.hostname, { family: 4 })
  if (ip.parse(address).range() !== 'unicast') throw Error('Private feed')
  return new Promise((resolve, reject) => {
    const req = get(
      u,
      { agent: false, family: 4, lookup: (_h, _o, cb) => cb(null, address, 4), signal, headers: { 'User-Agent': 'Thunder-Dia/1.0' } },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume()
          try {
            if (res.statusCode! >= 300 && res.statusCode! < 400 && res.headers.location)
              return resolve(read(new URL(res.headers.location, u).href, signal, redirects - 1))
          } catch {}
          return reject(Error('Feed unavailable'))
        }
        let text = ''
        res.setEncoding('utf8').on('data', (chunk) => {
          text += chunk
          if (text.length > 3000000) req.destroy(Error('Feed too large'))
        })
        res.on('end', () => resolve(text)).on('error', reject)
      }
    )
    req.on('error', reject)
  })
}
export function entry(source: string, title: string, url: string, detail = '', at = Date.now()): Entry {
  return { id: web(url), source, title: title.trim().slice(0, 300), url: web(url), detail: detail.slice(0, 650), at: at || Date.now() }
}
export function parseFeed(xml: string, source: string) {
  if (/<!DOCTYPE/i.test(xml)) throw Error('Unsupported XML')
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  return [...Array.from(doc.getElementsByTagName('entry')), ...Array.from(doc.getElementsByTagName('item'))]
    .slice(0, 50)
    .map((e) => {
      const value = (tag: string) => e.getElementsByTagName(tag)[0]?.textContent?.trim() || ''
      return entry(
        source,
        value('title'),
        e.getElementsByTagName('link')[0]?.getAttribute('href') || value('link'),
        (value('summary') || value('description')).replace(/<[^>]+>/g, ''),
        Date.parse(value('published') || value('pubDate') || value('updated'))
      )
    })
    .filter((x) => x.url && x.title)
}
export function rank(entries: Entry[], s: DiaSettings, history: DigestItem[]): DigestItem[] {
  const unique = new Map<string, DigestItem>()
  for (const e of entries) {
    const text = [e.title, e.source, e.url, e.detail].join(' ').toLowerCase()
    const has = (word: string) => text.includes(word.toLowerCase())
    const topics = Object.keys(s.topics).filter(has)
    if (!e.url || s.muted.some(has) || topics.some((t) => s.topics[t] < 0)) continue
    const votes = history.filter((h) => h.topics.some((t) => topics.includes(t))).reduce((n, h) => n + h.vote, 0)
    const score = topics.reduce((n, t) => n + s.topics[t] * 3, 0) + Math.max(-4, Math.min(4, votes))
    unique.set(e.url, {
      ...e,
      id: e.url,
      topics,
      score,
      vote: 0,
      why: (topics.length ? 'Matches ' + topics.join(', ') : e.source) + (votes ? ' · ' + votes + ' net votes on similar stories' : '')
    })
  }
  return [...unique.values()].sort((a, b) => b.score - a.score || b.at - a.at)
}
export async function feeds(s: DiaSettings, signal: AbortSignal, missed: string[]) {
  const tasks: Promise<Entry[]>[] = []
  function load(name: string, url: string, parse = (raw: string) => parseFeed(raw, name)) {
    if (s.muted.some((w) => (name + ' ' + url).toLowerCase().includes(w.toLowerCase()))) return
    tasks.push(
      read(url, AbortSignal.any([signal, AbortSignal.timeout(15000)]))
        .then(parse)
        .catch(() => {
          missed.push(name)
          return []
        })
    )
  }
  load(
    'Hacker News',
    'https://hn.algolia.com/api/v1/search?tags=story&hitsPerPage=60&numericFilters=created_at_i%3E' + Math.floor((Date.now() - day) / 1000),
    (raw) =>
      JSON.parse(raw).hits.map((x: any) =>
        entry('Hacker News', x.title, x.url || 'https://news.ycombinator.com/item?id=' + x.objectID, '', x.created_at_i * 1000)
      )
  )
  load('Hugging Face', 'https://huggingface.co/api/daily_papers', (raw) =>
    JSON.parse(raw).map((x: any) =>
      entry('Hugging Face', x.paper.title, 'https://huggingface.co/papers/' + x.paper.id, x.paper.summary, Date.parse(x.publishedAt))
    )
  )
  if (s.categories.length)
    load(
      'arXiv',
      'https://export.arxiv.org/api/query?sortBy=submittedDate&sortOrder=descending&max_results=50&search_query=' +
        encodeURIComponent(s.categories.map((x) => 'cat:' + x).join(' OR '))
    )
  for (const feed of s.feeds.slice(0, 20)) {
    try {
      load(new URL(feed).hostname, feed)
    } catch {
      missed.push('Invalid RSS URL')
    }
  }
  for (const id of s.channels.slice(0, 30)) load('YouTube', 'https://www.youtube.com/feeds/videos.xml?channel_id=' + encodeURIComponent(id))
  return (await Promise.all(tasks)).flat().filter((x) => x.at > Date.now() - 7 * day)
}
