import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Relay } from '../src/core/relay'
const dir = mkdtempSync(join(tmpdir(), 'probe-'))
const proj = mkdtempSync(join(tmpdir(), 'probe-proj-'))
writeFileSync(join(proj, 'a.js'), 'export const add = (a, b) => a - b\n')
writeFileSync(join(proj, 'package.json'), '{"name":"p","type":"module","scripts":{"test":"node -e \\"import(\'./a.js\').then(m=>process.exit(m.add(1,2)===3?0:1))\\""}}')
const relay = new Relay(dir)
await relay.init()
for (const [engine, model] of [['claude', 'haiku'], ['codex', 'gpt-6-luna']] as const) {
  for (const mode of (process.argv[2] ?? 'auto').split(',') as any[]) {
    const s = relay.createSession({ projectId: null, mode: 'off', model, effort: 'low' })
    relay.updateSession(s.id, { permMode: mode })
    relay.db.kvSet(`cwd:session:${s.id}`, proj)
    const asked: string[] = []
    const h = (r: any) => { asked.push(r.summary); relay.resolveApproval(r.id, 'allow_once') }
    relay.on('approval', h)
    await relay.send(s.id, 'Look around this folder (list files, read a.js, search for "add"), make a todo list, fix the bug in a.js so add returns the sum, run npm test, check git status, then reply done.')
    relay.off('approval', h)
    console.log(engine, mode, 'ASKED', asked.length, JSON.stringify(asked))
  }
}
await relay.shutdown()
