import { describe, it, expect } from 'vitest'
import { cleanEnv, compareVersions } from '../src/core/env'

describe('cleanEnv', () => {
  it('removes API keys so nothing bills an API account', () => {
    const env = cleanEnv({ PATH: '/x', ANTHROPIC_API_KEY: 'a', OPENAI_API_KEY: 'b', CODEX_API_KEY: 'c', CLAUDECODE: '1', CLAUDE_CODE_ENTRYPOINT: 'cli', HOME: '/h' })
    expect(env.ANTHROPIC_API_KEY).toBeUndefined()
    expect(env.OPENAI_API_KEY).toBeUndefined()
    expect(env.CODEX_API_KEY).toBeUndefined()
    expect(env.CLAUDECODE).toBeUndefined()
    expect(env.CLAUDE_CODE_ENTRYPOINT).toBeUndefined()
    expect(env.HOME).toBe('/h')
    expect(env.PATH!.startsWith('/x')).toBe(true)
    expect(env.PATH).toContain('.local/bin')
  })
})

describe('compareVersions', () => {
  it('orders semver', () => {
    expect(compareVersions('2.1.345', '2.1.300')).toBeGreaterThan(0)
    expect(compareVersions('0.170.0', '0.174.0')).toBeLessThan(0)
    expect(compareVersions('1.0', '1.0.0')).toBe(0)
  })
})
