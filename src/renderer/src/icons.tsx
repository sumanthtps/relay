import {
  Library, Globe, Plus, Search, Folder, FileText, Puzzle, MoreHorizontal, Clock, LayoutGrid, Settings, Sun, Moon, ChevronDown, ChevronRight, ChevronLeft,
  ArrowUp, Square, PanelRight, ListTree, LayoutPanelLeft, X, Check, Play, Image, File, Copy, Pin, RefreshCw, ShieldCheck, Zap, Link, SquareTerminal,
  Target, Pause, Hash, PanelLeft, Monitor, Bell, Code2, Laptop, StickyNote, Pencil, Trash2, Archive, Quote, Boxes, CalendarClock, GitPullRequest, Hand, FilePen, Map, Rocket, User, Brain, Keyboard, Palette, Cpu, ScrollText, Maximize2, Minimize2, Settings2, Upload, FolderPlus, ArrowUpDown, Smile, Reply, ArrowDown, ArrowUpToLine, Rows3, Waves, Flag, CornerDownRight, TriangleAlert, GitMerge, Undo2, History, Gauge, GitFork, Focus, MessageCircle, FlaskConical, Wrench, Eye, List, BookOpen, ListChecks, CircleHelp, type LucideIcon,
  Split, Columns2, EyeOff, CircleDot, ExternalLink, Mic, SquareDashedMousePointer, LockOpen, Smartphone, Volume2, VolumeX,
} from 'lucide-react'
import { siAirtable, siAsana, siClickup, siCloudflare, siDropbox, siHubspot, siIntercom, siMiro, siNetlify, siPosthog, siSentry, siStripe, siSupabase, siTodoist, siZoom, siAtlassian, siFigma, siVercel, siClaude, siGithub, siGmail, siGooglechrome, siGooglecalendar, siGoogledocs, siGooglesheets, siGoogleslides, siGoogledrive, siLinear, siNotion } from 'simple-icons'
import type { EngineId } from '../../shared/types'

const MAP: Record<string, LucideIcon> = {
  sound: Volume2, mute: VolumeX,
  split: Split, goal: Target, pause: Pause, eyeoff: EyeOff, columns: Columns2, record: CircleDot, external: ExternalLink, mic: Mic, point: SquareDashedMousePointer, unlock: LockOpen, phone: Smartphone, flask: FlaskConical, wrench: Wrench, eye: Eye, rows: List, book: BookOpen, checks: ListChecks, ask: CircleHelp,
  river: Waves, race: Flag, to: CornerDownRight, warn: TriangleAlert, merge: GitMerge, undo: Undo2, history: History, gauge: Gauge, fork: GitFork, focus: Focus, chat: MessageCircle,
  library: Library, browser: Globe, plus: Plus, search: Search, folder: Folder, doc: FileText, plug: Puzzle, dots: MoreHorizontal, clock: Clock, grid: LayoutGrid, gear: Settings,
  sun: Sun, moon: Moon, chev: ChevronDown, chevr: ChevronRight, back: ChevronLeft, send: ArrowUp, stop: Square, pane: PanelRight, threads: ListTree,
  ctx: LayoutPanelLeft, close: X, check: Check, x: X, play: Play, image: Image, file: File, copy: Copy, pin: Pin, refresh: RefreshCw, shield: ShieldCheck,
  bolt: Zap, link: Link, terminal: SquareTerminal, edit: Pencil, trash: Trash2, archive: Archive, quote: Quote, artifacts: Boxes, scheduled: CalendarClock,
  pr: GitPullRequest, sidebar: PanelLeft, monitor: Monitor, bell: Bell, code: Code2, laptop: Laptop, note: StickyNote, hand: Hand, accept: FilePen, map: Map, rocket: Rocket, user: User, brain: Brain, keyboard: Keyboard, palette: Palette, cpu: Cpu, logs: ScrollText, expand: Maximize2, shrink: Minimize2, sliders: Settings2, upload: Upload, folderplus: FolderPlus, sort: ArrowUpDown, smile: Smile, reply: Reply, down: ArrowDown, up: ArrowUpToLine, lines: Rows3
}

const logo = new URL('./thunder.svg', import.meta.url).href
const codexLogo = new URL('./codex-provider.png', import.meta.url).href

export function ProviderLogo({ engine, size = 18 }: { engine: EngineId; size?: number }) {
  const style = { display: 'block', flexShrink: 0 }
  return engine === 'codex'
    ? <img src={codexLogo} width={size} height={size} style={style} alt="" draggable={false} />
    : <svg width={size} height={size} viewBox="0 0 24 24" style={style} aria-hidden="true"><path d={siClaude.path} fill={`#${siClaude.hex}`} /></svg>
}

export function I({ n, s = 15, w = 2, style, color }: { n: string; s?: number; w?: number; style?: React.CSSProperties; color?: string }) {
  if (n === 'logo') return <img className="thunder-logo" src={logo} alt="" width={s} height={s} draggable={false} style={{ flexShrink: 0, ...style }} />
  const C = MAP[n] ?? Puzzle
  const size = Math.max(14, s)
  return <C size={size} strokeWidth={size >= 18 ? Math.min(w, 1.9) : w} color={color} style={style} aria-hidden="true" />
}

const BRANDS: Record<string, { path: string; hex: string; title: string }> = {
  atlassian: siAtlassian, figma: siFigma, vercel: siVercel, github: siGithub, linear: siLinear, notion: siNotion, gmail: siGmail, 'google-drive': siGoogledrive, 'google-calendar': siGooglecalendar, 'google-docs': siGoogledocs, 'google-sheets': siGooglesheets, 'google-slides': siGoogleslides, 'claude-docs': siClaude, chrome: siGooglechrome,
  airtable: siAirtable, asana: siAsana, clickup: siClickup, cloudflare: siCloudflare, dropbox: siDropbox, hubspot: siHubspot, intercom: siIntercom, miro: siMiro, netlify: siNetlify, posthog: siPosthog, sentry: siSentry, stripe: siStripe, supabase: siSupabase, todoist: siTodoist, zoom: siZoom
}

export function brandFor(name: string): { path: string; hex: string; title: string } | null {
  const k = name.toLowerCase().replace(/^claude\.ai\s+/, '').replace(/\s+/g, '-')
  if (BRANDS[k]) return BRANDS[k]
  for (const [key, v] of Object.entries(BRANDS)) if (k.includes(key.replace('google-', ''))) return v
  return null
}

export function ConnectorIcon({ name, size = 28 }: { name: string; size?: number }) {
  const b = brandFor(name)
  if (name.toLowerCase().includes('slack'))
    return (
      <span title="Slack" style={{ width: size, height: size, borderRadius: 6, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, background: '#4A154B' }}>
        <Hash size={size * 0.6} strokeWidth={2.6} color="#ECB22E" aria-hidden="true" />
      </span>
    )
  const box: React.CSSProperties = { width: size, height: size, borderRadius: 6, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, background: 'var(--hv2)' }
  if (b) {
    const dark = ['000000', '181717', '5E6AD2', '050038', '362D59'].includes(b.hex)
    return (
      <span style={{ ...box, background: dark ? 'var(--tx)' : '#ffffff' }} title={b.title}>
        <svg width={size * 0.62} height={size * 0.62} viewBox="0 0 24 24" aria-hidden="true"><path d={b.path} fill={dark ? 'var(--bg)' : `#${b.hex}`} /></svg>
      </span>
    )
  }
  return (
    <span style={box}>
      <Puzzle size={size * 0.58} strokeWidth={2} aria-hidden="true" style={{ color: 'var(--tx2)' }} />
    </span>
  )
}
