#!/usr/bin/env node
import { appendFileSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import readline from 'node:readline'
import { randomUUID } from 'node:crypto'
const args = process.argv.slice(2)
if (args[0] === '--version') { console.log('codex-cli 0.174.0'); process.exit(0) }
if (args[0] === 'mcp') {
  if (process.env.FAKE_MCP_LOG && args[1] !== 'list') appendFileSync(process.env.FAKE_MCP_LOG, JSON.stringify(['codex', ...args]) + '\n')
  if (args[1] === 'list') console.log(JSON.stringify(process.env.FAKE_DRIVE ? [{ name: 'google-drive', enabled: true, auth_status: 'oauth' }] : []))
  process.exit(0)
}
if (args[0] !== 'app-server') process.exit(2)
const out = (o) => process.stdout.write(JSON.stringify(o) + '\n')
let nextServerId = 1000
const live = new Map()
const waiting = new Map()
const threads = new Map()
const stopped = new Set()
let used = Number(process.env.FAKE_CODEX_USED ?? 10)
const snapshot = () => ({ limitId: 'codex', limitName: null, normalModelSlug: null, primary: { usedPercent: used, windowDurationMins: 300, resetsAt: Math.floor(Date.now() / 1000) + 3600 }, secondary: { usedPercent: 3, windowDurationMins: 10080, resetsAt: Math.floor(Date.now() / 1000) + 86400 }, credits: null, individualLimit: null, spendControlReached: null, planType: 'plus', rateLimitReachedType: null })
const models = [['gpt-6.2-sol', 'GPT-6.2-Sol', true], ['gpt-6.2-astra', 'GPT-6.2-Astra', false], ['gpt-6-luna', 'GPT-6-Luna', false]].map(([id, displayName, isDefault]) => ({ id, model: id, displayName, description: '', hidden: false, isDefault, defaultReasoningEffort: 'medium', supportedReasoningEfforts: ['low', 'medium', 'high', 'xhigh'].map((e) => ({ reasoningEffort: e, description: '' })), inputModalities: ['text', 'image'] }))
function ask(method, params) { const id = nextServerId++; out({ id, method, params }); return new Promise((r) => waiting.set(id, r)) }
// Runs API[id tool {"json"}] in order, against the servers Thunder gave for the person's own web APIs.
async function useApis(text, servers) {
  const said = []
  for (const [, id, name, json] of text.matchAll(/API\[([\w-]+) (\w+) (\{.*?\})\](?![}\],])/g)) {
    if (!servers?.[id]) { said.push(`no ${id}`); continue }
    const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }
    const r = await (await fetch(servers[id].url, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name, arguments: JSON.parse(json.startsWith('{\\') ? json.replaceAll('\\"', '"') : json) } }) })).json()
    said.push(r.result.content[0].text)
  }
  return said.join('\n')
}

async function turn(threadId, turnId, params) {
  const text = params.input.filter((i) => i.type === 'text').map((i) => i.text).join('\n')
  const t = threads.get(threadId)
  out({ method: 'turn/started', params: { threadId, turn: { id: turnId, items: [], status: 'inProgress' } } })
  let reply = `codex[${params.model ?? t.model}/${params.effort}]: ${text.slice(0, 60)}`
  if (text.includes('LIMIT') && !text.includes('Continue this conversation')) {
    out({ method: 'error', params: { threadId, turnId, willRetry: false, error: { message: 'You have hit your usage limit', codexErrorInfo: 'usageLimitExceeded' } } })
    out({ method: 'turn/completed', params: { threadId, turn: { id: turnId, items: [], status: 'failed', error: { message: 'usage limit' } } } })
    return
  }
  const oracle = text.includes('You are the Oracle.')
  if ((oracle || text.includes('Rerun the identical')) && !text.includes('NO_CHECKS')) {
    const item = { type: 'commandExecution', id: 'test1', command: 'npm test' }
    out({ method: 'item/started', params: { threadId, turnId, item } })
    out({ method: 'item/completed', params: { threadId, turnId, item: { ...item, exitCode: oracle ? 1 : 0 } } })
  }
  if (text.startsWith('Give a second opinion')) reply = JSON.stringify({ verdict: 'agree', summary: 'Same answer.', differences: [] })
  else if (params.outputSchema?.properties?.verdict) reply = JSON.stringify({ verdict: text.includes('REJECT_BUILD') ? 'fail' : 'pass', reason: 'Reviewed worker evidence' })
  else if (params.outputSchema?.properties?.better) reply = JSON.stringify({ better: 'same', why: 'Both answers say the same thing.' })
  else if (params.outputSchema?.properties?.reply) {
    if (process.env.FAKE_SLACK) appendFileSync(process.env.FAKE_SLACK + '.log', JSON.stringify({ write: text, model: params.model ?? t.model }) + '\n')
    const other = /=== Message from (\w+)/.exec(text)?.[1] ?? 'Someone'
    reply = JSON.stringify(text.includes('Thanks!') ? { reply: null, who: other, why: 'A thank you' } : { reply: `Hi ${other}, yes. Does [time that suits you] work?`, who: other, why: null })
  }
  else if (params.outputSchema?.properties?.problems) {
    const file = /^File: (\S+)/m.exec(text)?.[1]
    reply = JSON.stringify({ problems: /^\+.*BUG/m.test(text) ? [{ file, line: 1, what: 'This is wrong.' + (text.includes('STUBBORN') ? '' : ` EDIT_FILE ${file}=fine`) }] : [] })
  } else if (params.outputSchema?.properties?.met) reply = JSON.stringify({ met: !text.includes('DOUBT'), missing: '' })
  else if (params.outputSchema) reply = JSON.stringify({ title: 'Codex plan', needs_plan: true, direct_answer: null, subtasks: [{ id: 's1', title: 'Summarise', kind: 'summarize', goal: 'sum', inputs: [], depends_on: [], tools_needed: [], difficulty: 1, acceptance: '', suggested_tier: 'light' }] })
  if (text.includes('ASK_INPUT')) {
    const a = await ask('item/tool/requestUserInput', { threadId, turnId, questions: [{ id: 'color', question: 'Which color?', options: [{ label: 'Blue' }] }] })
    reply += ' answer=' + (a.answers.color?.answers.join(', ') ?? 'skipped')
  }
  if (text.split('Earlier in this conversation')[0].includes('NO_COMPLETION')) return
  const pause = !text.includes('MAKE_STEPS') && /SLOW_(\d+)/.exec(text)
  if (pause) {
    live.set(turnId, [])
    await new Promise((r) => setTimeout(r, Number(pause[1])))
    if (stopped.has(turnId)) return live.delete(turnId)
    if (live.get(turnId).length) reply += ' +added: ' + live.get(turnId).join(' | ')
    live.delete(turnId)
  }
  if (text.includes('COMMENTARY_ONLY')) {
    out({ method: 'item/completed', params: { threadId, turnId, item: { type: 'agentMessage', text: 'Working on it', phase: 'commentary' } } })
    out({ method: 'turn/completed', params: { threadId, turn: { id: turnId, status: 'completed' } } })
    return
  }
  if (text.includes('DISCONNECT')) process.exit(1)
  if (text.includes('CHECK_CONTEXT')) reply = JSON.stringify({ text, images: params.input.length - 1, threadId })
  if (process.env.FAKE_CONNECTORS && params.input.some((i) => i.type === 'mention' && i.path === 'app://slack-fixture')) reply += ' · Slack app selected'
  if (text.includes('$imagegen ')) {
    const item = { type: 'imageGeneration', id: 'pic1', status: 'inProgress', revisedPrompt: null, failure: null }
    out({ method: 'item/started', params: { threadId, turnId, item } })
    await new Promise((r) => setTimeout(r, 300))
    const full = text.includes('NO_PICTURES_LEFT')
    out({ method: 'item/completed', params: { threadId, turnId, item: { ...item, status: full ? 'failed' : 'completed', failure: full ? { type: 'usageLimitExceeded', limitId: 'codex', resetsAt: Math.floor(Date.now() / 1000) + 7200 } : null, result: full ? '' : 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==' } } })
    reply = full ? 'I could not make it.' : `One picture. on=${t.pictures}`
  }
  if (text.includes('PICTURES_ON?')) reply = `on=${t.pictures}`
  if (text.includes('REROUTE')) out({ method: 'model/rerouted', params: { threadId, turnId, fromModel: params.model, toModel: 'gpt-6-luna', reason: 'highRiskCyberActivity' } })
  if (text === 'WEB_SEARCH_ACTIVITY') {
    const item = { type: 'webSearch', query: '', action: null }
    const notify = (method, fields) => out({ method, params: { threadId, turnId, item: { ...item, ...fields } } })
    notify('item/started', { id: 'search' })
    notify('item/completed', { id: 'search', action: { type: 'search', query: null, queries: ['Thunder releases', 'Thunder changelog'] } })
    notify('item/started', { id: 'open' })
    notify('item/completed', { id: 'open', action: { type: 'openPage', url: 'https://example.com/releases' } })
    notify('item/completed', { id: 'find', action: { type: 'findInPage', url: 'https://example.com/releases', pattern: 'Thunder' } })
    notify('item/started', { id: 'legacy', query: 'Thunder docs' })
    notify('item/completed', { id: 'legacy' })
  }
  if (!params.outputSchema) for (const [, file, body] of text.matchAll(/CODEX_FILE (\S+?)=(\S+)/g)) writeFileSync(join(params.cwd ?? t.cwd, file), body.replaceAll('_', '\n') + '\n')
  if (text.includes('API[')) {
    const id = /API\[([\w-]+)/.exec(text)[1]
    const ok = await ask('mcpServer/elicitation/request', { threadId, turnId, serverName: id, mode: 'form', message: 'Allow it?' })
    reply = ok.action === 'accept' ? await useApis(text, t.servers) : `${id} was declined`
  }
  if (text.includes('CMD')) {
    out({ method: 'item/started', params: { threadId, turnId, item: { type: 'commandExecution', id: 'c1', command: 'git push --force', cwd: '/tmp' } } })
    const res = await ask('item/commandExecution/requestApproval', { threadId, turnId, itemId: 'c1', command: 'git push --force', cwd: '/tmp', kind: 'command', startedAtMs: Date.now(), environmentId: null })
    reply += ` decision=${res.decision}`
    out({ method: 'item/completed', params: { threadId, turnId, item: { type: 'commandExecution', id: 'c1', command: 'git push --force', cwd: '/tmp', aggregatedOutput: res.decision, exitCode: res.decision === 'accept' ? 0 : 1 } } })
  }
  if (text.includes('MAKE_STEPS')) {
    // As Codex 0.174 sends it once tools.update_plan is on.
    const plan = (...status) => out({ method: 'turn/plan/updated', params: { threadId, turnId, explanation: null, plan: ['Read the page', 'Fix the total'].map((step, i) => ({ step, status: status[i] })) } })
    plan('inProgress', 'pending')
    plan('completed', 'inProgress')
    const wait = /SLOW_(\d+)/.exec(text)
    if (wait) await new Promise((r) => setTimeout(r, Number(wait[1])))
  }
  if (text.includes('The user set a finish line for')) reply += `\n\n<goal>${text.includes('CLAIM_DONE') ? 'done: tests pass' : 'working: two tests fail'}</goal>`
  for (const part of reply.match(/[^]{1,12}/g)) out({ method: 'item/agentMessage/delta', params: { threadId, turnId, itemId: 'm1', delta: part } })
  out({ method: 'item/completed', params: { threadId, turnId, contentTokenCount: 7, item: { type: 'agentMessage', id: 'm1', text: reply, phase: 'final_answer' } } })
  t.total += 2000
  out({ method: 'thread/tokenUsage/updated', params: { threadId, turnId, tokenUsage: { total: { totalTokens: t.total, inputTokens: t.total, cachedInputTokens: t.total / 2, cacheWriteInputTokens: 0, outputTokens: 10, reasoningOutputTokens: 0 }, last: { totalTokens: 2000, inputTokens: 2000, cachedInputTokens: 1000, cacheWriteInputTokens: 0, outputTokens: 10, reasoningOutputTokens: 0 }, modelContextWindow: null } } })
  used += 1
  out({ method: 'account/rateLimits/updated', params: { rateLimits: snapshot() } })
  out({ method: 'turn/completed', params: { threadId, turn: { id: turnId, items: [], status: 'completed', error: null } } })
}
// A stand-in for the Slack app in ChatGPT. FAKE_SLACK is a file with { added, says: [{ channel, ts, who, text }], drafts: [channel] }.
const slack = () => { try { return process.env.FAKE_SLACK ? JSON.parse(readFileSync(process.env.FAKE_SLACK, 'utf8')) : null } catch { return null } }
const slackTools = () => {
  const tool = (props, required) => ({ inputSchema: { type: 'object', properties: Object.fromEntries(props.map((k) => [k, {}])), required } })
  return slack().added ? {
    'slack.slack_search_public_and_private': tool(['keywords', 'filters', 'natural_language_query', 'channel_types', 'sort', 'sort_dir', 'limit'], []),
    'slack.slack_read_channel': tool(['channel_id', 'limit'], ['channel_id']), 'slack.slack_read_thread': tool(['channel_id', 'message_ts'], ['channel_id', 'message_ts']),
    'slack.slack_send_message_draft': tool(['channel_id', 'message', 'thread_ts'], ['channel_id', 'message']), 'slack.slack_send_message': tool(['channel_id', 'message'], ['channel_id', 'message'])
  } : { 'gmail.get_profile': tool([], []) }
}
function slackCall(p, reply) {
  const now = slack(), a = p.arguments, text = (t, isError = false) => reply({ content: [{ type: 'text', text: t }], isError })
  appendFileSync(process.env.FAKE_SLACK + '.log', JSON.stringify({ tool: p.tool, args: a }) + '\n')
  if (now.down) return text('auth_required', true)
  if (p.tool.endsWith('search_public_and_private')) return text(JSON.stringify({ results: now.says.map((m, i) => `### Result ${i + 1}\nChannel: ${m.name ? '#' + m.name : 'DM'} (ID: ${m.channel})\nFrom: ${m.who}\nMessage_ts: ${m.ts}\nPermalink: https://acme.slack.com/archives/${m.channel}/p${m.ts.replace('.', '')}\nText:\n${m.text}`).join('\n---\n') || 'No results found.' }))
  if (p.tool.endsWith('read_channel') || p.tool.endsWith('read_thread')) return text(now.says.filter((m) => m.channel === a.channel_id).map((m) => `=== Message from ${m.who} at ${m.ts} ===\n${m.text}`).join('\n'))
  if (p.tool.endsWith('message_draft')) return (now.drafts ?? []).includes(a.channel_id) ? text('Error: attached_draft_exists', true) : text(JSON.stringify({ channel_link: 'https://app.slack.com/client/T1/' + a.channel_id }))
  return text('unknown tool', true)
}
const rl = readline.createInterface({ input: process.stdin })
rl.on('line', (line) => {
  const msg = JSON.parse(line)
  if (msg.id !== undefined && msg.method === undefined) { waiting.get(msg.id)?.(msg.result); waiting.delete(msg.id); return }
  if (msg.id === undefined) return
  const reply = (result) => out({ id: msg.id, result })
  const p = msg.params ?? {}
  if (process.env.FAKE_ARGS_LOG && /^thread\/(start|resume|fork)$/.test(msg.method)) appendFileSync(process.env.FAKE_ARGS_LOG, JSON.stringify(['codex', msg.method, p.config, p.approvalPolicy]) + '\n')
  switch (msg.method) {
    case 'initialize': return reply({ userAgent: 'fake' })
    case 'account/read': return reply({ account: process.env.FAKE_SIGNED_OUT ? null : { type: 'chatgpt', email: 'cx@example.com', planType: 'plus', workspaceName: null }, userId: 'u', requiresOpenaiAuth: true })
    case 'plugin/installed': return reply({ marketplaces: [], marketplaceLoadErrors: [] })
    case 'thread/unsubscribe': if (process.env.FAKE_ARGS_LOG) appendFileSync(process.env.FAKE_ARGS_LOG, JSON.stringify(['codex', msg.method]) + '\n'); return reply({ status: 'unsubscribed' })
    case 'skills/list': if (process.env.FAKE_SKILLS) return reply({ data: [{ skills: readdirSync(join(homedir(), '.agents/skills')).map((name) => ({ name, enabled: true, scope: 'user', path: join(homedir(), '.agents/skills', name, 'SKILL.md'), description: /description: (.*)/.exec(readFileSync(join(homedir(), '.agents/skills', name, 'SKILL.md'), 'utf8'))?.[1] ?? '' })) }] })
      return reply({ data: [{ skills: ['inspect', 'sample'].map((name) => ({ name, enabled: true, description: 'Test skill' })) }] })
    case 'model/list': return reply({ data: models, nextCursor: null })
    case 'mcpServerStatus/list': return reply({ data: slack() ? [{ name: 'codex_app', tools: {}, authStatus: 'unsupported' }, { name: 'codex_apps', authStatus: 'bearerToken', tools: slackTools() }] : [], nextCursor: null })
    case 'config/read': return reply({ config: { mcp_servers: { gmail: {} } }, origins: {} })
    case 'mcpServer/tool/call': return slackCall(p, reply)
    case 'app/list': return reply({ data: process.env.FAKE_CONNECTORS ? [{ id: 'slack-fixture', name: 'Slack', isAccessible: true, isEnabled: true }, { id: 'example-missing', name: 'Directory app', isAccessible: false, isEnabled: true }] : [], nextCursor: null })
    case 'app/installed': return reply({ apps: process.env.FAKE_CONNECTORS ? [{ id: 'slack-fixture', runtimeName: 'Slack', enabled: true, callable: true }] : [] })
    case 'account/rateLimits/read': return reply({ ordinaryUsageAllowed: true, rateLimits: snapshot(), rateLimitsByLimitId: null, rateLimitResetCredits: null, accountId: null, rateLimitUpsell: null })
    case 'account/login/start': return reply({ type: 'chatgpt', loginId: 'L1', authUrl: 'https://auth.openai.com/fake' })
    case 'thread/start': {
      const unknown = Object.keys(p.config ?? {}).find((k) => /^mcp_servers\..+\.enabled$/.test(k) && k !== 'mcp_servers.gmail.enabled')
      if (process.env.FAKE_SLACK && unknown) return out({ id: msg.id, error: { code: -32600, message: 'invalid transport in ' + unknown } })
      const id = randomUUID(); threads.set(id, { model: p.model, total: 0, cwd: p.cwd, servers: p.config?.mcp_servers, pictures: p.config?.['features.image_generation'] }); return reply({ thread: { id, turns: [] }, model: p.model, reasoningEffort: null }) }
    case 'thread/resume': { if (!threads.has(p.threadId)) threads.set(p.threadId, { model: p.model, total: 5000 }); threads.get(p.threadId).cwd = p.cwd; if (p.config?.mcp_servers) threads.get(p.threadId).servers = p.config.mcp_servers; return reply({ thread: { id: p.threadId, turns: [] }, model: p.model }) }
    case 'turn/start': { const turnId = randomUUID(); reply({ turn: { id: turnId, items: [], status: 'inProgress' } }); setTimeout(() => turn(p.threadId, turnId, p), 5); return }
    case 'turn/interrupt': {
      reply({})
      if (process.env.FAKE_CODEX_DEAF) return
      stopped.add(p.turnId)
      return out({ method: 'turn/completed', params: { threadId: p.threadId, turn: { id: p.turnId, items: [], status: 'interrupted' } } })
    }
    case 'turn/steer': {
      if (!live.has(p.expectedTurnId)) return out({ id: msg.id, error: { code: -32600, message: 'no active turn to steer' } })
      live.get(p.expectedTurnId).push(p.input.map((i) => i.text ?? '').join(' '))
      return reply({ turnId: p.expectedTurnId })
    }
    case 'thread/fork': { const id = `${p.threadId}@${p.lastTurnId}`; threads.set(id, { model: p.model, total: 5000 }); return reply({ thread: { id, turns: [] }, model: p.model }) }
    default: out({ id: msg.id, error: { code: -32601, message: 'unknown ' + msg.method } })
  }
})
rl.on('close', () => process.exit(0))
