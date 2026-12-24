import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { DiaApp } from '../../shared/dia-light'

const run = promisify(execFile)
// macOS's own name for an app. It stays the same when the app is renamed or moved.
export const bundleId = (path: string): Promise<string> =>
  run('/usr/bin/plutil', ['-extract', 'CFBundleIdentifier', 'raw', '-o', '-', join(path, 'Contents/Info.plist')], { timeout: 5000 }).then((r) => r.stdout.trim(), () => '')

export async function installedApps(roots: string[]): Promise<(DiaApp & { path: string })[]> {
  const paths: string[] = []
  const scan = async (dir: string, deeper: boolean) => {
    for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      if (e.name.startsWith('.')) continue
      if (e.name.toLowerCase().endsWith('.app')) paths.push(join(dir, e.name))
      else if (deeper && e.isDirectory()) await scan(join(dir, e.name), false)
    }
  }
  for (const root of roots) await scan(root, true)
  const found = new Map<string, DiaApp & { path: string }>()
  const next = async () => {
    for (let path = paths.shift(); path; path = paths.shift()) {
      const id = await bundleId(path)
      if (id && !found.has(id)) found.set(id, { id, name: path.split('/').at(-1)!.slice(0, -4), path })
    }
  }
  await Promise.all(Array.from({ length: 12 }, next))
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name))
}

// Resolve a name to an installed bundle, never a URL, document, or shell command.
export async function findApplication(name: string, roots: string[]) {
  const aliases: Record<string, string> = {
    chrome: 'google chrome',
    code: 'visual studio code',
    vscode: 'visual studio code',
    settings: 'system settings'
  }
  const key = name
    .trim()
    .toLowerCase()
    .replace(/\.app$/, '')
  if (!key || key.length > 100 || /[/\\:\x00-\x1f]/.test(key)) return
  const wanted = Object.hasOwn(aliases, key) ? aliases[key] : key
  for (const root of roots) {
    const entries = await readdir(root, { withFileTypes: true }).catch(() => [])
    const app = entries.find((e) => e.isDirectory() && e.name.toLowerCase() === wanted + '.app')
    if (app) return join(root, app.name)
  }
}
