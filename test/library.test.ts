import { expandPrompt } from '../src/core/extensions'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { createExtension } from '../src/core/authoring'
import { mergeArtifacts } from '../src/core/artifacts'
import { artifactProject, artifactType, suggested } from '../src/shared/artifacts'
import type { ArtifactItem } from '../src/shared/types'

const file: ArtifactItem = { id: '1', engine: 'claude', path: '/src/app/src/test.ts', sessionId: 'chat', sessionTitle: 'Test', kind: 'file', at: 1, diff: null }

it('categorizes files independently of provider and scopes by the nearest project', () => {
  const projects = ['/src', '/src/app', '/src/app/s'].map((path) => ({ path, name: path, id: path, pinned: false, createdAt: 0 }))
  expect(artifactProject(file, projects)?.path).toBe('/src/app')
  expect(artifactProject({ ...file, projectId: '/src' }, projects)?.path).toBe('/src')
  expect(['notes.MD', 'talk.key', 'list.CSV', 'chart.png', 'page.HTML', 'a.tsx'].map(artifactType)).toEqual(['Pages', 'Slides', 'Sheets', 'Images', 'Sites', 'Code'])
  expect(suggested(file)).toBe(false)
  expect(suggested({ ...file, imported: true })).toBe(true)
  expect(suggested({ ...file, path: 'node_modules/example/README.md' })).toBe(false)
})

it('keeps a Claude import once and preserves the Relay shortcut and Codex version', () => {
  const items = [file, { ...file, at: 3, native: true, id: 'later' }, { ...file, engine: 'codex' as const, at: 4, id: 'other' }]
  const result = mergeArtifacts(items, [{ path: file.path, at: 5 }])
  expect(result).toHaveLength(2)
  expect(result[0]).toMatchObject({ id: '1', imported: true, at: 5 })
  expect(result[1].engine).toBe('codex')
})

it('creates provider-native skills and commands without overwriting or escaping the target', () => {
  const home = mkdtempSync(join(tmpdir(), 'relay-author-'))
  const draft = { name: 'make-report', description: 'Prepare a "weekly" report', body: 'Check the totals.', engine: 'codex', kind: 'skill' } as const
  try {
    const saved = createExtension(draft, home)
    expect(saved.file).toBe(join(home, '.codex/skills/make-report/SKILL.md'))
    expect(readFileSync(saved.file, 'utf8')).toContain(JSON.stringify(draft.description))
    expect(() => createExtension(draft, home)).toThrow(/already/)
    expect(() => createExtension({ ...draft, name: '../escape' }, home)).toThrow()
    expect(createExtension({ ...draft, engine: 'claude', kind: 'command' }, home).invoke).toBe('/make-report')
    expect(() => createExtension({ ...draft, engine: 'claude' }, home)).toThrow(/already/)
    expect(createExtension({ ...draft, kind: 'command' }, home).invoke).toBe('/prompts:make-report')
    expect(expandPrompt('make-report', 'This week', home)).toBe('Check the totals.\n\nThis week')
    expect(() => expandPrompt('../x', '', home)).toThrow()
  } finally { rmSync(home, { recursive: true, force: true }) }
})
