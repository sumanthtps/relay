export interface WeekThread { id: string; sessionId: string; projectId: string | null; title: string; from: string; at: number; why?: string; merged?: boolean }
export interface WeekUse { id: string; planId: string | null; sessionId: string; projectId: string | null; title: string; from: string; share: number; gone?: boolean }
export interface WeekPlan { engine: 'claude' | 'codex'; peak: number | null; exact: boolean; top: WeekUse[]; more: number }
export interface Week { start: number; end: number; done: WeekThread[]; failed: WeekThread[]; chats: number; plans: WeekPlan[]; earlier: boolean }

// Monday at midnight, by this Mac's clock.
export function weekStart(at: number, weeks = 0): number {
  const d = new Date(at)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - (d.getDay() + 6) % 7 + weeks * 7).getTime()
}
export function weekDates(start: number): string {
  const a = new Date(start), b = new Date(weekStart(start, 1) - 1)
  return new Intl.DateTimeFormat([], { day: 'numeric', month: 'long' }).formatRange(a, b)
}
export const shareText = (share: number): string => share > 0 && share < 0.01 ? '<1%' : `${Math.round(share * 100)}%`
