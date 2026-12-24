import { expect, it } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { RelayDb } from '../src/core/db'
import { DiaStore } from '../src/core/dia/store'

it('reads a to-do or meeting that was saved without its text', () => {
  const db = new RelayDb(join(mkdtempSync(join(tmpdir(), 'blank-')), 'relay.db')), store = new DiaStore(db)
  store.put('items', { id: 'a', title: 'Gmail', at: 1, first: 1, status: 'open' } as any)
  store.put('meetings', { id: 'm', title: 'Sync', source: 'Manual', at: 1, start: 1, end: 2 } as any)
  expect(store.get('items', 'a')).toMatchObject({ title: 'Gmail', url: '', detail: '', source: 'Manual' })
  expect(store.all('items')[0].detail).toBe('')
  expect(store.all('meetings')[0]).toMatchObject({ url: '', detail: '', notes: '' })
  db.close()
})
