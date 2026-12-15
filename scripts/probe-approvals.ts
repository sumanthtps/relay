import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Relay } from '../src/core/relay'
const dir = mkdtempSync(join(tmpdir(), 'probe-'))
const proj = mkdtempSync(join(tmpdir(), 'probe-proj-'))
writeFileSync(join(proj, 'a.txt'), 'hello\n')
const relay = new Relay(dir)
await relay.init()
const p = relay.db.addProject(proj)
for (const [engine, model] of [['claude', 'haiku'], ['codex', 'gpt-6-luna']] as const) {
  for (const mode of (process.argv[2] ?? 'acceptEdits,auto').split(',') as any[]) {
    const s = relay.createSession({ projectId: null, mode: 'off', model, effort: 'low' })
    relay.updateSession(s.id, { permMode: mode })
    relay.db.kvSet(`cwd:session:${s.id}`, proj)
    const asked: string[] = []
    const h = (r: any) => { asked.push(r.summary); relay.resolveApproval(r.id, 'allow_once') }
    relay.on('approval', h)
    await relay.send(s.id, 'Do these with tools, one by one: 1) list files here with ls, 2) read a.txt, 3) create b.txt containing "x", 4) run `npm --version`, 5) run `git init`. Then reply done.')
    relay.off('approval', h)
    console.log(engine, mode, 'ASKED', asked.length, JSON.stringify(asked))
  }
}
await relay.shutdown()
