import { describe, it, expect } from 'vitest'
import { PassThrough } from 'node:stream'
import { JsonRpcConnection } from '../src/core/jsonrpc'

function pair() {
  const toClient = new PassThrough()
  const fromClient = new PassThrough()
  const conn = new JsonRpcConnection(toClient, fromClient)
  const sent: any[] = []
  fromClient.on('data', (d) => String(d).split('\n').filter(Boolean).forEach((l) => sent.push(JSON.parse(l))))
  return { conn, sent, reply: (o: any) => toClient.write(JSON.stringify(o) + '\n') }
}

describe('JsonRpcConnection', () => {
  it('matches responses to requests across split chunks', async () => {
    const toClient = new PassThrough()
    const fromClient = new PassThrough()
    const conn = new JsonRpcConnection(toClient, fromClient)
    const p = conn.request('model/list', { limit: 1 })
    const line = JSON.stringify({ id: 99, result: 'ignored' }) + '\n' + JSON.stringify({ id: 1, result: { data: [] } }) + '\n'
    toClient.write(line.slice(0, 7))
    toClient.write(line.slice(7))
    await expect(p).resolves.toEqual({ data: [] })
  })
  it('rejects on error responses', async () => {
    const { conn, reply } = pair()
    const p = conn.request('x')
    reply({ id: 1, error: { code: -1, message: 'nope' } })
    await expect(p).rejects.toThrow('x: nope')
  })
  it('emits notifications and answers server requests', async () => {
    const { conn, sent, reply } = pair()
    const notes: any[] = []
    conn.on('notification', (m, p) => notes.push([m, p]))
    conn.requestHandler = async (method) => ({ decision: method === 'item/commandExecution/requestApproval' ? 'decline' : 'accept' })
    reply({ method: 'turn/started', params: { a: 1 } })
    reply({ id: 'srv-1', method: 'item/commandExecution/requestApproval', params: {} })
    await new Promise((r) => setTimeout(r, 10))
    expect(notes).toEqual([['turn/started', { a: 1 }]])
    expect(sent.find((m) => m.id === 'srv-1')).toEqual({ id: 'srv-1', result: { decision: 'decline' } })
  })
  it('times out', async () => {
    const { conn } = pair()
    await expect(conn.request('slow', {}, 20)).rejects.toThrow('timed out')
  })
})
