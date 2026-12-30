import type { RelayApi } from '../main/api'

type Api = {
  [K in keyof RelayApi]: (...args: Parameters<RelayApi[K]>) => Promise<Awaited<ReturnType<RelayApi[K]>>>
}

declare global {
  interface Window {
    relay: {
      call<K extends keyof RelayApi>(name: K, ...args: Parameters<RelayApi[K]>): Promise<Awaited<ReturnType<RelayApi[K]>>>
      on(fn: (msg: { type: string; data: any }) => void): () => void
      platform: string
      pathForFile(f: File): string
      drag(paths: string[]): void
    }
  }
}

export type { Api }
