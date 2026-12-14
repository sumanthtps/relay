import { listClaudeSessions, listCodexSessions } from '../src/core/history'
import { CodexAppServer } from '../src/core/codex/engine'
const c = listClaudeSessions('/Users/sumanth/Content/Repos/learn-ai-ml')
console.log('claude', c.length, c.slice(0, 3).map((x) => x.title.slice(0, 50)))
const s = new CodexAppServer('codex')
const x = await listCodexSessions(s, null, 5)
console.log('codex', x.length, x.slice(0, 3).map((t) => t.title.slice(0, 50)))
await s.stop()
