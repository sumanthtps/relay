import { useEffect, useRef } from 'react'
import { splitQuotes } from '../../shared/quotes'
import { lightUp, phraseRange } from './phrase'
import { useStore } from './store'
import type { Session } from '../../shared/types'

type State = 'work' | 'need' | 'ready'
interface Knot { y: number; s: string; lane: number | null; wave: string }
const HUE: Record<State, [string, string]> = { work: ['#7fb0ff', '#6a6df0'], need: ['#ff9a6e', '#ef6a45'], ready: ['#5fd3a8', '#1f9a78'] }
const TINT = {
  dark: { line: '#ffffff33', done: '#9fb1b6', q: '#ffffff55', work: '#8fb8ff', need: '#ffab85', ready: '#5fd3a8' },
  light: { line: '#0f1c203a', done: '#5b6f75', q: '#0f1c2055', work: '#3f77d6', need: '#d9562c', ready: '#1f9a78' }
}
const KNOTS = '.user-bubble-wrap,.answer-header,.steps-toggle,.timeline>[role=listitem],.plan-steps h3,.ps,.acts,.folded li'

// One line of light beside the chat. It splits for steps, warms for a question, and its bead follows the line being written.
export function Strand({ session, state, busy }: { session: Session; state: State; busy: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const sideId = useStore((s) => s.pane && !s.browsing && !s.filing && !s.terming ? s.sideChat[session.id] ?? null : null)
  const quoted = useStore((s) => {
    if (!sideId) return ''
    const first = s.quote[sideId]?.[0] ?? s.messages[sideId]?.findLast((m) => m.role === 'user' && typeof m.meta?.quote === 'string')?.meta?.quote
    return typeof first === 'string' ? splitQuotes(first)[0]?.text ?? '' : ''
  })
  const sideBusy = useStore((s) => !!sideId && s.sessions.find((x) => x.id === sideId)?.status !== 'idle')
  const live = useRef({ state, busy, quoted, sideBusy })
  live.current = { state, busy, quoted, sideBusy }
  const kick = useRef<(ms?: number) => void>(() => {})
  useEffect(() => kick.current(900), [state, busy, quoted, sideBusy])

  useEffect(() => {
    const cv = canvas.current!
    const g = cv.getContext('2d')!
    const chat = cv.parentElement!
    const app = cv.closest('.app')!
    const scroll = chat.querySelector('.transcript')!
    const column = chat.querySelector('.strand')!
    const calm = matchMedia('(prefers-reduced-motion: reduce)')
    let W = 0, H = 0, zoom = 1, raf = 0, last = 0, until = 0
    let phrase: Range | null = null
    let looked = ''
    const bead = { y: 0, r: 0 }
    const still = () => calm.matches || app.classList.contains('reduce-motion')
    const box = (r: DOMRect) => ({ x: r.left / zoom, y: r.top / zoom, w: r.width / zoom, h: r.height / zoom })
    const at = (e: Element) => box(e.getBoundingClientRect())

    const drop = (x: number, y: number, r: number, [a, b]: [string, string]) => {
      const glow = g.createRadialGradient(x, y, 0, x, y, r * 3.2)
      glow.addColorStop(0, a + '66')
      glow.addColorStop(1, a + '00')
      g.fillStyle = glow
      g.beginPath(); g.arc(x, y, r * 3.2, 0, 7); g.fill()
      const core = g.createRadialGradient(x - r * 0.3, y - r * 0.35, 0, x, y, r)
      core.addColorStop(0, '#fff')
      core.addColorStop(0.5, a)
      core.addColorStop(1, b)
      g.fillStyle = core
      g.beginPath(); g.arc(x, y, r, 0, 7); g.fill()
    }

    const goal = (): number | null => {
      const reply = [...column.querySelectorAll('.assistant-reply.working')].at(-1)
      if (!reply) {
        const waiting = column.querySelector('.typing')
        return waiting ? at(waiting).y + at(waiting).h / 2 : null
      }
      const line = reply.querySelector('.activity')
      if (line && at(line).h > 2) return at(line).y + at(line).h / 2
      const md = reply.querySelector('.md')
      if (!md) return null
      const walk = document.createTreeWalker(md, NodeFilter.SHOW_TEXT)
      let end: Text | null = null
      while (walk.nextNode()) if ((walk.currentNode as Text).data.trim()) end = walk.currentNode as Text
      if (!end) return null
      const range = document.createRange()
      range.selectNodeContents(end)
      const r = [...range.getClientRects()].at(-1)
      return r ? box(r).y + box(r).h / 2 : null
    }

    const knots = (): Knot[] => {
      const turns = [...column.querySelectorAll('.acts')]
      return [...column.querySelectorAll<HTMLElement>(KNOTS)].flatMap((e): Knot[] => {
        if (e.matches('.acts') && e !== turns.at(-1)) return []
        const r = at(e)
        if (!r.h) return []
        const y = r.y + Math.min(r.h / 2, e.matches('.user-bubble-wrap') ? 19 : 21)
        const list = e.parentElement?.matches('.timeline') ? at(e.parentElement) : null
        if (list && (y < list.y || y > list.y + list.h)) return []
        return [{ y, s: e.matches('.user-bubble-wrap') ? 'q' : e.dataset.s ?? 'done', lane: e.dataset.lane ? Number(e.dataset.lane) : null, wave: e.dataset.wave ?? '' }]
      }).filter((n, i, all) => !i || n.y >= all[i - 1]!.y - 1)
    }

    const frame = (now: number) => {
      raf = 0
      const { state, busy, quoted, sideBusy } = live.current
      const step = Math.min(40, now - last || 16)
      last = now
      zoom = Number(document.body.style.zoom) || 1
      const D = Math.min(devicePixelRatio || 1, 2)
      if (W !== innerWidth || H !== innerHeight || cv.width !== Math.round(W * D)) {
        W = innerWidth; H = innerHeight
        cv.width = Math.round(W * D)
        cv.height = Math.round(H * D)
      }
      g.setTransform(D * zoom, 0, 0, D * zoom, 0, 0)
      g.clearRect(0, 0, W / zoom, H / zoom)
      const tint = app.classList.contains('lt') ? TINT.light : TINT.dark
      const S = at(scroll)
      const X = at(column).x + (S.w < 520 ? 14 : 20)
      const stroke = (p: Path2D, colour: string) => { g.lineWidth = 2; g.strokeStyle = colour; g.stroke(p) }
      const pulse = (p: Path2D, length: number, s: State) => {
        if (still()) return
        const gap = Math.max(length, 90)
        g.setLineDash([Math.min(46, length * 0.6), gap])
        g.lineDashOffset = 46 - (now * 0.16) % (gap + 46)
        stroke(p, tint[s])
        g.setLineDash([])
      }
      const moves = (s: string): s is State => s === 'work' || s === 'need'
      const line = (y1: number, y2: number) => { const p = new Path2D(); p.moveTo(X, y1); p.lineTo(X, y2); return p }

      g.save()
      g.beginPath(); g.rect(S.x, S.y, S.w, S.h); g.clip()
      g.lineCap = 'round'
      const N = knots()
      const end = N.length ? Math.max(N.at(-1)!.y, busy ? goal() ?? 0 : 0) : 0
      let prev: number | null = null
      for (let i = 0; i < N.length; i++) {
        const n = N[i]!
        if (n.lane === null) {
          if (prev !== null) {
            const p = line(prev, n.y)
            stroke(p, tint.line)
            if (moves(n.s)) pulse(p, n.y - prev, n.s)
          }
          prev = n.y
          continue
        }
        let j = i
        while (N[j + 1]?.lane != null && N[j + 1]!.wave === n.wave) j++
        const group = N.slice(i, j + 1)
        const y1 = prev ?? n.y - 30
        const after = N[j + 1]
        const ye = after ? after.lane === null ? after.y : after.y - 20 : group.at(-1)!.y + 30
        for (const m of group) {
          const x = X + m.lane! * 11
          const p = new Path2D()
          p.moveTo(X, y1)
          p.bezierCurveTo(X, y1 + 16, x, y1 + 8, x, y1 + 26)
          p.lineTo(x, m.y)
          stroke(p, tint.line)
          if (moves(m.s)) pulse(p, m.y - y1, m.s)
          if (m.s === 'skip') continue
          const out = new Path2D()
          out.moveTo(x, m.y)
          out.lineTo(x, Math.max(m.y, ye - 24))
          out.bezierCurveTo(x, ye - 6, X, ye - 16, X, ye)
          g.globalAlpha = m.s === 'done' ? 1 : 0.45
          stroke(out, tint.line)
          g.globalAlpha = 1
        }
        prev = ye
        i = j
      }
      if (prev !== null && end > prev + 2) {
        const p = line(prev, end)
        stroke(p, tint.line)
        if (busy) pulse(p, end - prev, state === 'need' ? 'need' : 'work')
      }
      for (const n of N) {
        const x = X + (n.lane ?? 0) * 11
        g.beginPath()
        if (n.s === 'wait' || n.s === 'skip') {
          g.arc(x, n.y, 4, 0, 7)
          g.fillStyle = getComputedStyle(app).backgroundColor
          g.fill()
          g.lineWidth = 2
          g.strokeStyle = tint.line
          g.stroke()
        } else {
          g.fillStyle = tint[n.s as keyof typeof tint] ?? tint.done
          g.arc(x, n.y, n.s === 'q' ? 4.5 : 3.6, 0, 7)
          g.fill()
        }
      }
      const ease = still() ? 1 : 1 - Math.pow(0.86, step / 16)
      const wantY = Math.max(S.y - 20, Math.min(S.y + S.h + 20, Math.max(end, prev ?? 0)))
      const wantR = N.length ? busy || state === 'need' ? 6.5 : 4.5 : 0
      if (!bead.r) bead.y = wantY
      bead.y += (wantY - bead.y) * ease
      bead.r += (wantR - bead.r) * ease
      if (bead.r > 0.5) drop(X, bead.y, bead.r * (busy && !still() ? 1 + Math.sin(now / 170) * 0.09 : 1), HUE[state])
      g.restore()

      // From the words you asked about to the side chat.
      if (quoted !== looked || quoted && !phrase?.startContainer.isConnected) {
        looked = quoted
        phrase = null
        if (quoted) for (const e of [...column.querySelectorAll('.assistant-reply .md')].reverse()) if (phrase = phraseRange(e, quoted)) break
        lightUp('side-words', session.id, phrase ? [phrase] : [])
      }
      const target = quoted && document.querySelector('.pane.calm .quotes li')
      let joined = false
      if (phrase && target && innerWidth > 1180) {
        const rects = [...phrase.getClientRects()]
        const from = rects.length ? box(rects.at(-1)!) : null
        const to = at(target)
        const y = from ? from.y + from.h + 2 : 0
        if (from && y > S.y && y < S.y + S.h) {
          joined = true
          const c = at(column)
          const x1 = to.x - 1
          const y1 = to.y + Math.min(18, to.h / 2)
          const bend = Math.min(c.x + c.w - 10, x1 - 40)
          const p = new Path2D()
          p.moveTo(from.x, y)
          p.lineTo(bend, y)
          p.bezierCurveTo(bend + 26, y, x1 - 26, y1, x1, y1)
          stroke(p, tint.work + 'aa')
          if (sideBusy) pulse(p, x1 - from.x + Math.abs(y1 - y), 'work')
          g.fillStyle = tint.work
          g.beginPath(); g.arc(x1, y1, 3.6, 0, 7); g.fill()
        }
      }
      const settling = Math.abs(wantY - bead.y) + Math.abs(wantR - bead.r) > 0.4
      if (!still() && (busy || joined && sideBusy) || settling || now < until) run()
    }
    const run = (ms = 0) => { until = Math.max(until, performance.now() + ms); raf ||= requestAnimationFrame(frame) }
    kick.current = run
    const redraw = () => run()
    const settle = () => run(450)
    const seen = new MutationObserver(settle)
    seen.observe(column, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['data-s', 'aria-expanded', 'open'] })
    const sized = new ResizeObserver(settle)
    for (const e of [column, scroll, app]) sized.observe(e)
    const theme = new MutationObserver(settle)
    theme.observe(app, { attributes: true, attributeFilter: ['class'] })
    // Catches the transcript, the steps and the side panel.
    document.addEventListener('scroll', redraw, true)
    run(600)
    return () => {
      cancelAnimationFrame(raf)
      raf = -1
      kick.current = () => {}
      seen.disconnect(); sized.disconnect(); theme.disconnect()
      document.removeEventListener('scroll', redraw, true)
      lightUp('side-words', session.id, [])
    }
  }, [session.id])
  return <canvas ref={canvas} className="strand-light" aria-hidden="true" />
}
