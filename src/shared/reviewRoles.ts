// Small models drop real problems when they check findings, so a stronger reviewer steps in when there is one.
export function checkerOf<T extends { model: string }>(chosen: T, reviewers: T[], tierOf: (model: string) => string | null | undefined): T {
  if (tierOf(chosen.model) !== 'light') return chosen
  return reviewers.find((r) => { const tier = tierOf(r.model); return tier !== null && tier !== 'light' }) ?? chosen
}
