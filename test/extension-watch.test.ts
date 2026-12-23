import { expect, it } from 'vitest'
import { isExtensionChange } from '../src/core/extensions'

it('ignores the files Claude rewrites whenever it starts', () => {
  for (const f of ['store/cc-plugin-agents-md_builtin.json', 'store/a.json.lock', 'store/a.json.tmp.205480e6', 'installed_plugins.json.lock']) expect(isExtensionChange(f)).toBe(false)
})
it('still notices real changes', () => {
  for (const f of ['installed_plugins.json', 'my-skill/SKILL.md', 'cache/tools/plugin/commands/store.md', 'app-store/SKILL.md', null]) expect(isExtensionChange(f)).toBe(true)
})
