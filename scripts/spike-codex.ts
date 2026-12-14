import { CodexAppServer, codexLimitWindows } from '../src/core/codex/engine'
const s = new CodexAppServer('codex')
s.on('notification', (m: string, p: any) => { if (m === 'item/agentMessage/delta') process.stdout.write(p.delta); else console.log('N', m, JSON.stringify(p).slice(0, 300)) })
s.serverRequestHandler = async (r) => { console.log('SERVER REQ', r.method, JSON.stringify(r.params).slice(0,300)); return { decision: 'decline' } }
const acct = await s.readAccount(); console.log('ACCOUNT', JSON.stringify(acct))
const models = await s.listModels(); console.log('MODELS', models.map(m => `${m.id}|${m.displayName}|${m.defaultReasoningEffort}|${m.supportedReasoningEfforts.map((e:any)=>e.reasoningEffort ?? e).join('/')}|default=${m.isDefault}|img=${m.inputModalities}`).join('\n'))
const rl = await s.readRateLimits(); console.log('RL', JSON.stringify(codexLimitWindows(rl.rateLimits)), Object.keys(rl.rateLimitsByLimitId ?? {}))
if (process.argv.includes('--turn')) {
  const light = models.find(m => /luna|mini/i.test(m.id)) ?? models[0]
  const t = await s.startThread({ model: light.id, cwd: '/tmp', approvalPolicy: 'on-request', sandbox: 'read-only', ephemeral: true })
  console.log('THREAD', t.thread.id, t.model, t.reasoningEffort)
  const done = new Promise(r => s.on('notification', (m: string) => { if (m === 'turn/completed') r(null) }))
  await s.startTurn({ threadId: t.thread.id, input: [{ type: 'text', text: 'Reply with exactly: pong', text_elements: [] }], effort: 'low' })
  await done
}
await s.stop()
