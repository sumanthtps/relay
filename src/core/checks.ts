import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import type { CheckCommand, CheckKind } from '../shared/checks'

const NAMES: [CheckKind, string[]][] = [
  ['format', ['format', 'fmt', 'prettier']],
  ['lint', ['lint', 'eslint']],
  ['types', ['typecheck', 'type-check', 'check-types', 'types', 'tsc']],
  ['test', ['test', 'tests']]
]

const read = (path: string): string => { try { return readFileSync(path, 'utf8') } catch { return '' } }

// The commands a project already has for its own code. Nothing is run here.
export function findChecks(folder: string): CheckCommand[] {
  const at = (name: string) => join(folder, name)
  const has = (name: string) => existsSync(at(name))
  const found = new Map<CheckKind, string>()
  const add = (kind: CheckKind, command: string) => { if (!found.has(kind)) found.set(kind, command) }

  let scripts: Record<string, unknown> = {}
  try { scripts = JSON.parse(read(at('package.json')) || '{}').scripts ?? {} } catch { /* A broken package.json has no commands to offer. */ }
  const runner = has('pnpm-lock.yaml') ? 'pnpm' : has('yarn.lock') ? 'yarn' : has('bun.lock') || has('bun.lockb') ? 'bun' : 'npm'
  for (const [kind, names] of NAMES) for (const name of names) {
    const script = scripts[name]
    if (typeof script !== 'string' || /no test specified/.test(script) || /--watch(?!All=false|=false)|\bwatch\b/.test(script)) continue
    // A format script that only looks changes nothing.
    if (kind === 'format' && /--check\b|--list-different\b/.test(script)) continue
    add(kind, `${runner} run ${name}`)
  }

  const python = read(at('pyproject.toml'))
  if (python || has('setup.py') || has('requirements.txt')) {
    const tool = (name: string) => ['.venv', 'venv'].map((v) => `${v}/bin/${name}`).find(has) ?? name
    if (has('ruff.toml') || has('.ruff.toml') || /\[tool\.ruff/.test(python)) { add('format', `${tool('ruff')} format .`); add('lint', `${tool('ruff')} check .`) }
    else if (/\[tool\.black/.test(python)) add('format', `${tool('black')} .`)
    if (has('mypy.ini') || /\[tool\.mypy/.test(python)) add('types', `${tool('mypy')} .`)
    if (has('pytest.ini') || has('conftest.py') || /pytest/.test(python + read(at('requirements.txt')))) add('test', tool('pytest'))
  }
  if (has('Cargo.toml')) { add('format', 'cargo fmt'); add('lint', 'cargo clippy -- -D warnings'); add('test', 'cargo test') }
  if (has('go.mod')) { add('format', 'gofmt -w .'); add('lint', 'go vet ./...'); add('test', 'go test ./...') }
  if (has('Package.swift')) add('test', 'swift test')
  const make = read(at('Makefile'))
  for (const [kind, names] of NAMES) for (const name of names) if (new RegExp(`^${name}\\s*:(?!=)`, 'm').test(make)) add(kind, `make ${name}`)

  return NAMES.flatMap(([kind]) => found.has(kind) ? [{ kind, command: found.get(kind)! }] : [])
}

export const plainOutput = (text: string): string => stripVTControlCharacters(text).replace(/\r/g, '').trim()

// Two runs of one failure differ only in times, counts and folders.
export const sameFailure = (a: string, b: string): boolean => {
  const flat = (t: string) => plainOutput(t).replace(/(?:\/[\w.@+-]+)+\//g, '').replace(/[\d.]+\s*(?:ms|s|seconds?)?\b/g, '').replace(/\s+/g, ' ')
  return flat(a) === flat(b)
}
