const { execFileSync } = require('node:child_process')
const { join } = require('node:path')

const NAME = 'Thunder Local Signing'

exports.default = async function signLocal(context) {
  if (context.electronPlatformName !== 'darwin') return
  let list = ''
  try { list = execFileSync('security', ['find-identity', '-p', 'codesigning'], { encoding: 'utf8' }) } catch { return }
  const line = list.split('\n').find((l) => l.includes(`"${NAME}"`))
  if (!line) { console.log(`  • ${NAME} not found, keeping ad-hoc signature`); return }
  const hash = line.trim().split(/\s+/)[1]
  const app = join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`)
  execFileSync('codesign', ['--force', '--deep', '--sign', hash, app], { stdio: 'inherit' })
  console.log(`  • signed with ${NAME} so macOS keeps permissions across builds`)
}
