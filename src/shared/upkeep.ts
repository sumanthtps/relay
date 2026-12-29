const COMMON = [
  'You are in a copy of the project. Do the work here, and leave the changes in the files. Do not commit, push, publish or open a pull request.',
  'Never weaken, skip or delete a test to get there.'
]
const PACKAGES = [
  'The packages are not installed in this copy yet. Install them here first, with the package manager the project already uses, and keep its lock file up to date.',
  'Take small and medium updates together. Take a big version jump only when it closes a known security problem, or when its notes show nothing here needs to change.',
  'Leave out any version published in the last seven days, unless it closes a known security problem. A bad release is usually found by then.',
  'Then run the tests and the type check. When an update breaks something, fix the code if the fix is small. If not, put that package back and say why.',
  'End with a short list: what was updated from which version to which, what was left and why, and what you ran. Say that the packages need installing once after the merge.'
]
export const upkeepPrompt = (kind: 'changes' | 'packages', prompt: string): string => [prompt.trim(), [...COMMON, ...(kind === 'packages' ? PACKAGES : ['Run the tests that cover what you changed. End with what you changed and what you ran. If nothing needs changing, say so and change nothing.'])].map((l) => `- ${l}`).join('\n')].join('\n\n')
