import type { ArtifactItem, Project } from './types'

export const artifactFilters = ['Suggested', 'All', 'Pages', 'Slides', 'Sheets', 'Images', 'Sites'] as const
export type ArtifactFilter = typeof artifactFilters[number]

export function artifactType(path: string) {
  if (/\.(md|mdx|markdown|txt|pdf|docx?|rtf|pages|odt)$/i.test(path)) return 'Pages'
  if (/\.(pptx?|key|odp)$/i.test(path)) return 'Slides'
  if (/\.(csv|xls[xmb]?|tsv|numbers|ods)$/i.test(path)) return 'Sheets'
  if (/\.(png|jpe?g|gif|webp|svg|ico|avif|bmp|tiff?|heic)$/i.test(path)) return 'Images'
  if (/\.(html?|xhtml)$/i.test(path)) return 'Sites'
  if (/\.(mp4|m4v|mov|webm|ogv)$/i.test(path)) return 'Video'
  if (/\.(mp3|m4a|aac|wav|ogg|oga|flac|opus)$/i.test(path)) return 'Audio'
  if (/\.(tsx?|jsx?|mjs|cjs|py|go|rs|java|rb|swift|kt|c|h|cpp|hpp|cs|php|sh|zsh|sql|css|scss|vue|svelte|ya?ml|toml|ini|lua|r|json|ipynb|diff|patch)$/i.test(path)) return 'Code'
  return 'File'
}

export function suggested(item: ArtifactItem) {
  if (item.imported) return true
  const type = artifactType(item.path)
  return type !== 'Code' && type !== 'File' && !/(^|\/)(node_modules|\.git|\.cache|\.claude|\.codex\/skills)\/|\/\.[^/]+$/i.test(item.path)
}

export function artifactProject(item: ArtifactItem, projects: Project[]) {
  if (item.projectId) return projects.find((p) => p.id === item.projectId)
  // Native transcripts and exported files have no Relay project ID. Prefer the nearest root.
  let match: Project | undefined
  for (const project of projects) {
    if ((!match || project.path.length > match.path.length) && item.path.startsWith(project.path.replace(/\/$/, '') + '/')) match = project
  }
  return match
}
