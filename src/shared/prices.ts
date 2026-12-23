import { localModelName } from './localModels'
import type { Usage } from './types'

// Published standard API prices in US dollars per million tokens, read on 23 December 2026:
//   https://platform.claude.com/docs/en/about-claude/pricing
//   https://developers.openai.com/api/docs/pricing.md
// [new input, cached input, cache write, longer cache write, output]
// Long single requests cost more on some models (over 100,000 tokens on Haiku, 272,000 on GPT). Thunder
// records whole turns, not single requests, so it always uses the ordinary price.
type Price = [number, number, number, number, number]
export const PRICES_READ = '2026-12-23'
const ASTRA: Price = [8, 0.4, 10, 20, 40]
const SOL: Price = [2, 0.1, 2.5, 5, 10]
const PRICES: Record<string, Price> = {
  haiku: [0.1, 0.01, 0.125, 0.2, 0.5],
  sonnet: [2, 0.1, 2.5, 4, 10],
  opus: [4, 0.2, 5, 8, 20],
  'gpt-6.3-astra': ASTRA,
  'gpt-6.2-astra': ASTRA,
  'gpt-6-astra': [10, 1, 12.5, 25, 50],
  'gpt-6.2-sol': SOL,
  'gpt-6.1-sol': SOL,
  'gpt-6-sol': [2, 0.2, 2.5, 5, 10],
  'gpt-6.1-terra': [1, 0.05, 1.25, 2.5, 5],
  'gpt-6-luna': [0.1, 0.01, 0.125, 0.25, 0.5]
}

export interface TokenCount { input: number; cacheRead: number; cacheWrite: number; cacheWriteLong: number; output: number }

// null: this model has no published price, so no amount is guessed. cacheWrite includes cacheWriteLong.
export function usdFor(engine: string, model: string, t: TokenCount): number | null {
  if (engine === 'ollama') return 0
  const p = Object.hasOwn(PRICES, model) ? PRICES[model] : null
  if (!p) return null
  const long = Math.min(t.cacheWriteLong, t.cacheWrite)
  return (t.input * p[0] + t.cacheRead * p[1] + (t.cacheWrite - long) * p[2] + long * p[3] + t.output * p[4]) / 1e6
}

export interface Spend { tokens: TokenCount; usd: number; unpriced: string[] }
export const noSpend = (): Spend => ({ tokens: { input: 0, cacheRead: 0, cacheWrite: 0, cacheWriteLong: 0, output: 0 }, usd: 0, unpriced: [] })

export function addSpend(to: Spend, engine: string, model: string, t: TokenCount): Spend {
  for (const k of Object.keys(to.tokens) as (keyof TokenCount)[]) to.tokens[k] += t[k]
  const usd = usdFor(engine, model, t)
  if (usd === null) { if (!to.unpriced.includes(model)) to.unpriced.push(model) } else to.usd += usd
  return to
}

export const countOf = (u: Usage): TokenCount => ({ input: u.inputTokens ?? 0, cacheRead: u.cacheReadTokens ?? 0, cacheWrite: u.cacheWriteTokens ?? 0, cacheWriteLong: u.cacheWriteLongTokens ?? 0, output: u.outputTokens ?? 0 })
// What one answer or step would cost. Models on this Mac cost nothing.
export const spendOf = (model: string, u: Usage): Spend => addSpend(noSpend(), localModelName(model) ? 'ollama' : 'cloud', model, countOf(u))

export function joinSpend(to: Spend, from: Spend): Spend {
  for (const k of Object.keys(to.tokens) as (keyof TokenCount)[]) to.tokens[k] += from.tokens[k]
  to.usd += from.usd
  for (const m of from.unpriced) if (!to.unpriced.includes(m)) to.unpriced.push(m)
  return to
}

export const allTokens = (t: TokenCount) => t.input + t.cacheRead + t.cacheWrite + t.output
export const count = (n: number) => n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n)

// "$1.24", "<$0.01", "$1.24+" when part has no price, "No price" when none of it does.
export function dollars(s: Pick<Spend, 'usd' | 'unpriced'>): string {
  if (s.unpriced.length && !s.usd) return 'No price'
  const text = s.usd > 0 && s.usd < 0.01 ? '<$0.01' : `$${s.usd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  return s.unpriced.length ? `${text}+` : text
}

export function spendTip(s: Spend): string {
  const { input, cacheRead, cacheWrite, output } = s.tokens
  const parts = [`${count(input)} new`, cacheRead && `${count(cacheRead)} cached`, cacheWrite && `${count(cacheWrite)} saved to cache`, `${count(output)} written`].filter(Boolean)
  return `${count(allTokens(s.tokens))} tokens: ${parts.join(', ')}. What they would cost on the API, not a bill.${s.unpriced.length ? ` No published price for ${s.unpriced.join(', ')}.` : ''}`
}

export interface SpendRow extends Spend { id: string; planId: string | null; sessionId: string; title: string; running: boolean; engines: string[] }
export interface SpendReport { since: number; rows: SpendRow[]; total: Spend }
