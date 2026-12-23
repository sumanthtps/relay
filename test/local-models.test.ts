import { afterEach, describe, expect, it, vi } from 'vitest'
import { chatLocal, findModelOnline, installedModels, pullModel } from '../src/core/localModels'
import { checkLocal } from '../src/core/reviewLocal'
import { localModelsApi, memoryUsed } from '../src/main/localModels'
import { GiB, localInputChars, memoryNeed, modelFit, suggestions } from '../src/shared/localModels'

const name = 'qwen2.5-coder:7b'
const local = { name, size: 4.7e9 }
const response = (records: object[]) => new Response(records.map((r) => JSON.stringify(r)).join('\n'))
const signal = () => AbortSignal.timeout(1000)
const turns = [{ role: 'user', content: 'Draft a test' }] as const

afterEach(() => vi.unstubAllGlobals())

describe('Ollama integration', () => {
  it('reports only installed local models and refuses cloud model execution', async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json({ models: [local, { name: 'sample:cloud', size: 1 }, { name: 'alias', size: 33, remote_host: 'example.com' }] }))
    vi.stubGlobal('fetch', fetch)
    expect(await installedModels()).toEqual([local])
    await expect(chatLocal('sample:cloud', [...turns], signal(), () => {})).rejects.toThrow('installed local model')
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('streams text and metrics to the caller and constrains the endpoint', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(Response.json({ models: [local] })).mockResolvedValueOnce(response([
      { message: { content: 'test ' } }, { message: { content: 'draft' } }, { done: true, eval_count: 24, eval_duration: 2e9 }
    ]))
    vi.stubGlobal('fetch', fetch)
    const chunks: string[] = []
    expect(await chatLocal(name, [...turns], signal(), (chunk) => chunks.push(chunk))).toMatchObject({ tokensPerSecond: 12 })
    expect(chunks.join('')).toBe('test draft')
    expect(fetch.mock.calls[1][0]).toBe('http://127.0.0.1:11434/api/chat')
    expect(fetch.mock.calls[1][1].redirect).toBe('error')
    expect(JSON.parse(fetch.mock.calls[1][1].body)).not.toHaveProperty('tools')
  })

  it('rejects incomplete and uninstalled chats, without fallback', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(Response.json({ models: [] }))
      .mockResolvedValueOnce(Response.json({ models: [local] }))
      .mockResolvedValueOnce(response([{ message: { content: 'partial' } }]))
    vi.stubGlobal('fetch', fetch)
    await expect(chatLocal(name, [...turns], signal(), () => {})).rejects.toThrow('not installed locally')
    await expect(chatLocal(name, [...turns], signal(), () => {})).rejects.toThrow('complete text answer')
    expect(fetch.mock.calls.every(([url]) => url.startsWith('http://127.0.0.1:11434/'))).toBe(true)
  })

  it('downloads only by a plain Ollama name, adds up the parts and needs Ollama to confirm', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(response([{ status: 'downloading' }]))
      .mockResolvedValueOnce(response([{ digest: 'a', total: 100, completed: 50 }, { digest: 'b', total: 20, completed: 20 }, { digest: 'a', total: 100, completed: 100 }, { status: 'success' }]))
    vi.stubGlobal('fetch', fetch)
    await expect(pullModel('https://example.com', signal(), () => {})).rejects.toThrow('look one up')
    await expect(pullModel('sample:cloud', signal(), () => {})).rejects.toThrow('look one up')
    await expect(pullModel(name, signal(), () => {})).rejects.toThrow('did not finish')
    const report = vi.fn()
    await pullModel(name, signal(), report)
    expect(report.mock.calls).toEqual([[50, 100], [70, 120], [120, 120]])
  })

  it('looks a model up on ollama.com by its name only', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(Response.json({ layers: [{ size: 8e9 }, { size: 1e6 }] }))
      .mockResolvedValueOnce(new Response('{}', { status: 404 })).mockResolvedValueOnce(Response.json({ layers: [{ size: 300 }] }))
    vi.stubGlobal('fetch', fetch)
    expect(await findModelOnline('ollama run Gemma4:12b')).toEqual({ name: 'gemma4:12b', bytes: 8001000000 })
    expect(fetch.mock.calls[0][0]).toBe('https://registry.ollama.ai/v2/library/gemma4/manifests/12b')
    await expect(findModelOnline('nothing')).rejects.toThrow('no model called nothing')
    await expect(findModelOnline('huge')).rejects.toThrow('cloud')
    for (const bad of ['../../x', 'a/b/c', 'http://evil.example/x', 'a b']) await expect(findModelOnline(bad)).rejects.toThrow('Type a name')
    expect(fetch).toHaveBeenCalledTimes(3)
  })

  it('sends how much to read, how long to stay loaded, and images only to a model that sees', async () => {
    const eyes = { ...local, name: 'eyes:9b', capabilities: ['completion', 'vision', 'thinking'] }
    const fetch = vi.fn(async (url: string, _options?: { body: string }) => url.endsWith('/tags') ? Response.json({ models: [local, eyes] }) : response([{ message: { content: 'ok' } }, { done: true }]))
    vi.stubGlobal('fetch', fetch)
    const ask = [{ role: 'user' as const, content: 'What is this?', images: ['aGk='] }]
    await expect(chatLocal(name, ask, signal(), () => {})).rejects.toThrow('text only')
    await chatLocal('eyes:9b', ask, signal(), () => {}, undefined, { ctx: 32768, keep: true, auto: true })
    const body = JSON.parse(fetch.mock.calls.at(-1)![1]!.body)
    expect(body).toMatchObject({ keep_alive: -1, think: false, options: { num_ctx: 32768 } })
    expect(body.messages[0].images).toEqual(['aGk='])
    expect(localInputChars(8192)).toBe(14000)
  })

  it('does not load a model that is set to load only on a press', async () => {
    const box = { loaded: [] as string[] }
    const fetch = vi.fn(async (url: string) => url.endsWith('/tags') ? Response.json({ models: [local] }) : url.endsWith('/ps') ? Response.json({ models: box.loaded.map((n) => ({ name: n, size: 1 })) }) : response([{ message: { content: 'ok' } }, { done: true }]))
    vi.stubGlobal('fetch', fetch)
    const byHand = { ctx: 8192, keep: false, auto: false }
    await expect(chatLocal(name, [...turns], signal(), () => {}, undefined, byHand)).rejects.toThrow('is not loaded')
    expect(fetch.mock.calls.some(([url]) => url.endsWith('/chat'))).toBe(false)
    box.loaded = [name]
    expect((await chatLocal(name, [...turns], signal(), () => {}, undefined, byHand)).text).toBe('ok')
  })

  it('works out what fits', () => {
    const ram = 24 * GiB
    expect(modelFit(memoryNeed(18e9), ram, 0)).toBe('big')
    expect(modelFit(memoryNeed(9e9), ram, 9 * GiB)).toBe('fits')
    expect(modelFit(memoryNeed(9e9), ram, 18 * GiB)).toBe('tight')
    expect(suggestions(ram, []).map((m) => m.name)).toEqual(['devstral-small-2:24b', 'gemma4:12b', 'qwen3.5:9b'])
    expect(suggestions(8 * GiB, ['qwen3.5:2b']).map((m) => m.name)).toEqual(['qwen3.5:4b'])
  })

  it('reads the memory in use from vm_stat', () => {
    const stat = 'Mach Virtual Memory Statistics: (page size of 16384 bytes)\nPages wired down:   20.\nPages purgeable:  5.\nAnonymous pages:   100.\nPages occupied by compressor:   10.\n'
    expect(memoryUsed(stat)).toBe(125 * 16384)
    expect(memoryUsed('nothing')).toBeNull()
  })

  it('counts a found bug only on the lines that hold it', async () => {
    const answers = [
      { findings: [{ line: 4, severity: 'high', title: 'Skips the first line', detail: 'The loop starts at 1.' }] },
      { findings: [{ line: 10, severity: 'low', title: 'Refund twice', detail: '' }] },
      { name: 'Priya Nair', cents: 4850, date: '2026-02-03' }
    ]
    vi.stubGlobal('fetch', vi.fn(async (url: string) => url.endsWith('/tags') ? Response.json({ models: [local] }) : response([{ message: { content: JSON.stringify(answers.shift()) } }, { done: true }])))
    const steps: boolean[][] = []
    expect((await checkLocal(name, { ctx: 8192, keep: false, auto: true }, signal(), (p) => steps.push(p))).passed).toEqual([true, false, true])
    expect(steps).toEqual([[true], [true, false], [true, false, true]])
  })
})

describe('Downloads', () => {
  it('carry on by themselves, pause, resume and stop', async () => {
    const bodies: ReadableStreamDefaultController[] = []
    vi.stubGlobal('fetch', vi.fn(async (_url: string, options: { signal: AbortSignal }) => new Response(new ReadableStream({
      start(c) { bodies.push(c); options.signal.addEventListener('abort', () => c.error(options.signal.reason)) }
    }))))
    const send = (o: object) => bodies.at(-1)!.enqueue(new TextEncoder().encode(JSON.stringify(o) + '\n'))
    const seen: any[] = []
    const api = localModelsApi({ emit: (_t, d) => seen.push(d), prefs: () => ({ ctx: 8192, keep: false, auto: true }), read: () => null, write: () => {}, removed: () => {} })
    await api.localPull(name, 100)
    await vi.waitFor(() => expect(bodies).toHaveLength(1))
    await expect(api.localPull('gemma4:12b')).rejects.toThrow('One download at a time')
    send({ digest: 'a', total: 100, completed: 40 })
    await vi.waitFor(() => expect(api.localDownload()).toMatchObject({ done: 40, total: 100, state: 'running' }))
    api.localPause()
    expect(api.localDownload()).toMatchObject({ done: 40, state: 'paused' })
    await api.localPull(name)
    await vi.waitFor(() => expect(bodies).toHaveLength(2))
    send({ digest: 'a', total: 100, completed: 60 })
    send({ error: 'no space left' })
    await vi.waitFor(() => expect(api.localDownload()).toMatchObject({ state: 'failed', error: 'no space left' }))
    await api.localPull(name)
    await vi.waitFor(() => expect(bodies).toHaveLength(3))
    send({ status: 'success' }); bodies.at(-1)!.close()
    await vi.waitFor(() => expect(api.localDownload()).toBeNull())
    expect(seen.at(-1)).toBeNull()
  })
})
