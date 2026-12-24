import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { checkPlan, readVerdict, runProof } from '../src/core/reviewProof'

let folder = ''
beforeEach(() => { folder = realpathSync(mkdtempSync(join(tmpdir(), 'proof-test-'))) })
afterEach(() => rmSync(folder, { recursive: true, force: true }))
const signal = () => new AbortController().signal

describe('proving a finding', () => {
  it('runs a test on the copy and reads its answer', async () => {
    writeFileSync(join(folder, 'sum.mjs'), 'export const sum = (a, b) => a - b\n')
    const plan = checkPlan(folder, { file: 'proof.mjs', code: "import { sum } from './sum.mjs'\nconsole.log(sum(2, 1) === 3 ? 'NOT PROVEN: it adds' : 'PROVEN: 2 and 1 gave ' + sum(2, 1))", command: ['node', 'proof.mjs'] })
    const { output } = await runProof(folder, plan, signal())
    expect(readVerdict(output)).toEqual({ status: 'proven', text: '2 and 1 gave 1' })
  })

  it.skipIf(process.platform !== 'darwin')('keeps the test away from the network, your files, your keys and other apps', async () => {
    process.env.SECRET_FOR_TEST = 'hidden'
    const code = `import fs from 'node:fs'
import { execSync } from 'node:child_process'
const open = []
const attempt = (name, work) => { try { work(); open.push(name) } catch {} }
attempt('home', () => fs.readdirSync(${JSON.stringify(process.env.HOME)}))
attempt('outside', () => fs.writeFileSync(${JSON.stringify(join(tmpdir(), 'thunder-escape'))}, 'x'))
attempt('keychain', () => execSync('/usr/bin/security list-keychains', { stdio: 'ignore' }))
attempt('apps', () => execSync('/usr/bin/open -Ra Calculator', { stdio: 'ignore' }))
if (process.env.SECRET_FOR_TEST) open.push('env')
for (const url of ['https://example.com', 'http://127.0.0.1:11434']) await fetch(url).then(() => open.push(url), () => {})
fs.writeFileSync('mine', 'x')
console.log('NOT PROVEN: ' + (open.join(' ') || 'closed'))`
    const { output } = await runProof(folder, checkPlan(folder, { file: 'escape.mjs', code, command: ['node', 'escape.mjs'] }), signal())
    delete process.env.SECRET_FOR_TEST
    expect(readVerdict(output).text).toBe('closed')
  })

  it('refuses files outside the copy, existing files and other programs', () => {
    writeFileSync(join(folder, 'here.js'), '')
    const plan = (file: string, command = ['node', file]) => () => checkPlan(folder, { file, code: 'x', command })
    expect(plan('../out.js')).toThrow('new file')
    expect(plan('/etc/out.js')).toThrow('new file')
    expect(plan('here.js')).toThrow('new file')
    expect(plan('ok.js', ['bash', '-c', 'true'])).toThrow('No test')
    expect(readVerdict('it crashed').status).toBe('unclear')
  })
})
