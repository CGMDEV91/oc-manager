import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { migrateBeforeStart, migrateEnvFile, PROFILE_SCRIPT, renameEnvText, withLegacy } from './och-migration.mjs'

const OLD = '# Fernet key: keep FAM_MASTER_KEY safe\nFAM_MASTER_KEY=abc=\nFAM_API_TOKEN=fam-xyz\nFAM_PORT=8787\nOTHER=1\n'

test('renames the keys, keeps values, order and other lines, and updates comments', () => {
  const r = renameEnvText(OLD)
  assert.equal(r.text, '# Fernet key: keep OCH_MASTER_KEY safe\nOCH_MASTER_KEY=abc=\nOCH_API_TOKEN=fam-xyz\nOCH_PORT=8787\nOTHER=1\n')
  assert.deepEqual(r.renamed, ['OCH_MASTER_KEY', 'OCH_API_TOKEN', 'OCH_PORT'])
  assert.deepEqual(r.conflicts, [])
})

test('a second run changes nothing', () => {
  const once = renameEnvText(OLD).text
  assert.deepEqual(renameEnvText(once), { text: once, renamed: [], conflicts: [] })
})

test('a key under both names: same value drops the old line, a different one is left for the user', () => {
  assert.equal(renameEnvText('OCH_PORT=1\nFAM_PORT=1\n').text, 'OCH_PORT=1\n')
  const r = renameEnvText('OCH_MASTER_KEY=new\nFAM_MASTER_KEY=old\n')
  assert.equal(r.text, 'OCH_MASTER_KEY=new\nFAM_MASTER_KEY=old\n')
  assert.deepEqual(r.conflicts, ['OCH_MASTER_KEY'])
})

test('an install already renamed once (OCM_) moves to OCH_ too, and the newest old name wins', () => {
  const r = renameEnvText('OCM_PORT=1\nFAM_PORT=2\nOCM_MASTER_KEY=k\n')
  assert.equal(r.text, 'OCH_PORT=1\nFAM_PORT=2\nOCH_MASTER_KEY=k\n')
  assert.deepEqual(r.conflicts, ['OCH_PORT'])
})

test('keeps Windows line endings', () => {
  assert.equal(renameEnvText('FAM_PORT=1\r\nX=2\r\n').text, 'OCH_PORT=1\r\nX=2\r\n')
})

test('old names are read as the new ones until the file is renamed', () => {
  assert.deepEqual(withLegacy({ FAM_PORT: '1', OCM_HOST: 'h', FAM_HOST: 'old', OCH_X: 'n', OCM_X: 'm' }), { FAM_PORT: '1', OCM_HOST: 'h', FAM_HOST: 'old', OCH_X: 'n', OCM_X: 'm', OCH_PORT: '1', OCH_HOST: 'h' })
})

test('the .env is rewritten privately and the previous one is kept in backups/', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'och-rename-'))
  fs.writeFileSync(path.join(root, '.env'), OLD, { mode: 0o600 })
  const r = migrateEnvFile(root)
  assert.equal(r.changed, true)
  assert.equal(fs.readFileSync(r.copy, 'utf8'), OLD)
  assert.match(fs.readFileSync(path.join(root, '.env'), 'utf8'), /^OCH_MASTER_KEY=abc=$/m)
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(path.join(root, '.env')).mode & 0o777, 0o600)
    assert.equal(fs.statSync(r.copy).mode & 0o777, 0o600)
  }
  assert.equal(migrateEnvFile(root).changed, false)
  assert.equal(fs.readdirSync(path.join(root, 'backups')).length, 1)
  assert.equal(migrateEnvFile(fs.mkdtempSync(path.join(os.tmpdir(), 'och-none-'))), null)
})

test('shell profiles: the new token is added inside our block only, once', { skip: process.platform === 'win32' }, () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'och-home-'))
  const block = "# >>> opencode-accounts-manager >>>\nexport FAM_API_TOKEN='fam-a'\\''b'\nexport OPENCODE_CONFIG='/x'\n# <<< opencode-accounts-manager <<<\n"
  fs.writeFileSync(path.join(home, '.bashrc'), `export FAM_API_TOKEN=mine\n${block}`)
  fs.writeFileSync(path.join(home, '.profile'), 'export PATH=/bin\n')
  const run = () => spawnSync('bash', ['-s'], { input: PROFILE_SCRIPT, env: { PATH: process.env.PATH, HOME: home }, encoding: 'utf8' })
  const first = run()
  assert.equal(first.status, 0)
  assert.equal(first.stdout.trim(), path.join(home, '.bashrc'))
  const text = fs.readFileSync(path.join(home, '.bashrc'), 'utf8')
  assert.equal(text, `export FAM_API_TOKEN=mine\n# >>> opencode-accounts-manager >>>\nexport OCH_API_TOKEN='fam-a'\\''b'\nexport FAM_API_TOKEN='fam-a'\\''b'\nexport OPENCODE_CONFIG='/x'\n# <<< opencode-accounts-manager <<<\n`)
  const sourced = spawnSync('bash', ['-c', `. ${path.join(home, '.bashrc')}; printf %s "$OCH_API_TOKEN"`], { encoding: 'utf8' })
  assert.equal(sourced.stdout, "fam-a'b")
  assert.equal(run().stdout, '')
  assert.equal(fs.readFileSync(path.join(home, '.bashrc'), 'utf8'), text)
  assert.equal(fs.readFileSync(path.join(home, '.profile'), 'utf8'), 'export PATH=/bin\n')
})

test('WSL with OpenCode on Windows: if the Windows variable cannot be set, the config keeps the old one', { skip: process.platform === 'win32' }, () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'och-wsl-'))
  const bin = path.join(tmp, 'bin'), home = path.join(tmp, 'home'), root = path.join(tmp, 'app')
  for (const d of [bin, home, root]) fs.mkdirSync(d)
  fs.writeFileSync(path.join(bin, 'powershell.exe'), '#!/bin/sh\nexit 1\n', { mode: 0o755 })
  fs.writeFileSync(path.join(root, '.env'), 'FAM_API_TOKEN=t\nFAM_EXTRA_OUT_DIR=/mnt/c/x\n')
  const saved = { HOME: process.env.HOME, PATH: process.env.PATH }
  Object.assign(process.env, { HOME: home, PATH: `${bin}:/usr/bin:/bin` })   // never the real profiles or Windows
  const said = []
  try {
    const r = migrateBeforeStart({ root, host: 'wsl', ok: (s) => said.push(s), warn: (s) => said.push(`! ${s}`), title: () => {} })
    assert.deepEqual(r, { changed: true, failed: ['Windows user variables'] })
  } finally { Object.assign(process.env, saved) }
  const env = fs.readFileSync(path.join(root, '.env'), 'utf8')
  assert.match(env, /^OCH_API_TOKEN=t$/m)
  assert.match(env, /^OCH_OPENCODE_TOKEN_ENV=FAM_API_TOKEN$/m)
  assert.ok(fs.readdirSync(path.join(root, 'backups')).some((d) => d.startsWith('before-och-')))
  assert.ok(said.some((s) => s.startsWith('! Could not update Windows user variables')))
})
