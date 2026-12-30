#!/usr/bin/env node
import { appendFileSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import readline from 'node:readline'

const args = process.argv.slice(2)
const out = (o) => process.stdout.write(JSON.stringify(o) + '\n')
const flag = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null }

if (args[0] === '--version') { console.log('2.1.345 (Claude Code)'); process.exit(0) }
if (args[0] === 'auth' && args[1] === 'status') { console.log(JSON.stringify(process.env.FAKE_SIGNED_OUT ? { loggedIn: false } : { loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', email: 'test@example.com', subscriptionType: 'max' })); process.exit(0) }
if (args[0] === 'auth') process.exit(0)
// What each app says once Claude is running. "list" can call an app connected that still needs a sign-in.
const live = () => [['claude.ai Linear', 'connected'],
  ...(process.env.FAKE_CONNECTORS ? [['docs-server', 'needs-auth']] : []),
  ...(process.env.FAKE_DIA || process.env.FAKE_CONNECTORS ? ['Google Calendar', 'Gmail', 'Slack', 'Notion'].map((n) => ['claude.ai ' + n, 'connected']) : []),
  ...(process.cwd().endsWith('/has-slack') ? [['slack', 'connected']] : [])]
  .map(([name, status]) => ({ name, status: (process.env.FAKE_SIGNED_OUT ?? '').split(',').includes(name) ? 'needs-auth' : Date.now() - started < Number(process.env.FAKE_SLOW_APPS ?? 0) ? 'pending' : status, config: { url: name === 'docs-server' ? 'https://docs.example.org/mcp' : name === 'slack' ? 'https://mcp.slack.com/mcp' : name === 'claude.ai Linear' ? 'https://mcp.linear.app/mcp' : 'https://example.org' } }))
const started = Date.now()
if (args[0] === 'mcp') {
  if (process.env.FAKE_MCP_LOG && args[1] !== 'list') appendFileSync(process.env.FAKE_MCP_LOG, JSON.stringify(['claude', ...args]) + '\n')
  if (args[1] === 'list' && process.env.FAKE_CONNECTORS) console.log('docs-server: https://docs.example.org/mcp (HTTP) - ! Needs authentication')
  if (args[1] === 'list') {
    console.log('claude.ai Linear: https://mcp.linear.app/mcp (HTTP) - ✔ Connected')
    if (process.env.FAKE_DIA || process.env.FAKE_CONNECTORS) {
      for (const name of ['Google Calendar', 'Gmail', 'Slack', 'Notion']) console.log('claude.ai '+name+': https://example.org (HTTP) - ✔ Connected')
    }
  }
  if (args[1] === 'list' && process.cwd().endsWith('/has-slack')) console.log('slack: https://mcp.slack.com/mcp (HTTP) - ✔ Connected')
  process.exit(0)
}

if (process.env.FAKE_ARGS_LOG && args[0] === '-p' && !args.includes('--max-turns')) appendFileSync(process.env.FAKE_ARGS_LOG, JSON.stringify(['claude', ...args]) + '\n')
// What the real one prints first when Thunder asks which skills there are.
if (process.env.FAKE_SKILLS && args.includes('--max-turns')) {
  const names = (d, end = '') => { try { return readdirSync(join(homedir(), '.claude', d)).filter((n) => n.endsWith(end)).map((n) => n.slice(0, n.length - end.length)) } catch { return [] } }
  const skills = [...names('skills'), 'kit:layout', 'kit:contrast', 'dataviz']
  out({ type: 'system', subtype: 'init', session_id: 'x', tools: ['Read', 'mcp__claude_ai_Notion__search', 'mcp__claude_ai_Notion__create_page', 'mcp__claude_ai_Slack__send_message'], skills, slash_commands: [...skills, ...names('commands', '.md')], agents: [], plugins: [{ name: 'kit', source: 'kit@demo', path: join(homedir(), 'kit') }] })
  process.exit(0)
}

if (process.env.ANTHROPIC_API_KEY || process.env.OPENAI_API_KEY) { out({ type: 'result', subtype: 'error_during_execution', is_error: true, result: 'API KEY LEAKED INTO ENV', session_id: 'x', usage: {} }); process.exit(1) }

if (process.cwd().endsWith('/child-access-denied')) {
  console.error("Can't read the current directory (EPERM). Start Claude Code from a different directory.")
  process.exit(1)
}

const sessionId = flag('--resume') ?? randomUUID()
const schema = flag('--json-schema')
const model = flag('--model')
const effort = flag('--effort')
const mcpPath = flag('--mcp-config')
const promptTool = flag('--permission-prompt-tool')

async function askApproval(toolName, input) {
  const cfg = JSON.parse(readFileSync(mcpPath, 'utf8'))
  const url = cfg.mcpServers.relay.url
  const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }
  const post = async (body) => (await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) })).json()
  await post({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'fake', version: '1' } } })
  const name = promptTool.split('__')[2]
  const res = await post({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name, arguments: { tool_name: toolName, input, tool_use_id: 't1' } } })
  return JSON.parse(res.result.content[0].text)
}

async function useWeb(name, args) {
  const cfg = JSON.parse(readFileSync(mcpPath, 'utf8'))
  if (!cfg.mcpServers.thunder) return 'no browser'
  const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }
  const res = await (await fetch(cfg.mcpServers.thunder.url, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name, arguments: args } }) })).json()
  return res.result.content.map((c) => c.text ?? `(${c.mimeType} ${c.data.length > 2000 ? 'picture' : 'empty'})`).join('\n')
}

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

// Runs WEB[name {"json"}] in order. In the values, @Label becomes that item's number on the last page read.
async function browse(text) {
  let page = ''
  for (const [, name, json] of text.matchAll(/WEB\[(\w+) (\{.*?\})\](?![}\],])/g)) {
    const args = JSON.parse(json.replace(/"@(.+?)"/g, (_, l) => new RegExp(`\\[(\\d+) \\w+ "${l}"`).exec(page)?.[1] ?? '0'))
    const got = await useWeb(name, args)
    if (got.includes('<page>')) page = got
    else page = page + '\n' + got
  }
  return page
}

function plan(text) {
  if (text.includes('LOCAL_TEXT_PLAN')) return { title: 'Explain a closure', needs_plan: true, subtasks: [
    { id: 'answer', title: 'Explain a closure', kind: 'answer', goal: 'Explain a closure.', inputs: [], depends_on: [], tools_needed: [], difficulty: 1, acceptance: '', suggested_tier: 'light' }
  ] }
  if (text.includes('WAVE_TEST')) {
    const p = plan('')
    const first = { ...p.subtasks[0], kind: 'search_code', tools_needed: ['Read'] }
    p.subtasks = [first, { ...first, id: 'docs', title: 'Read docs' }, { ...p.subtasks[1], depends_on: ['s1', 'docs'] }]
    return p
  }
  if (text.includes('NOPLAN')) return { title: 'Quick answer', needs_plan: false, direct_answer: 'Direct from planner', subtasks: [{ id: 'a', title: 'Answer', kind: 'answer', goal: 'answer', inputs: [], depends_on: [], tools_needed: [], difficulty: 1, acceptance: '', suggested_tier: 'light' }] }
  if (text.includes('BADPLAN') && !text.includes('not a valid plan')) return { nope: true }
  return {
    title: 'Fix and report', needs_plan: true, direct_answer: null, subtasks: [
      { id: 's1', title: 'Read the issue', kind: 'connector_read', goal: 'Read REL-1', inputs: [], depends_on: [], tools_needed: ['mcp__linear__*'], difficulty: 1, acceptance: 'issue text', suggested_tier: 'light' },
      { id: 's2', title: text.includes('FAILSTEP') ? 'FAILSTEP edit' : 'Fix the code', kind: 'edit_small', goal: 'Fix it', inputs: [], depends_on: ['s1'], tools_needed: ['Edit'], difficulty: 3, acceptance: 'tests pass', suggested_tier: 'mid' }
    ]
  }
}

const rl = readline.createInterface({ input: process.stdin })
let running = false
const added = []
rl.on('line', async (line) => {
  const msg = JSON.parse(line)
  if (msg.type === 'control_request') {
    out({ type: 'control_response', response: { subtype: 'success', request_id: msg.request_id, response: { mcpServers: [...live(), ...(mcpPath ? Object.keys(JSON.parse(readFileSync(mcpPath, 'utf8')).mcpServers).map((name) => ({ name, status: 'connected' })) : [])] } } })
    return
  }
  if (process.env.FAKE_READY_LOG) appendFileSync(process.env.FAKE_READY_LOG, JSON.stringify(live().filter((s) => s.status === 'pending').map((s) => s.name)) + '\n')
  const content = msg.message.content
  const text = Array.isArray(content) ? content.filter((c) => c.type === 'text').map((c) => c.text).join('\n') : String(content)
  // Background is not a request.
  const asked = text.replace(/(?:Project brief from|Earlier in the main chat|Since your last answer|What was said in this thread)[^]*?(?=Follow-up from the user:|$)/g, '')
  // Like the real one: a message that arrives mid-reply is taken in, then echoed back with its id.
  if (running) {
    if (text.includes('NEVER_READ')) return
    added.push(text)
    out({ type: 'user', uuid: msg.uuid, isReplay: true, message: msg.message })
    return
  }
  running = true
  out({ type: 'system', subtype: 'init', session_id: sessionId, model, tools: ['Read', 'Bash'], mcp_servers: [{ name: 'relay', status: 'connected' }], permissionMode: 'default' })
  const usage = { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 1000, cache_creation_input_tokens: 0 }
  const full = Number(/FULL_(\d+)/.exec(text)?.[1] ?? 0)
  if (process.env.FAKE_DIA && (text.startsWith('Read only ') || text.startsWith('Today ') || text.startsWith('Help with the selected window'))) {
    const source = text.split(' ')[2].replace('.', '')
    const event = source === 'google-calendar'
    // A question: the app's own answer is what counts, as the real ones give it.
    if (text.includes('reply only DONE')) {
      const mail = (id, name, subject, labels, body) => ({ id, threadId: 't' + id, sender: name.toLowerCase() + '@example.org', addressDisplayNames: [{ displayName: name, emailAddress: name.toLowerCase() + '@example.org' }], subject, internalDate: String(Date.now() - 3600000 * Number(id)), labelIds: labels, snippet: body.slice(0, 20), viewUrl: 'https://mail.example.org/' + id })
      const first = mail('1', 'Leah', 'Review launch checklist', ['INBOX', 'UNREAD'], 'Please agree on owners by Friday.')
      const answers = source === 'gmail' ? [{ threads: [{ messages: [first] }, { messages: [mail('2', 'Ravi', 'Lunch next week', ['INBOX'], 'Are you free on Tuesday?')] }] }, { ...first, plaintextBody: 'Please agree on owners by Friday.' }] : event ? [{ events: [] }] : ['# Results\nReview launch checklist, https://example.org/' + source + '/1']
      for (const a of answers) out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'r', content: typeof a === 'string' ? a : JSON.stringify(a) }] } })
      out({ type: 'result', subtype: 'success', is_error: false, result: 'DONE', session_id: sessionId, usage, num_turns: 2 })
      return
    }
    const start = Date.now() + 600000
    const rows = [{id:'demo',title:event?'Engineering sync':'Review launch checklist',url:'https://example.org/'+source,detail:'Review open milestones and agree on owners.',...(event ? {start:new Date(start),end:new Date(start+1800000)} : {})}]
    const report = {text:'## Engineering sync\nReview open milestones and agree on owners.',goals:['Review the launch checklist','Confirm owners','Share the release notes'],actions:[{title:'Review the launch checklist',index:0,urgent:true}],picks:[{index:0,reason:'A new approach to retrieval.'}]}
    const input = /\n(\[.*\])<\/data>/s.exec(text), known = input ? JSON.parse(input[1]).findIndex((r) => r.title === 'Pick a date for the retro') : -1
    const at = (h, add) => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + add, h).toISOString() }
    const job = /You are my assistant/.test(text) ? 'ask' : /Brief the day/.test(text) ? 'morning' : /Prepare an agenda/.test(text) ? 'prep' : /Summarize decisions/.test(text) ? 'after' : /Summarize today/.test(text) ? 'daily' : /Score progress/.test(text) ? 'weekly' : ''
    const data = {
      morning: {glance:'One meeting at 10:00 and a launch review due today; the afternoon is free for the checklist.',top:[{title:'Review the launch checklist',why:'Due today and blocks the release',goal:'Ship 2.0 this week',index:0},{title:'Confirm owners',why:'Needed before the sync',goal:'Ship 2.0 this week',index:null},{title:'Share the release notes',why:'Promised to support on Monday',goal:null,index:null}],urgent:[{title:'Reply about the launch date',why:'Asked twice in Slack',index:0}]},
      prep: {agenda:['Open milestones','Owners for each','Risks before launch'],context:[{title:'Review launch checklist',why:'Still open',index:0}],questions:['Who owns the migration?']},
      after: {decisions:['Launch moves to Thursday'],actions:[{title:'Update the release notes',owner:'Sumanth',due:null}],questions:['Do we need a beta?']},
      daily: {done:['Reviewed the launch checklist'],slipped:['Release notes'],next:['Share the release notes']},
      ask: /request: "Plan/.test(text) ? {glance:'Tomorrow is light, so the retro and the agenda both fit before lunch.',changes:[{kind:'move',title:'Pick a date for the retro',index:known,start:at(12,1),minutes:30},{kind:'todo',title:'Write the retro agenda',due:at(17,1),start:at(13,1),minutes:45},{kind:'goal',title:'Agree how we run retros',level:'month',when:at(12,0)}]} : /request: "Check my email/.test(text) ? {glance:'One email needs an answer from you.',items:[{title:'Review the launch checklist',who:'Leah',why:'She needs an owner for each item before the release. Reply with names.',due:at(17,2),index:JSON.parse(input[1]).findIndex((r) => r.title === 'Review launch checklist')},{title:'Lunch next week',who:'Ravi',why:'He asks if you are free on Tuesday.',due:null,index:JSON.parse(input[1]).findIndex((r) => r.title === 'Lunch next week')}],rest:'Nothing else is waiting for you.',changes:[]} : {glance:'Start with the lease reply. It is the only thing that lapses today.'},
      weekly: {done:['Checklist reviewed'],slipped:['Beta plan'],next:['Decide on the beta']}
    }[job]
    const output = text.startsWith('Read only ') ? rows : text.startsWith('Today ') ? (data ? {...report, data} : report) : {kind:'ask',explanation:'Choose a destination.'}
    out({ type:'result',subtype:'success',is_error:false,result:JSON.stringify(output),session_id:sessionId,usage,num_turns:1 })
    return
  }
  if (text.includes('LIMIT') && !text.includes('Continue this conversation')) {
    out({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: Math.floor(Date.now() / 1000) + 3600, rateLimitType: 'five_hour' } })
    out({ type: 'result', subtype: 'success', is_error: true, result: `Claude AI usage limit reached|${Math.floor(Date.now() / 1000) + 3600}`, session_id: sessionId, usage, num_turns: 1 })
    return
  }
  if (text.startsWith('Give a second opinion')) {
    out({ type: 'result', subtype: 'success', is_error: false, result: '', structured_output: { verdict: 'partly', summary: 'Mostly right.', differences: ['The date is a day out.'] }, session_id: sessionId, usage, num_turns: 1 })
    return
  }
  const answer = (structured_output) => out({ type: 'result', subtype: 'success', is_error: false, result: '', structured_output, session_id: sessionId, usage, num_turns: 1 })
  if (text.startsWith('Use the Linear connector to read the issue ')) {
    const key = /issue (\S+) at/.exec(text)[1]
    await new Promise((r) => setTimeout(r, Number(process.env.FAKE_LINEAR_MS ?? 0)))
    return answer({ found: !key.startsWith('NONE-'), key, title: 'Coupons can be used twice', description: 'Stop a coupon from working a second time.', comments: ['Lee: it also happens on phones.'] })
  }
  if (text.startsWith('Add one new comment to the Linear issue ')) {
    const [, key, mark, body] = /issue (\S+) with[\s\S]*?--- (\w+) ---\n([\s\S]*)\n--- \2 ---/.exec(text)
    const tool = 'mcp__claude_ai_Linear__save_comment'
    if (!process.argv.some((a) => a.includes('"mcp__*"'))) return answer({ posted: false })
    const other = await askApproval(tool, { issueId: key, body: body + ' And more.' })
    const mine = body.includes('REFUSED') ? other : await askApproval(tool, { issueId: key, body })
    if (process.env.FAKE_LINEAR_LOG) for (const [r, b] of [[other, body + ' And more.'], [mine, body]]) if (r.behavior === 'allow') appendFileSync(process.env.FAKE_LINEAR_LOG, JSON.stringify([key, b]) + '\n')
    return answer({ posted: mine.behavior === 'allow' && !body.includes('NO_ANSWER') })
  }
  if (text.startsWith('Draft a comment for the Linear ticket ')) {
    out({ type: 'result', subtype: 'success', is_error: false, result: 'A coupon now works once. The checkout tests pass.', session_id: sessionId, usage, num_turns: 1 })
    return
  }
  if (text.startsWith('Write a brief so that')) {
    out({ type: 'result', subtype: 'success', is_error: false, result: 'What the user wants\n- A receipt that adds up\n\nDecided\n- Money is stored in cents', session_id: sessionId, usage, num_turns: 1 })
    return
  }
  if (schema && JSON.parse(schema).properties?.body) {
    out({ type: 'result', subtype: 'success', is_error: false, result: '', structured_output: { name: 'week-in-three', description: 'Turn a week of notes into three lines.', body: '1. Ask for the notes.\n2. Write three lines.' }, session_id: sessionId, usage, num_turns: 1 })
    return
  }
  if (schema && JSON.parse(schema).properties?.problems) {
    const file = /^File: (\S+)/m.exec(text)?.[1]
    return answer({ problems: /^\+.*BUG/m.test(text) ? [{ file, line: 1, what: 'This is wrong.' + (text.includes('STUBBORN') ? '' : ` CODEX_FILE ${file}=fine`) }, { file: 'made-up.ts', line: 1, what: 'Not in the changes.' }] : [] })
  }
  if (schema && JSON.parse(schema).properties?.met) {
    out({ type: 'result', subtype: 'success', is_error: false, result: '', structured_output: text.includes('DOUBT') ? { met: false, missing: 'No test run in the record.' } : { met: true, missing: '' }, session_id: sessionId, usage, num_turns: 1 })
    return
  }
  if (schema && JSON.parse(schema).properties?.extras) {
    const extras = [...text.matchAll(/^\[(\d+)\] (\S*extra\S*)/gm)].map((m) => ({ n: Number(m[1]), why: `Adds ${m[2]}, which was not part of the request.` }))
    out({ type: 'result', subtype: 'success', is_error: false, result: '', structured_output: { extras: [...extras, { n: 999, why: 'Not there.' }] }, session_id: sessionId, usage, num_turns: 1 })
    return
  }
  if (schema && JSON.parse(schema).properties?.stops) {
    const files = [...text.matchAll(/^File: (\S+)/gm)].map((m) => m[1])
    const stops = files.slice(0, 3).map((file, i) => ({ file, line: i ? 999 : 1, say: `Stop ${i + 1}: this is the part that changes ${file}.` }))
    out({ type: 'result', subtype: 'success', is_error: false, result: '', structured_output: { stops: [...stops, { file: 'made-up.ts', line: 1, say: 'Not in the changes.' }] }, session_id: sessionId, usage, num_turns: 1 })
    return
  }
  if (text.startsWith('Show that a change to an app works')) {
    const url = /running at (\S+)/.exec(text)[1]
    const page = await browse(text.split('The change, as data:')[0].replaceAll('TRY[', 'WEB[').replaceAll('APP/', url))
    out({ type: 'result', subtype: 'success', is_error: false, result: '', structured_output: { works: text.includes('SHOW_BROKEN') ? 'no' : 'yes', summary: text.includes('SHOW_BROKEN') ? 'The total did not change.' : 'I pressed Add tax and the total went from 10.00 to 12.00.', captions: ['Total with tax'] }, session_id: sessionId, usage, num_turns: 1, page })
    return
  }
  if (schema) {
    out({ type: 'result', subtype: 'success', is_error: false, result: '', structured_output: JSON.parse(schema).properties?.verdict ? { verdict: text.includes('REJECT_BUILD') ? 'fail' : 'pass', reason: 'Reviewed worker evidence' } : plan(text), session_id: sessionId, usage, num_turns: 1 })
    return
  }
  if (text.includes('EXTRA_USAGE')) {
    out({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', resetsAt: Math.floor(Date.now() / 1000) + 3600, rateLimitType: 'five_hour', overageStatus: 'allowed', isUsingOverage: true } })
    out({ type: 'result', subtype: 'success', is_error: false, result: 'Paid with credits', session_id: sessionId, usage, num_turns: 1, total_cost_usd: 3 })
    return
  }
  let reply = `echo[${model}/${effort}]: ${text.slice(0, 60)}`
  if (text.includes('BLOCKED_STEP') && text.startsWith('Task:')) reply = 'RELAY_BLOCKED Missing required file'
  if (text.includes('WRITE_THEN_FAIL') && text.startsWith('Task:')) {
    out({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'w1', name: 'Edit', input: { file_path: 'example.ts' } }] } })
    out({ type: 'result', subtype: 'error_during_execution', is_error: true, result: 'ECONNRESET', session_id: sessionId, usage })
    return
  }
  if (text.includes('TABLE')) reply = '## Results\n\nDesign is ready.\nTests are pending.\n\n- Review the table\n- Run the sample\n\n| Aspect | Score |\n|---|---|\n| **Design** | 9/10 |\n| Tests | `8/10` |\n\n```ts\nconst x: number = 1\n```'
  if (text.includes('FAILSTEP') && model === 'sonnet') {
    out({ type: 'result', subtype: 'error_during_execution', is_error: true, result: 'tests failed', session_id: sessionId, usage, num_turns: 1 })
    return
  }
  const oracle = text.includes('You are the Oracle.')
  if ((oracle || text.includes('Rerun the identical')) && !text.includes('NO_CHECKS')) {
    out({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'test1', name: 'Bash', input: { command: 'npm test' } }] } })
    out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'test1', content: oracle ? 'Assertion failed' : 'Passed', is_error: oracle }] } })
  }
  if (text.includes('Goal: conflicting requirement')) reply = 'RELAY_DISPUTE clarify the return type'
  if (text.includes('LINKS:')) reply = 'Links:\n\n' + text.split('LINKS:')[1].trim().split(/\s+/).map((f, i) => `- [link ${i + 1}](${f})`).join('\n')
  if (text.includes('FILES:')) reply = 'Here are the files:\n\n' + text.split('FILES:')[1].trim().split(/\s+/).map((f) => '- `' + f + '`').join('\n')
  if (text.includes('CHECK_CONTEXT')) reply = JSON.stringify({ text, instructions: flag('--append-system-prompt'), images: content.length - 1, sessionId, forkAt: flag('--resume-session-at'), fork: args.includes('--fork-session') })
  // "EDIT_FILE name=content" writes in the working folder, like a real worker would. "@api/name" is a file in the project's other repository.
  const inRepo = (file) => file.startsWith('@') ? text.match(new RegExp(`^- ${file.slice(1).split('/')[0]}: (.+)$`, 'm'))[1] + '/' + file.split('/').slice(1).join('/') : process.cwd() + '/' + file
  const edits = [...asked.matchAll(/EDIT_FILE (\S+?)=(\S+)/g)]
  edits.forEach(([, file, body], i) => {
    writeFileSync(inRepo(file), body.replaceAll('_', '\n') + '\n')
    out({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'e' + i, name: 'Edit', input: { file_path: inRepo(file) } }] } })
    out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'e' + i, content: 'ok', is_error: false }] } })
  })
  // The same messages Claude Code 2.1.355 sends for its step list.
  const task = (id, name, input, content) => {
    out({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] } })
    out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content, is_error: false }] } })
  }
  const listed = text.includes('MAKE_STEPS')
  if (listed) {
    ;['Read the receipt page and the code that adds up the total', 'Fix the rounding', 'Run the checks'].forEach((subject, i) => task('s' + i, 'TaskCreate', { subject, description: subject }, `Task #${i + 1} created successfully: ${subject}`))
    task('u1', 'TaskUpdate', { taskId: '1', status: 'in_progress' }, 'Updated task #1 status')
    task('u2', 'TaskUpdate', { taskId: '1', status: 'completed' }, 'Updated task #1 status')
    task('u3', 'TaskUpdate', { taskId: '2', status: 'in_progress' }, 'Updated task #2 status')
  }
  const wait = /SLOW_(\d+)/.exec(text)
  if (text.startsWith('The finish line is not reached')) await new Promise((r) => setTimeout(r, Number(process.env.FAKE_ROUND_MS ?? 0)))
  if (wait) await new Promise((r) => setTimeout(r, Number(wait[1])))
  if (listed) {
    task('u4', 'TaskUpdate', { taskId: '2', status: 'completed' }, 'Updated task #2 status')
    task('u5', 'TaskUpdate', { taskId: '3', status: 'in_progress' }, 'Updated task #3 status')
    if (wait) await new Promise((r) => setTimeout(r, Number(wait[1])))
    task('u6', 'TaskUpdate', { taskId: '3', status: 'completed' }, 'Updated task #3 status')
  }
  if (/(^|Goal: )MAKE_ASK/.test(text)) reply = 'The card form is ready.\n\n<brief>\ndecided: Cards are checked before paying.\nyou: Should a saved card need its code again: always, or only on a new device?\n</brief>'
  else if (text.includes('EMPTY_BRIEF')) reply += '\n\n<brief>\ndecided: none\nopen: none\n</brief>'
  else if (text.includes('MAKE_EXAMPLE')) reply = 'The discount now leaves shipping out.\n\n<brief>\nexample: A 10% coupon on a 50.00 order with 10.00 shipping now gives 55.00. Before, it gave 54.00.\n</brief>'
  else if (text.includes('MAKE_BRIEF')) reply = 'Finished.\n\n<brief>\ndecided: Money is stored in cents.\nopen: The receipt page.\n</brief>'
  if (asked.includes('ASK_INPUT')) {
    const a = await askApproval('AskUserQuestion', { questions: [{ question: 'Which color?', options: [{ label: 'Blue' }, { label: 'Green' }] }] })
    reply += ' answer=' + (a.updatedInput?.answers['Which color?'] ?? 'skipped')
  }
  if (text.includes('ACTIVITY_TEST') || text.includes('Check the dashboard before release')) {
    const commands = ['git status', 'ls src', 'npm run typecheck', 'npm test', 'npm test -- dashboard', 'npm run build', 'git diff --stat']
    reply = '**The dashboard builds successfully.** One test still fails when the date range is empty.\n\nThe chart expects a start date before the user has picked one. I’d add an empty state and rerun the dashboard tests before release.'
    for (let i = 1; i <= 7; i++) {
      out({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't' + i, name: 'Bash', input: { command: commands[i - 1] } }] } })
      out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't' + i, content: i === 4 ? 'Expected an empty chart when no date is selected.' : 'Passed', is_error: i === 4 }] } })
    }
    await new Promise((r) => setTimeout(r, Number(/HOLD_(\d+)/.exec(text)?.[1] ?? 0)))
  }
  if (text.includes('MAKE_DRAWING')) reply = 'How a refund moves:\n\n```mermaid\nflowchart LR\n  A[Refund asked] --> B{Over 50?}\n  B -->|Yes| C[A person looks]\n  B -->|No| D[Paid back]\n  C --> D\n```\n\nThis one is not finished:\n\n```mermaid\nflowchart LR\n  A[[[ -->\n```'
  if (text.includes('SWAPPED')) out({ type: 'assistant', message: { id: 'sw', model: 'claude-haiku-4-5-20251001', content: [], usage: { input_tokens: 5, output_tokens: 5 } } })
  if (asked.includes('USE_BASH')) {
    out({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'rm -rf build' } }] }, session_id: sessionId, parent_tool_use_id: null })
    const answer = await askApproval('Bash', { command: 'rm -rf build' })
    reply += ` approval=${answer.behavior}`
    out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: answer.behavior === 'allow' ? 'done' : answer.message, is_error: answer.behavior !== 'allow' }] }, session_id: sessionId })
  }
  if (added.length) reply += ' +added: ' + added.join(' | ')
  const cmd = /RUN_CMD\[(.+?)\]/.exec(text)
  if (text.includes('API[')) reply = await useApis(text, JSON.parse(readFileSync(mcpPath, 'utf8')).mcpServers)
  if (text.includes('WEB[')) reply = (/REPLY\[([^]*?)\]END/.exec(text)?.[1] ?? '') + (text.includes('SHOW_PAGE') ? await browse(text) : (await browse(text), ''))
  reply ||= 'ok'
  // A finish line. Its own words choose the claim.
  if (text.includes('The user set a finish line for')) reply += `\n\n<goal>${text.includes('CLAIM_DONE') ? 'done: tests pass' : text.includes('CLAIM_STUCK') ? 'stuck: I need the staging password' : 'working: two tests fail'}</goal>`
  if (cmd) reply += ` ran=${(await askApproval('Bash', { command: cmd[1] })).behavior}`
  for (const part of reply.match(/[^]{1,10}/g)) out({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: part } }, session_id: sessionId, parent_tool_use_id: null })
  out({ type: 'assistant', uuid: randomUUID(), message: { ...(full ? { id: randomUUID(), model, usage: { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: full * 2000 } } : {}), content: [{ type: 'text', text: reply }] }, session_id: sessionId, parent_tool_use_id: null })
  out({ type: 'result', subtype: 'success', is_error: false, result: reply, session_id: sessionId, usage, ...(full ? { modelUsage: { [model]: { contextWindow: 200000 }, small: { contextWindow: 100 } } } : {}), total_cost_usd: 0.001, num_turns: 1, duration_ms: 5 })
  running = false
})
rl.on('close', () => process.exit(0))
