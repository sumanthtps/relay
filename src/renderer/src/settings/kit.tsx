import type { ReactNode } from 'react'
import type { Option } from '../Dropdown'
import type { ChatModelInfo } from '../../../shared/localModels'
import type { Effort } from '../../../shared/types'

export const EFFORT_OPTIONS: Option<Effort>[] = [
  { value: 'low', label: 'Low', hint: 'Fastest, lightest on your limits' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
  { value: 'xhigh', label: 'Extra high' },
  { value: 'max', label: 'Max', hint: 'Slowest, heaviest on your limits' }
]

export function modelOptions(catalog: ChatModelInfo[]): Option<string>[] {
  return catalog.map((m) => ({ value: m.id, label: m.label, group: m.engine === 'ollama' ? 'Ollama' : m.engine === 'claude' ? 'Claude Code' : 'Codex', right: <span style={{ fontSize: 11.5, color: 'var(--tx3)' }}>{m.engine === 'ollama' ? 'Local' : m.tier}</span>, icon: <span className="dot" style={{ background: m.engine === 'ollama' ? 'var(--ok)' : m.engine === 'claude' ? 'var(--cl)' : 'var(--cx)' }} /> }))
}

export const CODE_THEMES: Record<string, { label: string; mode: 'light' | 'dark'; vars: Record<string, string> }> = {
  'relay-paper': { label: 'Thunder Paper', mode: 'light', vars: { bg: '#F6F5F2', fg: '#24292e', kw: '#b3261e', str: '#0b6b3a', fn: '#5b3fc4', cm: '#696660', num: '#1f5fbf', bi: '#a5520b' } },
  'relay-daylight': { label: 'Thunder Daylight', mode: 'light', vars: { bg: '#FFFFFF', fg: '#1d1c1a', kw: '#3f51d8', str: '#137257', fn: '#9b3fb5', cm: '#696863', num: '#b0532a', bi: '#8f5a00' } },
  'relay-night': { label: 'Thunder Night', mode: 'dark', vars: { bg: '#081216', fg: '#EDF4F5', kw: '#F49B9B', str: '#86D9A6', fn: '#A5B4FC', cm: '#8C9FA4', num: '#F0C27A', bi: '#E3A17A' } },
  'relay-ink': { label: 'Thunder Ink', mode: 'dark', vars: { bg: '#0f1117', fg: '#d8dee9', kw: '#c792ea', str: '#c3e88d', fn: '#82aaff', cm: '#929ac5', num: '#f78c6c', bi: '#ffcb6b' } }
}

export const FONTS: Record<string, string> = {
  system: '-apple-system, BlinkMacSystemFont, system-ui, sans-serif',
  inter: 'Inter, -apple-system, system-ui, sans-serif',
  serif: 'ui-serif, Georgia, "Iowan Old Style", serif',
  mono: 'ui-monospace, "JetBrains Mono", SFMono-Regular, Menlo, monospace'
}

export function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="srow" role="group" aria-label={label}>
      <div style={{ flexGrow: 1, minWidth: 0 }}>
        <div className="srow-t">{label}</div>
        {hint && <div className="srow-d">{hint}</div>}
      </div>
      <div style={{ flexShrink: 0, display: 'flex', alignItems: 'center', gap: 6 }}>{children}</div>
    </div>
  )
}

export function H({ children }: { children: ReactNode }) {
  return <h3 className="sh">{children}</h3>
}

export function Note({ children }: { children: ReactNode }) {
  return <div className="snote">{children}</div>
}

export function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label className="sw" aria-label={label}>
      <input type="checkbox" aria-label={label} checked={on} onChange={(e) => onChange(e.target.checked)} />
      <span className="tr"><span className="kn" /></span>
    </label>
  )
}

export function Seg<T extends string>({ value, options, onChange }: { value: T; options: { v: T; l: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="seg">
      {options.map((o) => (
        <button key={o.v} type="button" aria-pressed={value === o.v} className={value === o.v ? 'on' : ''} onClick={() => onChange(o.v)}>{o.l}</button>
      ))}
    </div>
  )
}
