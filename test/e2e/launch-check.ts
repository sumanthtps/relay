/// <reference lib="dom" />
import { _electron as electron } from 'playwright'
import { join } from 'node:path'
const app = await electron.launch({ executablePath: process.env.APP!, env: { ...process.env, RELAY_DATA_DIR: process.env.DATA!, RELAY_USER_DATA: join(process.env.DATA!, 'ud') } })
const w = await app.firstWindow()
await w.setViewportSize({ width: 1440, height: 900 })
await w.waitForTimeout(4000)
console.log('header:', (await w.locator('main header').first().innerText().catch(() => '')).replace(/\n/g, ' | '))
await w.screenshot({ path: process.env.OUT! })
await app.close()
