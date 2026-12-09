#!/usr/bin/env node
// oc-manager is now och (OpenCode Harbor). This file keeps the old command working: it runs och with the same arguments
// (och itself migrates an install made with the old names, see och-migration.mjs) and, after `start`, says that the
// command to use from now on is `och start`. Kept until 1.0.
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const args = process.argv.slice(2)
const r = spawnSync(process.execPath, [path.join(here, 'och.mjs'), ...args], { stdio: 'inherit', env: { ...process.env, OCH_VIA_OLD_COMMAND: '1' } })
if (args[0] === 'start' && r.status === 0) {
  const tty = process.stdout.isTTY
  const bold = (s) => (tty ? `\x1b[1m${s}\x1b[0m` : s), green = (s) => (tty ? `\x1b[32m${s}\x1b[0m` : s)
  console.log(`\n${green('✔')} ${bold('OC Manager is now OpenCode Harbor.')} Everything was migrated to the new name and address: your accounts, agents and`)
  console.log('  progress are kept, and the old dashboard address redirects to the new one.')
  console.log(`  From now on use ${bold('och start')} (and och claude, och codex, och status...). The old ${bold('oc-manager')} command still works for now.\n`)
}
process.exit(r.status ?? 1)
