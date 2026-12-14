import { defineConfig } from 'vitest/config'
export default defineConfig({ test: { include: ['test/live/**/*.test.ts'], environment: 'node', testTimeout: 180000, hookTimeout: 60000, fileParallelism: false } })
