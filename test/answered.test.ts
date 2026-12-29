import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, it } from 'vitest'
import { wantsPicture } from '../src/shared/pictures'
import { isNewer, latestVersion } from '../src/core/updates'
import { answeredLine, answeredTip, claudeAnswered, nameOf } from '../src/shared/answered'

const same = (x: string) => x
it('says nothing when Claude answered with the model asked for', () => {
  const a = claudeAnswered('sonnet', 'claude-sonnet-5-5[1m]', ['claude-sonnet-5-5', '<synthetic>', null])!
  expect(a).toEqual({ model: 'claude-sonnet-5-5' })
  expect(answeredLine(a, 'claude', same)).toBeNull()
  expect(answeredTip(a, 'claude')).toBe('Claude reports claude-sonnet-5-5.')
  expect(claudeAnswered('claude-opus-5-5', 'claude-opus-5-5-20260901', ['claude-opus-5-5'])).toEqual({ model: 'claude-opus-5-5' })
  expect(claudeAnswered('sonnet', 'sonnet', [])).toBeUndefined()
})
it('names another model, from the start or part way', () => {
  expect(answeredLine(claudeAnswered('sonnet', 'claude-sonnet-5-5', ['claude-sonnet-5-5', 'claude-haiku-4-5-20251001'])!, 'claude', (x) => x === 'sonnet' ? 'Sonnet 5.5' : x)).toBe('Claude says Haiku 4.5 answered, not Sonnet 5.5.')
  expect(claudeAnswered('opus', 'claude-sonnet-5-5', ['claude-sonnet-5-5'])).toEqual({ model: 'claude-sonnet-5-5', not: 'opus' })
})
it('words a Codex notice as its own report, and never promises the rest', () => {
  expect(answeredLine({ model: 'b', not: 'a', why: 'highRiskCyberActivity' }, 'codex', same)).toBe('Codex says b answered, not a, because the request looked like risky security work.')
  expect(answeredLine({ model: 'b', not: 'a', why: 'something new' }, 'codex', same)).toBe('Codex says b answered, not a.')
  expect(answeredTip(undefined, 'codex')).toContain('does not always say')
  expect(nameOf('claude-opus-5', same)).toBe('Opus 5')
})
it('compares versions and builds its own address', async () => {
  expect([isNewer('v0.10.0', '0.9.9'), isNewer('0.4.1', '0.4.1'), isNewer('0.4.0', '0.4.1'), isNewer('1.0.0-beta', '0.1.0')]).toEqual([true, false, false, false])
  let status = 200
  const server = createServer((_q, r) => { r.statusCode = status; r.end(JSON.stringify({ tag_name: 'v9.0.0', html_url: 'https://evil.example' })) })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  expect(await latestVersion('0.4.1', url)).toEqual({ version: '9.0.0', url: 'https://github.com/sumanthtps/relay/releases/tag/v9.0.0' })
  status = 404; expect(await latestVersion('0.4.1', url)).toBeNull()
  status = 403; await expect(latestVersion('0.4.1', url)).rejects.toThrow('busy')
  server.close()
})
it('offers a picture only for pictures', () => {
  expect(['Draw a logo for a tea shop', 'please make me an image of a cat', 'Create a poster for the fair'].map(wantsPicture)).toEqual([true, true, true])
  expect(['Draw a flowchart of the login', 'Make the image upload faster', 'Create an image viewer in React', 'What is in this picture?', 'Fix the logo'].map(wantsPicture)).toEqual([false, false, false, false, false])
})
