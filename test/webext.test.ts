import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import { openCrx, unpack, unzip } from '../src/core/crx'
import { runWebTool, type WebDeps, type WebHost } from '../src/core/web'
import { accessOf, covers, EVERY, newer, storeId, wider } from '../src/shared/webext'
import { crx, signer, zip } from './helpers-crx'

const by = signer()
const files = { 'manifest.json': '\uFEFF{"manifest_version":3,"name":"A","version":"1"}', 'js/a.js': '1' }

describe('packages', () => {
  test('a signed package unpacks and keeps its id', () => {
    const dir = join(mkdtempSync(join(tmpdir(), 'crx-')), 'x')
    unpack(crx(files, by), by.id, dir, false)
    expect(readFileSync(join(dir, 'js/a.js'), 'utf8')).toBe('1')
    expect(JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')).key).toBe(by.key.toString('base64'))
  })
  test('a changed, swapped or home-made package is refused', () => {
    const good = crx(files, by)
    const changed = Buffer.from(good)
    changed[changed.length - 60]! ^= 1
    expect(() => openCrx(changed, by.id, false)).toThrow(/signature/)
    expect(() => openCrx(good, signer().id, false)).toThrow(/not the extension/)
    expect(() => openCrx(good, by.id)).toThrow(/not signed by the Chrome Web Store/)
    expect(() => openCrx(Buffer.from('<html>nothing here</html>'), by.id)).toThrow(/not a Chrome extension/)
  })
  test('no file lands outside the folder', () => {
    const dir = join(mkdtempSync(join(tmpdir(), 'crx-')), 'x')
    for (const name of ['../evil', '/etc/evil', 'a/../../evil', 'a\\..\\evil']) expect(() => unpack(crx({ ...files, [name]: 'x' }, by), by.id, dir, false)).toThrow(/outside/)
    expect(() => unzip(zip({ link: '/etc' }, 0o120777))).toThrow(/outside/)
    expect(existsSync(dir)).toBe(false)
  })
})

describe('what one asks for', () => {
  test('every site, some sites, and none', () => {
    expect(accessOf({ host_permissions: ['*://*/*'], permissions: ['cookies', 'webRequest', 'sidePanel'] })).toEqual({ sites: [EVERY], can: ['see', 'cookies', 'net'], wont: ['Side panel'], never: '' })
    expect(accessOf({ manifest_version: 2, permissions: ['tabs', 'https://*.b.com/*'], content_scripts: [{ matches: ['https://a.com/x*'] }] })).toMatchObject({ sites: ['a.com', 'b.com'], can: ['see'] })
    expect(accessOf({ permissions: ['activeTab'] })).toMatchObject({ sites: [], can: ['press'], wont: ['Changing a page only when you press it'] })
  })
  test('a VPN is refused, because it would only look as if it worked', () => {
    expect(accessOf({ permissions: ['proxy'] }).never).toMatch(/would not protect you/)
    expect(accessOf({ theme: {} }).never).toMatch(/Themes/)
  })
  test('an update that asks for more is noticed', () => {
    const a = accessOf({ host_permissions: ['https://*.b.com/*'] })
    expect(wider(a, accessOf({ host_permissions: ['https://mail.b.com/*'] }))).toBe(false)
    expect(wider(a, accessOf({ host_permissions: ['https://evilb.com/*'] }))).toBe(true)
    expect(wider(a, accessOf({ host_permissions: ['https://*.b.com/*'], permissions: ['nativeMessaging'] }))).toBe(true)
    expect(wider(accessOf({ host_permissions: [EVERY] }), a)).toBe(false)
  })
  test('match patterns', () => {
    expect(covers('*://*.a.com/*', 'https://x.a.com/y')).toBe(true)
    expect(covers('*://*.a.com/*', 'https://nota.com/')).toBe(false)
    expect(covers('https://a.com/*', 'http://a.com/')).toBe(false)
    expect(covers('http://a.com:81/*', 'http://a.com/')).toBe(false)
    expect(covers(EVERY, 'file:///etc/hosts')).toBe(false)
  })
  test('versions and store addresses', () => {
    expect([newer('1.10', '1.9'), newer('1.0', '1'), newer('2', '10')]).toEqual([true, false, false])
    expect(storeId(`https://chromewebstore.google.com/detail/dark-reader/${by.id}?hl=en`)).toBe(by.id)
    expect(storeId(`https://chromewebstore.google.com.evil.test/detail/x/${by.id}`)).toBe(null)
  })
})

test('Claude and Codex cannot read an extension’s own page', async () => {
  let read = 0
  const url = `chrome-extension://${by.id}/vault.html`
  const host = { current: () => 1, where: async () => ({ url, guest: false, signedIn: false }), read: async () => { read++; return {} }, tabs: () => [{ tab: 1, url, title: 'My vault', guest: false, signedIn: false, active: true }] } as unknown as WebHost
  const deps = { host: () => host, site: () => ({ access: 'use', signIn: true }), setSite() {}, step() {} } as unknown as WebDeps
  const ctx = { sessionId: 's', permMode: 'full' } as never
  const run = (tool: 'read_page' | 'look' | 'control', args = {}) => runWebTool(deps, ctx, tool, args, new AbortController().signal)
  for (const r of [await run('read_page'), await run('look'), await run('control', { do: 'script', text: '1' })]) expect(r.text).toMatch(/theirs alone/)
  expect((await run('control', { do: 'tabs' })).text).toBe('No tabs are open.')
  expect(read).toBe(0)
})
