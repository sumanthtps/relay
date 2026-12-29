import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { I } from './icons'
import { SearchField } from './SearchField'
import { api, safe, set, toast, useStore, useKept } from './store'
import { planLeft, useEngines } from './river/views'
import { read as speak, type Reading as Voice } from './day/voice'
import { GITHUB_SIGNED_OUT } from '../../shared/github'
import { matchPath, prefixDiffPaths, reviewLinks } from '../../shared/reviewDiff'
import { localModelName } from '../../shared/localModels'
import type { CodeReview, PrThread, ReviewConfig } from '../../core/codereview'
import type { MergeCursor, PullQueueItem } from '../../core/pullQueues'
import { RoomContext, type Pane, type Room, type Since, type Spot } from './isles/ctx'
import { ago, commentsOf, hillsOf, inTab, islesOf, leavesOf, level, openComment, stateOf, toLookAt, type Isle, type Queues, type Tab } from './isles/model'
import { Faces, MainPane, SendPane } from './isles/Main'
import { DEPTHS, scores, type Depth } from '../../shared/reviewReport'
import { rateFiles } from '../../shared/reviewRisk'
import { Dropdown } from './Dropdown'
import { KeysPane } from './isles/Extras'
import { chosenSets, SetsButton, SetsPane } from './isles/Sets'
import { KnowPane } from './isles/Know'
import { Dot, openLink, Tool } from './isles/Notes'
import { Lost, useAsked, type LostPart } from './isles/Lost'
import { Reading, type Reader } from './isles/Reading'
import { Sea, type SeaMode } from './isles/scene'
import { SetupPane } from './isles/Setup'
import { see, seenOf, useSeen } from './isles/seen'
import { LAYERS } from './isles/shader'
import './isles/isles.css'

const TABS: [Tab, string][] = [['all', 'All'], ['needs', 'Needs my review'], ['mine', 'Mine in review'], ['reviewed', 'Reviewed by me'], ['merged', 'Merged by me'], ['history', 'History']]
const NOTHING = new Set<string>()
type Row = { key: string; title: string; repo: string; by: string; text: string; tone: string; faces: Isle['reviewers']; at: number; open: () => void }

function useConfig() {
  const [cfg, putCfg] = useState<ReviewConfig | null>(null)
  const [why, setWhy] = useState('')
  const load = () => void api.call('crConfig').then((c) => { putCfg(c); setWhy('') }, (e: Error) => setWhy(e.message))
  useEffect(load, [])
  const setCfg = useCallback((patch: Partial<ReviewConfig>) => {
    putCfg((c) => c && { ...c, ...patch })
    void safe(api.call('crSetConfig', patch)).then((ok) => { if (!ok) load() })
  }, [])
  return { cfg, why: cfg ? '' : why, load, setCfg, putCfg: useCallback((next: ReviewConfig | null) => { if (next) putCfg(next) }, []) }
}

export function CodeReviewPage() {
  const sidebarHidden = useStore((s) => s.sidebarHidden), tick = useStore((s) => s.crTick), reviewId = useStore((s) => s.reviewId), engines = useEngines(), theme = useStore((s) => s.settings?.theme)
  const { cfg, setCfg, putCfg, why: noCfg, load: loadCfg } = useConfig()
  const [reviews, setReviews] = useState<CodeReview[] | null>(null)
  const [queues, setQueues] = useState<Queues>({})
  const [errors, setErrors] = useState<Partial<Record<Tab | 'requested' | 'awaiting' | 'list', string>>>({})
  const [older, setOlder] = useState<{ cursor: MergeCursor | null; busy: boolean }>({ cursor: null, busy: false })
  const [tab, setTab] = useState<Tab>('all')
  const [flat, setFlat] = useState(() => localStorage.getItem('thunder:cr-rows') === '1')
  const [find, setFind] = useState('')
  const [key, setKey] = useState<string | null>(null)
  const [mode, setMode] = useState<SeaMode>('home')
  const [pane, setPane] = useState<Pane>('')
  const [nid, setNid] = useState<string | null>(null)
  const [unopened, setUnopened] = useState<{ key: string; why: string; busy: boolean } | null>(null)
  const [starting, setStarting] = useState(false)
  const [nudge, setNudge] = useState(false)
  const [shown, setShown] = useState<Set<string>>(new Set())
  const [asks, setAsks] = useKept<string[]>('review:next', [])
  const [picks, pick] = useKept<string[]>('review:sets', [])
  const [here, setHere] = useState('')
  const [width, setWidth] = useState(1200)
  const [tour, setTour] = useState<{ say: string; spot: Spot } | null>(null)
  const [works, setWorks] = useState(true)
  const seen = useSeen()
  const stage = useRef<HTMLDivElement>(null), water = useRef<HTMLCanvasElement>(null), ink = useRef<HTMLCanvasElement>(null), orb = useRef<HTMLDivElement>(null), reader = useRef<Reader>(null), panel = useRef<HTMLElement>(null)
  const scene = useRef<Sea>(null), voice = useRef<Voice>(null), side = useRef(0)
  const narrow = width < 760, nav = width < 940 ? 0 : 212
  side.current = nav

  const load = useCallback(() => void api.call('crList').then((rows) => { setReviews(rows); setErrors((e) => ({ ...e, list: undefined })) }, (e: Error) => setErrors((x) => ({ ...x, list: e.message }))), [])
  useEffect(load, [tick])
  const queue = useCallback(async (kind: 'requested' | 'awaiting' | 'reviewed') => {
    try {
      const rows = await api.call('crPullQueue', kind)
      setQueues((q) => ({ ...q, [kind]: rows }))
      setErrors((e) => ({ ...e, [kind]: undefined }))
    } catch (e) { setErrors((x) => ({ ...x, [kind]: (e as Error).message })) }
  }, [])
  const refresh = useCallback(() => { void queue('requested'); void queue('awaiting') }, [])
  useEffect(() => {
    refresh()
    const timer = setInterval(() => { if (!document.hidden) refresh() }, 5 * 60_000)
    return () => clearInterval(timer)
  }, [])
  const merges = async (cursor: MergeCursor | null) => {
    setOlder({ cursor, busy: true })
    try {
      const page = await api.call('crMergePage', cursor)
      setQueues((q) => ({ ...q, merged: [...new Map([...(cursor ? q.merged ?? [] : []), ...page.rows].map((p) => [p.url, p])).values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)) }))
      setErrors((e) => ({ ...e, merged: undefined }))
      setOlder({ cursor: page.cursor, busy: false })
    } catch (e) { setErrors((x) => ({ ...x, merged: (e as Error).message })); setOlder({ cursor, busy: false }) }
  }
  useEffect(() => {
    if (tab === 'reviewed' && !queues.reviewed) void queue('reviewed')
    if (tab === 'merged' && !queues.merged && !older.busy) void merges(null)
  }, [tab])

  const { isles, me } = useMemo(() => {
    const got = islesOf(reviews ?? [], queues, reviewId ?? null), now = Date.now(), later = cfg?.later ?? {}
    const isles = got.isles.map((i) => (later[i.key]?.until ?? 0) > now ? { ...i, later: later[i.key]!.until } : i)
    return { me: got.me, isles: [...isles.filter((i) => !i.later), ...isles.filter((i) => i.later)] }
  }, [reviews, queues, reviewId, cfg?.later])
  const record = useMemo(() => scores(reviews ?? []), [reviews])
  const isle = isles.find((i) => i.key === key) ?? null, review = isle?.review ?? null
  const [text, setText] = useKept(mode === 'home' ? 'review' : `review:${review?.id}`, '')
  const sent = () => setText((now) => now === text ? '' : now)
  const box = useRef<HTMLInputElement>(null)
  useEffect(() => { if (!reviewId) box.current?.focus() }, [])
  const matches = (i: { title: string; repo: string; author: string; reviewers: Isle['reviewers'] }) => !find.trim() || `${i.title} ${i.repo} ${i.author} ${i.reviewers.map((v) => v.name).join(' ')}`.toLowerCase().includes(find.trim().toLowerCase())
  const inside = isles.filter((i) => inTab(i, tab)), listed = inside.filter(matches)
  const listing = flat || !works || tab === 'reviewed' || tab === 'merged' || tab === 'history'
  const afloat = useMemo(() => { const sea = tab === 'reviewed' || tab === 'merged' || tab === 'history' ? [] : listed; return isle && !sea.slice(0, LAYERS).includes(isle) ? [isle, ...sea] : sea }, [isles, tab, find, key])
  const drawn = afloat.slice(0, LAYERS)

  const [again_, bump] = useState(0)
  const done_ = !!isle?.url && review?.status === 'done'
  const diff = useAsked<string>(!review || review.local && review.status === 'running' ? null : review.id, () => api.call('crDiff', review!.id), `${review?.status} ${review?.files?.length}`)
  const threads = useAsked<PrThread[]>(done_ ? `${isle!.key} ${review!.id}` : null, () => api.call('crThreads', isle!.url), again_)
  const since = useAsked<Since | null>(done_ && !review!.quick ? review!.id : null, () => api.call('crSince', review!.id), again_)
  const commits = useAsked(done_ ? `${isle!.key}@${review!.pr.commit}` : null, () => api.call('crCommits', isle!.url), again_)
  // One commit on its own. Notes and read marks belong to the whole change, so they stay out of it.
  const [sha, setSha] = useState<string | null>(null)
  const one = useAsked(sha && isle ? sha : null, () => api.call('crCommitDiff', isle!.url, sha!))
  useEffect(() => setSha(null), [key, review?.id])
  const oneDiff = useMemo(() => one.value && isle?.tag ? prefixDiffPaths(one.value, isle.tag.slice(0, -1)) : one.value ?? '', [one.value, isle?.tag])
  const text_ = diff.value ?? ''
  const leaves = useMemo(() => isle ? leavesOf(isle, text_) : [], [isle, text_])
  const mark = (i: Isle) => `${i.key}@${(i.tag ? [i.review!.pr, ...(i.review!.related ?? [])].find((p) => p.url.toLowerCase() === i.key) : i.review?.pr)?.commit ?? ''}`
  const seenIn = (i: Isle) => (path: string) => { const fresh = i.review?.fresh; return fresh && !fresh[path]?.length ? 1 : seenOf(mark(i), path) }

  useEffect(() => {
    const sea = new Sea(stage.current!, water.current!, ink.current!, () => side.current)
    scene.current = sea
    setWorks(sea.works)
    const watch = new ResizeObserver(() => setWidth(stage.current!.clientWidth))
    watch.observe(stage.current!)
    return () => { watch.disconnect(); voice.current?.stop(); sea.dispose() }
  }, [])
  useEffect(() => scene.current?.theme(), [theme])
  useEffect(() => { if (scene.current) scene.current.covered = listing && mode === 'home' }, [listing, mode])
  useEffect(() => scene.current?.set(drawn.map((i) => ({
    key: i.key, hills: hillsOf(i, i === isle ? leaves : leavesOf(i, '')), running: i.review?.status === 'running', readers: i.review?.reviewers.filter((r) => r.status === 'running').length || 1, seen: seenIn(i), group: i.group,
    lights: commentsOf(i).filter((c) => c.published || c.resolved || openComment(c)).map((c) => ({ id: c.id, path: c.file, level: level(c), open: openComment(c) }))
  }))), [drawn, leaves, seen])
  useEffect(() => scene.current?.go(isle ? mode : 'home', isle ? key : null), [mode, key, !!isle])
  useEffect(() => { if (scene.current) { scene.current.file = tour?.spot.file ?? here; scene.current.light = nid; scene.current.wake() } }, [here, nid, tour])

  const stopTour = () => { voice.current?.stop(); voice.current = null; setTour(null) }
  const home = useCallback(() => { stopTour(); setMode('home'); setKey(null); setPane(''); setNid(null); set({ reviewId: undefined }) }, [])
  const enter = (at: string, id?: string) => { stopTour(); setKey(at); setNid(null); setShown(new Set()); setMode('over'); setPane('main'); set({ reviewId: id }) }
  const openUrl = async (url: string) => {
    const at = url.toLowerCase(), known = isles.find((i) => i.key === at)?.review ?? (reviews ?? []).filter((r) => !r.quick && !r.local && [r.pr, ...(r.related ?? [])].some((p) => p.url.toLowerCase() === at)).sort((a, b) => b.createdAt - a.createdAt)[0]
    if (isles.some((i) => i.key === at) || known) enter(at, known?.id)
    if (known && !known.quick) return
    setUnopened((u) => u?.key === at ? { ...u, busy: true } : null)
    const opened = await api.call('crRead', url).catch((e: Error) => { setUnopened({ key: at, why: e.message, busy: false }); if (!isles.some((i) => i.key === at)) toast(e.message); return null })
    if (!opened) return
    setUnopened(null)
    setReviews((rows) => rows?.some((r) => r.id === opened.id) ? rows : [opened, ...(rows ?? [])])
    enter(at, opened.id)
  }
  // Other pages open a review by its id.
  useEffect(() => {
    if (!reviews) return
    if (!reviewId) { if (key && review && mode !== 'home') home(); return }
    if (review?.id === reviewId) return
    const first = isles.find((i) => i.review?.id === reviewId)
    if (first) { setKey(first.key); setNid(null); setMode((m) => m === 'home' ? 'over' : m); setPane((p) => p || 'main') } else if (!reviews.some((r) => r.id === reviewId)) home()
  }, [reviewId, reviews, isles])

  const show = (r: CodeReview | null) => { if (r) { setReviews((rows) => rows?.some((x) => x.id === r.id) ? rows : [r, ...(rows ?? [])]); if (mode !== 'home') { setMode('over'); setPane('main'); set({ reviewId: r.id }) } } }
  const start = async (urls: string[], words: string[]) => {
    if (starting) return null
    setStarting(true)
    const sets = chosenSets(cfg?.sets ?? [], picks), mode = { asks: words, ...(sets.length && { sets }) }
    const r = await safe(urls.length === 1 ? api.call('crStart', urls[0]!, mode) : api.call('crStartMany', urls, mode))
    setStarting(false)
    show(r)
    return r
  }
  const reading = (spot?: Spot) => {
    if (!isle || review?.status !== 'done') return
    if (sha && spot && mode === 'read') return reader.current?.to(spot)
    setSha(null)
    const target = spot ?? { file: leaves.find((l) => l.kind !== 'quiet' && seenIn(isle)(l.path) < 1)?.path ?? leaves[0]?.path ?? '', line: null }
    const other = isle.tag && !target.file.startsWith(isle.tag) ? isles.find((i) => i.group === isle.group && target.file.startsWith(i.tag)) : undefined
    if (other) setKey(other.key)
    setNid(target.id ?? null)
    const was = mode === 'read' && !other
    setMode('read')
    setPane('')
    setTimeout(() => reader.current?.to(target, !was), was ? 0 : 40)
  }
  const walk = () => {
    const stops = (review?.walk ?? []).filter((w) => !isle!.tag || w.file.startsWith(isle!.tag))
    if (!stops.length || tour) return
    voice.current = speak(stops.map((w) => w.say), false, {
      line: (i) => { const w = stops[i]!, spot = { file: matchPath(leaves.map((l) => l.path), w.file) ?? w.file, line: w.line }; setTour({ say: w.say, spot }); reading(spot) },
      word: () => {}, silent: () => {}, done: () => setTour(null)
    })
  }
  // Dia's light rests at the end of the line she is talking about.
  useEffect(() => {
    if (!tour) return
    const place = () => {
      const line = stage.current?.querySelector('.isle-line.cur'), words = line?.querySelector('span span, span'), box = stage.current!.getBoundingClientRect()
      const at = line?.getBoundingClientRect(), end = words?.getBoundingClientRect()
      if (orb.current) orb.current.style.transform = at ? `translate(${Math.min((end?.right ?? at.right) - box.left + 24, box.width - (narrow ? 30 : 330))}px,${at.top - box.top + at.height / 2}px)` : `translate(${box.width / 2}px,${box.height - 130}px)`
    }
    const timer = setInterval(place, 250)
    place()
    return () => clearInterval(timer)
  }, [tour, narrow])

  const shut = () => { setPane(mode === 'over' ? 'main' : '') }
  const back = () => { stopTour(); setSha(null); if (mode === 'read') { setMode('over'); setPane('main'); setNid(null) } else home() }
  const next = (step: number) => {
    const order = new Map(leaves.map((l, i) => [l.path, i])), list = isle ? toLookAt(isle).sort((a, b) => (order.get(a.file) ?? 99) - (order.get(b.file) ?? 99) || (a.line ?? 0) - (b.line ?? 0)) : []
    if (!list.length) return
    const at = list.findIndex((c) => c.id === nid), c = list[(at + step + list.length + (at < 0 && step < 0 ? 1 : 0)) % list.length]!
    reading({ file: c.file, line: c.line, id: c.id })
  }
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || document.querySelector('[role=dialog],dialog[open]')) return
      const typing = (e.target as HTMLElement).closest?.('input,textarea,select,[role=menu]')
      if (e.key === 'Escape') {
        if (tour) stopTour(); else if (typing) (e.target as HTMLElement).blur(); else if (pane && pane !== 'main') shut(); else if (nid) setNid(null); else if (mode !== 'home') back(); else return
        e.preventDefault()
      } else if (!typing && mode === 'read') {
        const list = view?.leaves ?? [], at = list.findIndex((l) => l.path === here), to = e.key === 'n' ? list[at + 1] : e.key === 'b' ? list[at - 1] : undefined
        if (e.key === '?') setPane(pane === 'keys' ? '' : 'keys'); else if (to) reading({ file: to.path, line: null }); else if (sha) return; else if (e.key === 'm') { if (room && at >= 0) room.see(here, room.seen(here) >= 1 ? 0 : 1) }
        else if (e.key === 'j') next(1); else if (e.key === 'k') next(-1); else if (nid && 'pfx'.includes(e.key)) window.dispatchEvent(new CustomEvent('isle-key', { detail: e.key }))
      }
    }
    window.addEventListener('keydown', press)
    return () => window.removeEventListener('keydown', press)
  })
  useEffect(() => { panel.current?.scrollTo(0, 0) }, [pane, key])

  const links = mode === 'home' ? reviewLinks(text) : null, nobody = !!links?.urls.length && !!cfg && !cfg.reviewers.length
  // Why the button does nothing yet, said on the button and, once it is pressed, above the box.
  const off = starting ? 'Starting the review' : mode !== 'home' && !review ? 'Wait until the pull request has opened' : !text.trim() ? mode === 'home' ? 'Paste a pull request link to start a review' : 'Write something for the reviewers first' : nobody ? 'Choose a reviewer first' : ''
  useEffect(() => { if (!off) setNudge(false) }, [off])
  const sends = mode !== 'home' ? 'Tell them' : text.trim() && !links!.urls.length && !/https?:|github\.com/i.test(text) ? 'Keep this for the next review' : 'Start review'
  const lost: Room['lost'] = {
    diff: { ...diff, what: 'The changed lines could not be loaded.' },
    rest: [{ ...threads, what: 'The conversation on GitHub could not be loaded.' }, { ...since, what: 'Thunder could not check for newer changes.' }],
    open: { what: 'This pull request could not be opened.', why: unopened && unopened.key === isle?.key ? unopened.why : undefined, busy: !!unopened?.busy, again: () => { if (isle?.url) void openUrl(isle.url) } }
  }

  const say = async () => {
    const words = text.trim()
    if (off) { setNudge(true); if (nobody) setPane('setup'); else box.current?.focus(); return }
    if (mode !== 'home' && review) {
      if (reviewLinks(words).urls.length) return toast('Go back to add pull requests')
      if (await safe(api.call('crAsk', review.id, words))) sent()
      return
    }
    const { urls, focus, error } = reviewLinks(words)
    if (!urls.length) { if (/https?:|github\.com/i.test(words)) return toast(error); setAsks((a) => [...a, words]); return setText('') }
    if (error) return toast(error)
    const r = await start(urls, [...asks, ...(focus ? [focus] : [])])
    if (r) { sent(); setAsks((now) => now === asks ? [] : now); setTab('all'); setFlat(false) }
  }

  const rowOf = (i: Isle): Row => ({ key: i.key, title: i.title, repo: `${i.repo} #${i.number}`, by: i.mine ? 'yours' : `from ${i.author || 'someone'}`, text: stateOf(i, me).text, tone: stateOf(i, me).tone, faces: i.reviewers, at: i.at, open: () => i.url ? void openUrl(i.url) : enter(i.key, i.review?.id) })
  const pullRow = (p: PullQueueItem): Row => { const mine = p.reviewers.find((v) => v.name === me); return { key: p.url, title: p.title, repo: `${p.repo} #${p.number}`, by: p.author === me ? 'yours' : `from ${p.author}`, tone: '', at: Date.parse(p.updatedAt), faces: p.reviewers, open: () => void openUrl(p.url), text: p.kind === 'merged' ? 'You merged it' : mine ? { approved: 'You approved', changes: 'You asked for changes', commented: 'You commented', waiting: 'Asked again' }[mine.state] : 'You reviewed it' } }
  const past = (reviews ?? []).filter((r) => !r.quick || r.sent || r.comments.some((c) => c.published)).sort((a, b) => b.createdAt - a.createdAt)
  const pastRow = (r: CodeReview): Row => ({ key: r.id, title: r.pr.title.startsWith('http') ? `${r.pr.repo} #${r.pr.number}` : r.pr.title, repo: r.local ? `${r.pr.repo}, on this Mac` : `${r.pr.owner}/${r.pr.repo} #${r.pr.number}${r.related?.length ? ` and ${r.related.length} more` : ''}`, by: r.pr.author && r.pr.author !== me ? `from ${r.pr.author}` : 'yours', tone: r.status === 'failed' ? 'need' : '', faces: [], at: r.createdAt,
    text: r.status === 'running' ? 'Being read' : r.status === 'failed' ? 'Stopped' : `${r.comments.length} found, ${r.comments.filter((c) => c.published).length} sent`, open: () => enter(r.local ? `local:${r.id}` : r.pr.url.toLowerCase(), r.id) })
  const hit = (row: Row) => !find.trim() || `${row.title} ${row.repo} ${row.by} ${row.faces.map((v) => v.name).join(' ')}`.toLowerCase().includes(find.trim().toLowerCase())
  const rows = !listing ? [] : tab === 'history' ? past.map(pastRow).filter(hit) : tab === 'reviewed' || tab === 'merged' ? (queues[tab] ?? []).map(pullRow).filter(hit) : listed.map(rowOf)
  const counts: Partial<Record<Tab, number>> = { all: isles.length, needs: isles.filter((i) => inTab(i, 'needs')).length, mine: isles.filter((i) => inTab(i, 'mine')).length, reviewed: queues.reviewed?.length, merged: queues.merged?.length, history: past.length }
  const loading = tab === 'history' ? !reviews && !errors.list : tab === 'reviewed' || tab === 'merged' ? !queues[tab] && !errors[tab] : !reviews && !errors.list || (!queues.requested && !errors.requested) || (!queues.awaiting && !errors.awaiting)
  const signedOut = Object.values(errors).includes(GITHUB_SIGNED_OUT), trouble = !signedOut && (noCfg || errors.list || (tab === 'reviewed' || tab === 'merged' ? errors[tab] : errors.requested ?? errors.awaiting))
  const gauges = (['claude', 'codex'] as const).map((e) => ({ e, left: planLeft(engines, e) })).filter((g) => g.left !== null)
  const gauge = gauges.map((g) => `${g.e === 'claude' ? 'Claude' : 'Codex'} ${g.left}% left`).join(', ')
  const count = isle ? toLookAt(isle).length : 0, readable = leaves.filter((l) => l.kind !== 'quiet'), done = isle ? readable.filter((l) => seenIn(isle)(l.path) >= 1).length : 0
  const team = cfg?.reviewers ?? [], at = tour?.spot.file ?? here

  const room: Room | null = cfg && {
    isle, isles, me, leaves, diff: text_, commits, only: false, picks, pick, scores: record, threads: threads.value ?? [], since: since.value ?? null, lost, cfg, setCfg, putCfg,
    seen: isle ? seenIn(isle) : () => 0, see: (path, value) => { if (isle) see(mark(isle), path, value) },
    shown, showFix: (id) => setShown((s) => { const n = new Set(s); if (!n.delete(id)) n.add(id); return n }),
    readCommit: (x) => { stopTour(); setNid(null); setSha(x); setMode('read'); setPane('') },
    go: reading, open: (k) => { const to = isles.find((i) => i.key === k); if (to) enter(k, to.review?.id) }, pane: setPane, shut,
    start: (urls, words) => void start(urls, words), again: (onlyNew) => { if (review) void safe(api.call('crRerun', review.id, review.status === 'done' && !onlyNew ? [] : undefined, onlyNew)).then(show) }, walk, refresh: () => { refresh(); load(); bump((n) => n + 1) }
  }
  const oneFiles = useMemo(() => rateFiles(oneDiff), [oneDiff])
  const oneIsle = sha && isle && review ? { ...isle, review: { ...review, files: oneFiles, comments: [], asks: [], fresh: undefined } } : null
  const view: Room | null = room && oneIsle ? { ...room, isle: oneIsle, leaves: leavesOf(oneIsle, oneDiff), threads: [], only: true, shown: NOTHING, seen: () => 0, see: () => {}, lost: { ...lost, diff: { ...one, what: 'This commit could not be loaded.' }, rest: [] } } : room
  const nth = commits.value?.findIndex((c) => c.sha === sha) ?? -1, step = (by: number) => { const to = commits.value?.[nth + by]; if (to) setSha(to.sha) }
  const finder = <button type="button" className="ib" title="Find in the changes (/)" aria-label="Find in the changes" onClick={() => reader.current?.find()}><I n="search" s={16} /></button>
  const setup = <button type="button" className={`ib nodrag${pane === 'setup' ? ' on' : ''}`} aria-pressed={pane === 'setup'} title="Reviewers and checks" aria-label="Reviewers and checks" onClick={() => pane === 'setup' ? shut() : setPane('setup')}><I n="sliders" s={17} /></button>

  return <div className="isles">
    <header className="drag isle-top" style={{ paddingLeft: sidebarHidden ? 284 : undefined }}>
      {mode === 'home' || !isle ? <><h1>Code review</h1><span className="gap" />
        <span className="nodrag isle-search"><SearchField label="Find a pull request" value={find} onChange={setFind} /></span>
        {works && !['reviewed', 'merged', 'history'].includes(tab) && <span className="nodrag"><Tool icon={flat ? 'map' : 'rows'} label={flat ? 'Show islands' : 'Show as a list'} on={flat} onClick={() => { setFlat(!flat); localStorage.setItem('thunder:cr-rows', flat ? '0' : '1') }} /></span>}
        <button type="button" className={`ib nodrag${pane === 'know' ? ' on' : ''}`} aria-pressed={pane === 'know'} title="What it knows" aria-label="What it knows" onClick={() => pane === 'know' ? shut() : setPane('know')}><I n="book" s={17} /></button>{setup}
      </> : <><button type="button" className="ib nodrag" title="Back (Esc)" aria-label="Back" onClick={back}><I n="back" s={17} /></button><h1 title={isle.title}>{isle.title}</h1><small>{isle.repo.split('/').pop()}{isle.number ? ` #${isle.number}` : ''}</small><span className="gap" />
        {!!review?.walk?.length && review.status === 'done' && <button type="button" className="ib nodrag" title="Walk through it with Dia" aria-label="Walk through it with Dia" onClick={walk}><span className="isle-orb small" /></button>}{setup}
        {isle.url && <button type="button" className="ib nodrag" title="Open on GitHub" aria-label="Open on GitHub" onClick={() => openLink(isle.url)}><I n="link" s={16} /></button>}</>}
      {gauges.length > 0 && <button type="button" className="ib nodrag river-gauge" title={gauge} aria-label={`Plan left: ${gauge}`} onClick={() => set({ page: 'usage' })}>{gauges.map((g) => <span key={g.e}><i style={{ height: `${g.left}%` }} /></span>)}</button>}
    </header>
    <div ref={stage} className={`isle-stage${narrow ? ' narrow' : ''}${pane ? ' paned' : ''}`} data-mode={mode} style={{ '--nav': `${nav}px` } as React.CSSProperties}>
      <canvas ref={water} aria-hidden="true" /><canvas ref={ink} aria-hidden="true" />
      {mode !== 'read' && drawn.map((i) => { const state = stateOf(i, me); return <button key={i.key} data-isle={i.key} type="button" tabIndex={mode === 'home' && !listing ? 0 : -1} className={`isle-land isle-off ${state.tone}`} title={`${i.repo} #${i.number}, ${i.mine ? 'yours' : `from ${i.author}`}`} onClick={() => i.url ? void openUrl(i.url) : enter(i.key, i.review?.id)}><span><b>{i.title}</b>{i.mine && i.reviewers.length > 0 ? <Faces list={i.reviewers} me={me} /> : <small>{state.text}</small>}</span></button> })}
      {mode === 'over' && isle && <>{hillsOf(isle, leaves).filter((h) => h.name).map((h) => <button key={h.path} data-hill={h.path} type="button" className={`isle-file-tag isle-off${h.quiet ? ' quiet' : ''}`} title={h.path} onClick={() => reading({ file: h.path, line: null })}>{h.name}</button>)}
        {commentsOf(isle).filter((c) => openComment(c) || c.published).map((c) => <button key={c.id} data-light={c.id} type="button" className="isle-light isle-off" title={c.title} aria-label={c.title} onClick={() => reading({ file: c.file, line: c.line, id: c.id })} />)}</>}
      {mode === 'home' && <><nav className="isle-tabs" aria-label="Lists">{TABS.map(([k, label]) => <button key={k} type="button" aria-pressed={tab === k} onClick={() => setTab(k)}>{label}{counts[k] !== undefined && <small>{counts[k]}</small>}</button>)}</nav>
        {listing && <section className="isle-list scroll" tabIndex={0} aria-label="Pull requests"><div>{rows.map((r) => <button key={r.key} type="button" className="isle-row-pr" onClick={r.open}><span><b>{r.title}</b><small>{r.repo}, {r.by}</small></span><span className={r.tone}>{r.text}</span><span><Faces list={r.faces} me={me} /></span><small>{ago(r.at)}</small></button>)}
          {!rows.length && <p role="status">{loading ? 'Loading' : find.trim() ? 'Nothing matches.' : 'Nothing here.'}</p>}
          {tab === 'merged' && older.cursor && <div className="isle-more"><button type="button" className="btn sm" disabled={older.busy} onClick={() => void merges(older.cursor)}>{older.busy ? 'Looking' : 'Look for older ones'}</button></div>}</div></section>}
        {!listing && !drawn.length && <p className="isle-none" role="status">{loading ? 'Loading your pull requests' : find.trim() ? 'Nothing matches.' : tab === 'needs' ? 'Nobody is waiting for you.' : 'Paste a pull request link to start.'}</p>}
        {!listing && afloat.length > LAYERS && <button type="button" className="btn sm isle-extra" onClick={() => setFlat(true)}>{afloat.length - LAYERS} more</button>}
        {(signedOut || trouble) && <div className="isle-trouble" role="alert"><span>{signedOut ? 'Sign in to GitHub to see your pull requests.' : trouble}</span>{signedOut ? <button type="button" className="btn sm pr" onClick={() => set({ settingsOpen: true })}>Open settings</button> : <button type="button" className="btn sm" onClick={() => noCfg || errors.list ? (loadCfg(), load(), refresh()) : tab === 'merged' ? void merges(older.cursor) : tab === 'reviewed' ? void queue('reviewed') : refresh()}>Try again</button>}</div>}</>}

      {mode !== 'home' && noCfg && <div className="isle-trouble" role="alert"><span>{noCfg}</span><button type="button" className="btn sm" onClick={loadCfg}>Try again</button></div>}
      {room && <RoomContext.Provider value={room}>
        {mode === 'read' && isle && review && view && <RoomContext.Provider value={view}>
          {nav > 0 && <nav className="isle-nav scroll" aria-label="Files, in reading order">{view.leaves.map((l) => { const worst = commentsOf(view.isle!).filter((c) => c.file === l.path && openComment(c) && !c.aside).sort((a, b) => level(a) - level(b))[0]; return <button key={l.path} type="button" aria-current={at === l.path} title={l.path} onClick={() => reading({ file: l.path, line: null })}><i style={{ '--k': `${view.seen(l.path) * 360}deg` } as React.CSSProperties} /><span>{l.name}</span>{worst && <Dot tone={level(worst)} />}</button> })}</nav>}
          <section className="isle-read" aria-label="Changes"><Reading key={`${isle.key}${sha ?? ''}`} ref={reader} diff={sha ? oneDiff : text_} point={tour?.spot ?? null} nid={nid} pick={setNid} here={setHere} narrow={narrow} />
            {sha ? <footer><button type="button" className="btn" title="Back to the island" onClick={back}><I n="map" s={15} />Island</button><small role="status">{one.busy ? 'Loading the commit' : `Commit ${nth + 1} of ${commits.value?.length ?? 1}: ${commits.value?.[nth]?.title ?? ''}`}</small>
              <button type="button" className="btn" disabled={nth < 1} onClick={() => step(-1)}>Previous</button><button type="button" className="btn" disabled={nth < 0 || nth >= (commits.value?.length ?? 0) - 1} onClick={() => step(1)}>Next</button><button type="button" className="btn pr" onClick={() => setSha(null)}>Show the whole change</button>{finder}</footer>
            : <footer><button type="button" className="btn" title="Back to the island" onClick={back}><I n="map" s={15} />Island</button><small>{readable.length && done === readable.length ? 'All read' : `${done} of ${readable.length} read`}</small>
              {count > 0 && <button type="button" className="btn" title="Next (J)" onClick={() => next(1)}>Next</button>}
              {!isle.mine && !review.local && !review.sent && <button type="button" className="btn pr" onClick={() => setPane('send')}>{count ? `Send review (${count})` : 'Approve'}</button>}{finder}<button type="button" className="ib" title="Keys (?)" aria-label="Keys" onClick={() => setPane('keys')}><I n="keyboard" s={16} /></button></footer>}</section></RoomContext.Provider>}
        <aside ref={panel} className={`isle-pane scroll${pane ? ' on' : ''}`} aria-label="Details" inert={!pane}>{pane === 'setup' ? <SetupPane /> : pane === 'know' ? <KnowPane /> : pane === 'keys' ? <KeysPane /> : pane === 'sets' ? <SetsPane /> : pane === 'send' && review ? <SendPane key={review.id} sent={() => { setPane('main'); setMode('over') }} /> : pane === 'main' && isle ? <MainPane read={() => reading()} /> : null}</aside>
      </RoomContext.Provider>}

      {mode !== 'read' && <form className="isle-say" onSubmit={(e) => { e.preventDefault(); void say() }}>
        {(mode === 'home' && asks.length > 0 || off && (nudge || starting)) && <div className="isle-next">{mode === 'home' && asks.map((a, i) => <span key={i}><small>Next review</small>{a}<button type="button" className="ib sm" title="Remove" aria-label={`Remove: ${a}`} onClick={() => setAsks(asks.filter((_, n) => n !== i))}><I n="x" s={14} /></button></span>)}{off && (nudge || starting) && <p id="isle-why" className="isle-why" role="status">{off}</p>}</div>}
        <input ref={box} aria-label={mode === 'home' ? 'Pull request links or instructions' : 'Tell the reviewers something'} placeholder={mode === 'home' ? 'Paste pull request links, or say what to look for' : 'Tell the reviewers something'} spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} />
        {mode === 'home' && room && <RoomContext.Provider value={room}><SetsButton bar /></RoomContext.Provider>}
        {mode === 'home' && cfg && <Dropdown compact up align="right" label="How deep to read" value={cfg.depth} onChange={(depth: Depth) => setCfg({ depth })} options={(Object.keys(DEPTHS) as Depth[]).map((value) => ({ value, label: DEPTHS[value] }))} />}
        {mode === 'home' && <button type="button" className="isle-team" title={`${team.length} ${team.length === 1 ? 'reviewer' : 'reviewers'}`} aria-label="Choose reviewers" onClick={() => setPane('setup')}>{team.map((r) => <Dot key={r.model} local={!!localModelName(r.model)} />)}</button>}
        <button className={`ib send${off ? ' off' : ''}`} title={off || sends} aria-label={sends} aria-disabled={!!off} aria-describedby={off && (nudge || starting) ? 'isle-why' : undefined}><I n="send" s={16} /></button></form>}
      {tour && <><div ref={orb} className="isle-orb" /><div className="isle-caption" role="status"><span>{tour.say}</span><button type="button" className="ib" title="Stop" aria-label="Stop the walk" onClick={stopTour}><I n="stop" s={14} /></button></div></>}
    </div>
  </div>
}
