import { readdir } from 'node:fs/promises'
import { join } from 'node:path'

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
