import { parentPort } from 'node:worker_threads'
import { scanArtifacts } from '../core/artifacts'
parentPort!.on('message', (msg: { home: string; documents: boolean }) => {
  void scanArtifacts(msg.home, (n, total) => parentPort!.postMessage({ progress: { n, total } }), msg.documents)
    .then((result) => parentPort!.postMessage({ result }))
    .catch((e) => parentPort!.postMessage({ error: e.message }))
})
