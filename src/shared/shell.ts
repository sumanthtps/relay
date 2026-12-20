export function unwrapShell(cmd: string): string {
  const m = cmd.trim().match(/^(?:\/bin\/|\/usr\/bin\/)?(?:zsh|bash|sh)\s+-l?c\s+(['"])([\s\S]*)\1$/)
  if (!m) return cmd.trim()
  return m[1] === "'" ? m[2].replace(/'"'"'/g, "'") : m[2].replace(/\\"/g, '"')
}
