// The page is named after whoever it works for: "Sumanth’s Assistant". Dia keeps her own name.
type Known = { callName?: string; name?: string } | null | undefined
export const assistantName = (chosen: string | undefined, profile?: Known) =>
  (chosen ?? '').trim().replace(/\s*(?:['’]s?)?\s+assistant$/i, '').trim() || profile?.callName?.trim() || profile?.name?.trim().split(/\s+/)[0] || ''
export function assistantTitle(chosen: string | undefined, profile?: Known) {
  const name = assistantName(chosen, profile)
  return name ? `${name}’s Assistant` : 'My Assistant'
}
