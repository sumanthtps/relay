import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const workflow = readFileSync(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8')
const shell = workflow.slice(workflow.lastIndexOf('        run: |\n') + '        run: |\n'.length).split('\n').map((line) => line.replace(/^ {10}/, '')).join('\n')
const wrapper = [
  'gh() {',
  '  if [[ "$1" == api && "$2" == */git/ref/tags/* ]]; then',
  '    case "$MODE" in',
  '      missing) return 1 ;;',
  '      moved) echo "commit bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" ;;',
  '      annotated) echo "tag cccccccccccccccccccccccccccccccccccccccc" ;;',
  '      *) echo "commit $BUILT_SHA" ;;',
  '    esac',
  '  elif [[ "$1" == api && "$2" == */git/tags/* ]]; then',
  '    echo "commit $BUILT_SHA"',
  '  elif [[ "$*" == "release view "* ]]; then',
  '    return 1',
  '  else',
  '    echo "MOCK WRITE: $*"',
  '  fi',
  '}'
].join('\n')

function run(mode: string, refType = 'tag', name = 'v0.4.1') {
  return spawnSync('bash', ['-c', wrapper + '\n' + shell], {
    encoding: 'utf8',
    env: { ...process.env, GITHUB_REF_TYPE:refType, GITHUB_REF_NAME:name, GITHUB_REPOSITORY:'synthetic/repo', BUILT_SHA:'a'.repeat(40), MODE:mode }
  })
}

describe('release workflow publication guard', () => {
  it('never sends a publishing command for branch or invalid tag refs', () => {
    for (const result of [run('plain', 'branch', 'main'), run('plain','tag','main')]) {
      expect(result.status).not.toBe(0)
      expect(result.stdout).not.toContain('MOCK WRITE')
    }
  })
  it('rejects missing and moved tags without writing', () => {
    for (const mode of ['missing','moved']) {
      const result = run(mode)
      expect(result.status).not.toBe(0)
      expect(result.stdout).not.toContain('MOCK WRITE')
    }
  })
  it('requires an existing lightweight or annotated tag at the built revision', () => {
    for (const mode of ['plain','annotated']) {
      const result = run(mode)
      expect(result.status).toBe(0)
      expect(result.stdout).toContain('release create v0.4.1')
      expect(result.stdout).toContain('--verify-tag')
      expect(result.stdout).toContain('release upload v0.4.1')
      expect(result.stdout).not.toContain('--clobber')
    }
  })
})
