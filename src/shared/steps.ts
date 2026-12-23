import type { Plan, PlanRow } from './types'

// One line of the list a model keeps of its own work. `ref` is the name the provider gave it.
export interface WorkStep { text: string; now?: string; state: 'todo' | 'now' | 'done'; ref?: string }
export interface ShownStep { text: string; status: PlanRow['status']; sub?: boolean }

export const STEPS_ASK = `If this takes three or more steps, first write them in your own step list (TaskCreate or update_plan), in plain words of at most ten each. Mark a step in progress when you begin it and completed as soon as it is finished. Skip the list for smaller work, and do not mention it in your answer.`

const MAX = 20
const short = (x: unknown) => String(x ?? '').replace(/\s+/g, ' ').trim().slice(0, 160)
const stateOf = (x: unknown): WorkStep['state'] => x === 'completed' ? 'done' : x === 'in_progress' || x === 'inProgress' ? 'now' : 'todo'
const step = (text: unknown, state: unknown, now?: unknown): WorkStep => ({ text: short(text), state: stateOf(state), ...(short(now) ? { now: short(now) } : {}) })

// Follows a turn and returns the new list whenever the model changes it, otherwise null.
export function stepReader(before: WorkStep[] = []): (kind: string, payload: Record<string, unknown>) => WorkStep[] | null {
  let list = before.map((s) => ({ ...s }))
  let fresh = list.length > 0 && list.every((s) => s.state === 'done')
  const asked = new Map<string, WorkStep>()
  const whole = (items: WorkStep[]) => { list = items.filter((s) => s.text).slice(0, MAX); return list.map((s) => ({ ...s })) }
  return (kind, payload) => {
    if (kind === 'steps') return whole((payload.plan as { step: string; status: string }[] ?? []).map((s) => step(s.step, s.status)))
    if (kind === 'tool_result') {
      const made = asked.get(String(payload.id))
      if (!made) return null
      asked.delete(String(payload.id))
      if (payload.isError) return whole(list.filter((s) => s !== made))
      made.ref = /#(\d+)/.exec(String(payload.content))?.[1]
      return null
    }
    // A helper's own list is not this thread's list.
    if (kind !== 'tool_call' || payload.nested) return null
    const input = (payload.input ?? {}) as Record<string, any>
    if (payload.tool === 'TodoWrite') return Array.isArray(input.todos) ? whole(input.todos.map((s: any) => step(s.content, s.status, s.activeForm))) : null
    if (payload.tool === 'TaskCreate') {
      if (fresh) { list = []; fresh = false }
      const made = step(input.subject, 'pending', input.activeForm)
      if (!made.text || list.length >= MAX) return null
      list.push(made)
      asked.set(String(payload.id), made)
      return list.map((s) => ({ ...s }))
    }
    if (payload.tool === 'TaskUpdate') {
      const at = list.findIndex((s) => s.ref === String(input.taskId))
      if (at < 0) return null
      if (input.status === 'deleted') list.splice(at, 1)
      else {
        if (input.status) list[at].state = stateOf(input.status)
        if (input.subject) list[at].text = short(input.subject)
        if (input.activeForm) list[at].now = short(input.activeForm)
      }
      return list.map((s) => ({ ...s }))
    }
    return null
  }
}

const STATUS = { todo: 'pending', now: 'running', done: 'done' } as const
const own = (row: PlanRow, sub?: boolean): ShownStep[] => (row.steps ?? []).map((s) => ({ text: s.text, status: STATUS[s.state], ...(sub ? { sub } : {}) }))

// What a thread is doing, as it reported it. Empty when it has not said.
export function threadSteps(plan: Plan): ShownStep[] {
  if (plan.rows.length < 2) return plan.rows[0] ? own(plan.rows[0]) : []
  return plan.rows.flatMap((r) => [{ text: r.title, status: r.status }, ...(r.status === 'running' ? own(r, true) : [])])
}
