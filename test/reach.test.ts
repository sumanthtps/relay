import { describe, expect, it } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { appThings, idle, isOff, room, skillThings, type UseReport } from '../src/core/checkup'
import { buildRows, connectorRoute, type ConnectorServer } from '../src/core/connstatus'
import { RelayDb } from '../src/core/db'
import type { Extension } from '../src/core/extensions'
import { EMPTY_REACH, turnReach, withReach, type Reach } from '../src/core/reach'

const on = (name: string, more: Partial<ConnectorServer> = {}): ConnectorServer => ({ name, state: 'connected', account: false, ...more })
const rows = buildRows([on('claude.ai Slack', { account: true }), on('linear'), on('plugin:kit:figma')], [on('Slack', { appId: 'app_1', account: true }), on('linear'), on('figma', { bundled: true })])
const reach = (r: Partial<Reach>): Reach => ({ ...EMPTY_REACH, ...r })

describe('what a turn may reach', () => {
  it('changes nothing when nothing is off', () => {
    expect(turnReach('claude', EMPTY_REACH, rows, [], 'hi')).toBeNull()
    expect(turnReach('codex', EMPTY_REACH, rows, [], 'hi')).toBeNull()
  })
  it('switches an app off by every name each tool knows it by', () => {
    const r = reach({ apps: { slack: ['claude', 'codex'], linear: ['claude', 'codex'] } })
    const c = turnReach('claude', r, rows, [], 'hi')!
    expect(c.claude.disallowed.sort()).toEqual(['mcp__claude_ai_Slack', 'mcp__linear'])
    expect(c.claude.settings).toEqual({ deniedMcpServers: [{ serverName: 'linear' }] })
    expect(turnReach('codex', r, rows, [], 'hi')!.codex).toEqual({ 'mcp_servers.linear.enabled': false, apps: { app_1: { enabled: false } } })
  })
  it('never names a server Codex did not list, because that stops the chat from opening', () => {
    expect(turnReach('codex', reach({ apps: { figma: ['codex'] } }), rows, [], 'hi')).toBeNull()
  })
  it('keeps one tool’s switch away from the other, and applies a project’s', () => {
    const r = reach({ apps: { linear: ['codex'] } })
    expect(turnReach('claude', r, rows, [], 'hi')).toBeNull()
    expect(turnReach('claude', r, rows, ['linear'], 'hi')!.claude.disallowed).toEqual(['mcp__linear'])
  })
  it('asks about limited apps, and leaves switched-off ones off', () => {
    const r = reach({ rules: { linear: 'ask', slack: 'read' }, apps: { slack: ['codex'] } })
    expect(turnReach('claude', r, rows, [], 'hi')).toMatchObject({ asks: true, claude: { settings: { permissions: { ask: expect.arrayContaining(['mcp__claude_ai_Slack', 'mcp__linear']) } }, disallowed: [] } })
    expect(turnReach('codex', r, rows, [], 'hi')).toMatchObject({ asks: true, codex: { 'mcp_servers.linear.default_tools_approval_mode': 'prompt', apps: { app_1: { enabled: false } } } })
  })
  it('switches skills and plugins off, except one that was just typed', () => {
    const r = reach({ skills: { tidy: ['claude', 'codex'], notes: ['claude'] }, plugins: { 'kit@demo': ['claude'] }, typed: ['voice', 'notes'] })
    expect(turnReach('claude', r, [], [], 'hi')!.claude.settings).toEqual({ skillOverrides: { voice: 'user-invocable-only', notes: 'off', tidy: 'off' }, enabledPlugins: { 'kit@demo': false } })
    expect(turnReach('claude', r, [], [], '/tidy the sheet')!.claude.settings).toMatchObject({ skillOverrides: { notes: 'off' } })
    expect(turnReach('claude', r, [], [], '/tidy the sheet')!.claude.settings!.skillOverrides).not.toHaveProperty('tidy')
    expect(turnReach('claude', r, [], [], '/kit:layout now')!.claude.settings).not.toHaveProperty('enabledPlugins')
    expect(turnReach('codex', r, [], [], 'hi', ['old'])!.codex).toEqual({ 'skills.config': [{ name: 'old', enabled: false }, { name: 'tidy', enabled: false }] })
  })
  it('routes around a tool where the app is off', () => {
    const slack = rows.find((r) => r.id === 'slack')!
    expect(connectorRoute([slack])).toBeNull()
    expect(connectorRoute([withReach(slack, reach({ apps: { slack: ['claude'] } }))])).toMatchObject({ engine: 'codex' })
    expect(withReach({ ...slack, preference: { engine: 'claude', model: 'haiku' } }, reach({ apps: { slack: ['claude'] } })).preference).toBeUndefined()
  })
})

const use = (u: Partial<UseReport> = {}): UseReport => ({ since: 0, full: true, apps: {}, skills: {}, tools: {}, ...u })
const skill = (engine: 'claude' | 'codex', name: string, more: Partial<Extension> = {}): Extension => ({ engine, kind: 'skill', name, description: 'd', plugin: null, invoke: `/${name}`, words: 20, print: 'same', ...more })

describe('checkup', () => {
  it('lists a skill once with both tools, and spots copies that differ', () => {
    const t = skillThings([skill('claude', 'tidy'), skill('codex', 'tidy'), skill('claude', 'voice', { print: 'a' }), skill('codex', 'voice', { print: 'b' })], EMPTY_REACH, use())
    expect(t.map((x) => [x.label, x.claude, x.codex, x.copies])).toEqual([['tidy', 'on', 'on', false], ['voice', 'on', 'on', true]])
  })
  it('counts only what is on, unused and can be switched as waste', () => {
    const list = [skill('claude', 'used'), skill('claude', 'idle'), skill('claude', 'off'), skill('claude', 'typed'), skill('claude', 'dataviz', { builtin: true }),
      { engine: 'claude', kind: 'plugin', name: 'kit', description: '', plugin: 'kit', invoke: '', id: 'kit@demo' } as Extension, skill('claude', 'kit:layout', { plugin: 'kit', words: 30 })]
    const r = reach({ skills: { off: ['claude'] }, typed: ['typed'] })
    const things = [...skillThings(list, r, use({ skills: { used: 3 } })), ...appThings(rows.map((x) => withReach(x, reach({ apps: { linear: ['claude', 'codex'] } }))), use({ apps: { slack: { uses: 2, words: 900 } } }))]
    expect(idle(things).map((t) => t.label).sort()).toEqual(['Figma', 'idle', 'kit'])
    expect(room(things.find((t) => t.label === 'kit')!, 'claude')).toBe(30)
    expect(isOff(things.find((t) => t.label === 'Linear')!)).toBe(true)
  })
  it('reads use from the records, with the full length of long answers', () => {
    const db = new RelayDb(join(mkdtempSync(join(tmpdir(), 'use-')), 'relay.db'))
    const s = db.createSession({ projectId: null, title: 't', mode: 'off', model: 'haiku', engine: 'claude', effort: 'low' } as Parameters<RelayDb['createSession']>[0])
    const now = Date.now()
    const put = (kind: string, payload: object, at = now) => db.addEvent({ id: crypto.randomUUID(), sessionId: s.id, subtaskId: null, kind, at, payload } as Parameters<RelayDb['addEvent']>[0])
    put('tool_call', { id: '1', tool: 'mcp__linear__list', input: {} })
    put('tool_result', { id: '1', content: 'x'.repeat(4000), chars: 60_000, isError: false })
    put('tool_call', { id: '2', tool: 'Skill', input: { skill: 'tidy' } })
    put('tool_call', { id: '3', tool: 'Bash', input: { command: 'cat /x/voice/SKILL.md' } })
    put('tool_call', { id: '4', tool: 'Bash', input: { command: 'ls' } })
    put('tool_call', { id: '5', tool: 'mcp__linear__list', input: {} }, now - 40 * 86_400_000)
    db.addMessage({ sessionId: s.id, role: 'user', content: '/tidy please', meta: null })
    const got = db.toolUse(now - 30 * 86_400_000)
    expect(got.calls.map((c) => [c.tool, c.name, c.uses]).sort()).toEqual([['Bash', 'cat /x/voice/SKILL.md', 1], ['Skill', 'tidy', 1], ['mcp__linear__list', null, 1]])
    expect(got.answers).toEqual([{ tool: 'mcp__linear__list', chars: 60_000, n: 1 }])
    expect(got.typed).toEqual(['/tidy please'])
    expect(got.first).toBe(now - 40 * 86_400_000)
    db.close()
  })
})
