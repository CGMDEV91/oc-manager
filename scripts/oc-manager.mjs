#!/usr/bin/env node
// oc-manager: everyday commands for OC Manager. Installed on your PATH by the installer.
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import readline from 'node:readline'
import { fileURLToPath } from 'node:url'
import { choose, claudeEnv, DELEGATE_MARK, delegateSkill, mcpArgs, officeSettings, windowsOfficeSettings, parseArgs, pluginArgs } from './claude-launch.mjs'
import { claudeHomes, limitsStatusLine, officePlugin, pluginState } from './claude-office-plugin.mjs'
import { codexHomes, codexOffice, hooksState } from './codex-office-plugin.mjs'
import { checks, printChecks, printFixes } from './doctor.mjs'
import { migrateBeforeStart, removeLegacyContainers, removeLegacyImages, withLegacy } from './rename-migration.mjs'
import { currentVersion, fingerprint, readState, whatsNew, writeState } from './version.mjs'
import { SIGNATURE, windowsArgs, wslWindowsCommand } from './windows-command.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const HOST = process.platform === 'win32' ? 'windows' : /microsoft/i.test(os.release()) ? 'wsl' : 'linux'
const [command = 'help', ...rest] = process.argv.slice(2)

const tty = process.stdout.isTTY
const color = (n) => (s) => (tty ? `\x1b[${n}m${s}\x1b[0m` : s)
const bold = color(1), dim = color(2), red = color(31), green = color(32), yellow = color(33), cyan = color(36)
const ok = (s) => console.log(`${green('✔')} ${s}`)
const fail = (s) => console.log(`${red('✘')} ${s}`)
const warn = (s) => console.log(`${yellow('!')} ${s}`)

/** The .env settings. Names from before 0.4.0 (FAM_*) are read as OCM_* until `start` renames them. */
function readEnv() {
  const file = path.join(ROOT, '.env')
  if (!fs.existsSync(file)) return {}
  return withLegacy(Object.fromEntries(fs.readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => l && !l.startsWith('#') && l.includes('='))
    .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)])))
}
let env = readEnv()
const PORT = env.OCM_PORT || '8787'
const DASHBOARD = `http://${env.OCM_DASHBOARD_HOST || 'oc-manager.localhost'}:${env.OCM_DASHBOARD_PORT || '8788'}`
const composeEnv = { ...process.env, ...(process.getuid ? { OCM_UID: String(process.getuid()), OCM_GID: String(process.getgid()) } : {}) }

/** Runs a command attached to this terminal and returns its exit code. */
const sh = (cmd, args, opts = {}) => spawnSync(cmd, args, { cwd: ROOT, stdio: 'inherit', env: composeEnv, ...opts }).status ?? 1
const compose = (...args) => sh('docker', ['compose', ...args])
/** Starts the containers. Ones named the old way (before 0.4.0) are removed first: they hold the same ports. */
const up = (...args) => {
  const gone = removeLegacyContainers(ROOT)
  if (gone.length) ok(`Old containers removed: ${gone.join(', ')} (your data stays in ./data)`)
  return compose('up', '-d', ...args, '--wait')
}
const needsSetup = () => { if (env.OCM_MASTER_KEY) return false; fail(`Not installed yet. Run: ${bold('oc-manager setup')}`); return true }

async function api(method, route, body) {
  const res = await fetch(`http://127.0.0.1:${PORT}${route}`, {
    method, signal: AbortSignal.timeout(30_000),
    headers: { authorization: `Bearer ${env.OCM_ADMIN_TOKEN}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  if (!res.ok) throw new Error(`${route}: HTTP ${res.status}`)
  return res.json()
}
const serverUp = () => fetch(`http://127.0.0.1:${PORT}/health`, { signal: AbortSignal.timeout(3000) }).then((r) => r.ok, () => false)

function openUrl(url) {
  if (HOST === 'windows') return sh('cmd', ['/c', 'start', '', url])
  if (HOST === 'wsl') { spawnSync('cmd.exe', ['/c', 'start', '', url], { cwd: '/mnt/c', stdio: 'ignore' }); return 0 }
  return sh('xdg-open', [url])
}

function ensureDirs() {
  const base = env.OCM_HOST_CONFIG_DIR || path.join(os.homedir(), '.config')
  for (const d of [path.join(ROOT, 'data', 'extra-out'), path.join(ROOT, 'data', 'extra-global'), path.join(base, 'opencode'),
    path.join(base, 'opencode-accounts-manager')]) fs.mkdirSync(d, { recursive: true })
}

/** Adds or removes the plugin in the generated OpenCode config. */
async function officeSwitch(on) {
  await api('PUT', '/api/settings', { office_plugin: on })
  const r = await api('POST', '/api/opencode/sync')
  if (!r.ok) { fail(r.error); return 1 }
  if (r.extra_error) fail(`Windows copy: ${r.extra_error}`)
  ok(`Office plugin ${on ? 'on' : 'off'}. Restart OpenCode to apply.`)
  return r.extra_error ? 1 : 0
}

async function officeStatus() {
  const settings = await api('GET', '/api/settings')
  const config = path.join(env.OCM_HOST_CONFIG_DIR || path.join(os.homedir(), '.config'), 'opencode-accounts-manager', settings.opencode_config_filename)
  let listed = false
  try { listed = ((c) => [...(c.plugin ?? []), ...(c.plugins ?? [])])(JSON.parse(fs.readFileSync(config, 'utf8'))).includes('./plugins/ocm-office') } catch { /* no config yet */ }
  const files = ['index.js', 'package.json', 'config.json'].every((f) => fs.existsSync(path.join(path.dirname(config), 'plugins', 'ocm-office', f)))
  const { sessions } = await api('GET', '/api/office/state')
  settings.office_plugin ? ok('Plugin switched on') : fail('Plugin switched off (oc-manager office on)')
  listed && files ? ok(`Plugin installed next to ${config}`) : fail('Plugin not in the OpenCode config (oc-manager sync)')
  console.log(dim(`  ${sessions.length} session(s) in the office right now. OpenCode loads the plugin when it starts.`))
  if ((process.env.OCM_OFFICE ?? process.env.FAM_OFFICE)?.toLowerCase() === 'off') fail('OCM_OFFICE=off is set in this terminal')
  return settings.office_plugin && listed && files ? 0 : 1
}

/** Posts a short scripted turn to the Office tab with the local proxy token, to check the live path. */
async function officeDemo() {
  const src = randomBytes(4).toString('hex')
  let seq = 0
  const send = async (type, session, extra = {}) => {
    const res = await fetch(`http://127.0.0.1:${PORT}/office/events`, {
      method: 'POST', signal: AbortSignal.timeout(5000),
      headers: { authorization: `Bearer ${env.OCM_API_TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify({ v: 1, src, events: [{ seq: ++seq, ts: Date.now(), type, session, ...extra }] }),
    })
    if (!res.ok) throw new Error(`/office/events: HTTP ${res.status}`)
  }
  const main = `demo_${src}`, sub = `demo_${src}_sub`
  const script = [
    [0, 'session.start', main, { agent: 'build' }], [0, 'busy', main], [500, 'tool.start', main, { tool: 'read' }],
    [4000, 'skill.start', main, { skill: 'demo-skill' }], [6000, 'session.start', sub, { agent: 'explore', parent: main }],
    [0, 'busy', sub], [1000, 'tool.start', main, { tool: 'edit' }], [3000, 'wait.permission', main], [4000, 'wait.done', main],
    [500, 'error', sub, { code: 429, retry: true }], [4000, 'idle', sub], [1000, 'tool.start', main, { tool: 'bash' }],
    [3000, 'idle', main], [8000, 'session.end', sub], [4000, 'session.end', main],
  ]
  console.log(dim(`Open ${DASHBOARD}/#office in Live view. The script takes about 40 seconds.`))
  for (const [wait, type, session, extra] of script) {
    await new Promise((r) => setTimeout(r, wait))
    await send(type, session, extra)
    console.log(`  ${type}${session === sub ? ' (subagent)' : ''}`)
  }
  ok('Done')
  return 0
}

const PROXY_FOR_CLAUDE = `http://127.0.0.1:${PORT}/anthropic`

/** Shows this run in the Office tab, unless the Office is off or the user passes their own --settings. */
async function officeArgs(given, childEnv) {
  const settings = await api('GET', '/api/settings')
  if (!settings.office_plugin || given.some((a) => a === '--settings' || a.startsWith('--settings='))) return []
  const file = path.join(ROOT, 'data', 'claude-settings.json')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, `${JSON.stringify(officeSettings(process.execPath, path.join(ROOT, 'scripts', 'claude-hook.mjs')), null, 2)}\n`)
  Object.assign(childEnv, { OCM_OFFICE_URL: `http://127.0.0.1:${PORT}/office/events`, OCM_API_TOKEN: env.OCM_API_TOKEN })
  return ['--settings', file]
}

/** For the Windows launcher: a settings file with our hook, and what the hook needs. Empty when the Office is off. */
async function windowsOfficeEnv() {
  const distro = process.env.WSL_DISTRO_NAME
  if (!distro || !(await api('GET', '/api/settings')).office_plugin) return {}
  const settings = windowsOfficeSettings(distro, process.execPath, path.join(ROOT, 'scripts', 'claude-hook.mjs'))
  if (!settings) return {}
  const file = path.join(ROOT, 'data', 'claude-settings-windows.json')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, `${JSON.stringify(settings, null, 2)}\n`)
  const windows = spawnSync('wslpath', ['-w', file], { encoding: 'utf8' }).stdout?.trim()
  if (!windows) return {}
  return { OCM_CLAUDE_SETTINGS: windows, OCM_OFFICE_URL: `http://127.0.0.1:${PORT}/office/events`, OCM_API_TOKEN: env.OCM_API_TOKEN }
}

function storeArgs() {
  const dir = path.join(env.OCM_HOST_CONFIG_DIR || path.join(os.homedir(), '.config'), 'opencode-accounts-manager')
  const file = path.join(dir, 'claude-mcp.json')
  let mcp = []
  try { mcp = mcpArgs(file, fs.readFileSync(file, 'utf8')) } catch { /* nothing installed yet */ }
  return [...mcp, ...pluginArgs(path.join(dir, 'claude-plugin'), fs.existsSync)]
}

/** Where this install lives, for the launchers the dashboard offers. No secrets. */
function rememberApp() {
  const dir = path.join(env.OCM_HOST_CONFIG_DIR || path.join(os.homedir(), '.config'), 'opencode-accounts-manager')
  const info = { dir: ROOT, node: process.execPath, distro: process.env.WSL_DISTRO_NAME || '' }
  try { fs.writeFileSync(path.join(dir, 'app.json'), `${JSON.stringify(info)}\n`) } catch { /* the folder appears with the first sync */ }
}

/** Adds or removes one skill of ours in the user's Claude Code folder. Nothing else there is read or changed. */
function delegate(action) {
  const dir = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'skills', 'ask-other-model')
  const file = path.join(dir, 'SKILL.md')
  const ours = () => fs.readFileSync(file, 'utf8').includes(DELEGATE_MARK)
  if (action !== 'install' && action !== 'remove') { fail('Usage: oc-manager claude delegate install | remove'); return 2 }
  if (fs.existsSync(dir) && !(fs.existsSync(file) && ours())) { fail(`${dir} exists and was not written by this app. Left as it is.`); return 1 }
  if (action === 'remove') { fs.rmSync(dir, { recursive: true, force: true }); ok('Removed'); return 0 }
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(file, delegateSkill(process.execPath, fileURLToPath(import.meta.url)))
  ok(`Written ${file}`)
  console.log('Open Claude Code as usual and ask, for example: "ask another model to review this function".')
  return 0
}

/** PowerShell on the Windows side (from Windows or WSL). Values travel in environment variables, never in the script. */
function powershell(script, vars = {}) {
  const childEnv = { ...process.env, ...vars }
  if (HOST === 'wsl') childEnv.WSLENV = [process.env.WSLENV, ...Object.keys(vars).map((k) => `${k}/w`)].filter(Boolean).join(':')
  const r = spawnSync(HOST === 'wsl' ? 'powershell.exe' : 'powershell', ['-NoProfile', '-NonInteractive', '-Command', script],
    { env: childEnv, encoding: 'utf8', cwd: HOST === 'wsl' ? '/mnt/c' : undefined, timeout: 10 * 60_000 })
  return { ok: r.status === 0, out: `${r.stdout || ''}`.replace(/\r|\0/g, '').trim().split('\n').pop() }
}

/** The Windows oc-manager.cmd (written by the installer) is a template: rewritten when this version's text differs. */
function refreshWindowsCommand() {
  if (HOST !== 'wsl' || !process.env.WSL_DISTRO_NAME) return
  const home = spawnSync('cmd.exe', ['/d', '/c', 'echo %USERPROFILE%'], { cwd: '/mnt/c', encoding: 'utf8' }).stdout?.trim()
  const unix = home && spawnSync('wslpath', ['-u', home], { encoding: 'utf8' }).stdout?.trim()
  const file = unix && path.join(unix, '.local', 'bin', 'oc-manager.cmd')
  if (!file || !fs.existsSync(file)) return
  const text = fs.readFileSync(file, 'utf8')
  const ours = text.includes(SIGNATURE) || /^@echo off\r?\nwsl\.exe -d \S+ --cd "[^"]*" -- "[^"]*" scripts\/oc-manager\.mjs %\*\r?\n?$/.test(text)
  const wanted = wslWindowsCommand({ distro: process.env.WSL_DISTRO_NAME, root: ROOT, node: process.execPath })
  if (ours && text !== wanted) fs.writeFileSync(file, wanted)
}

/** The Office plugin for the user's own Claude Code (official app and CLI, both sides): install, remove or status. */
function claudeOffice(action = 'status') {
  if (!['install', 'remove', 'status'].includes(action)) { fail('Use: oc-manager claude office install|remove|status'); return 2 }
  if (action === 'install') {
    console.log(dim('  Adds a small plugin (hooks only) to ~/.claude/skills/oc-manager-office of each Claude Code here. Your settings are not'))
    console.log(dim('  changed and no token is written: the hook reads it from this app. It reports what each session does, and the'))
    console.log(dim('  token counts of your subscription when a turn ends (numbers only, never your messages).'))
  }
  const results = officePlugin(action, { host: HOST, root: ROOT, version: currentVersion(ROOT) })
  const words = { written: 'installed', same: 'installed (already up to date)', ours: 'installed', absent: 'not installed' }
  for (const [where, r] of results) console.log(`  ${where.padEnd(10)} ${words[r] ?? r}`)
  if (action === 'install' && results.some(([, r]) => r === 'written')) console.log(dim('\n  Start a new Claude Code session (or run /reload-plugins) to see it in the Office.'))
  return 0
}

/** The status line that shows the Claude plan's limits in the dashboard: install, remove or status. It is the one
 *  change to ~/.claude/settings.json this app makes, and only when asked: a status line of your own is never replaced. */
function claudeLimits(action = 'status') {
  if (!['install', 'remove', 'status'].includes(action)) { fail('Use: oc-manager claude limits install|remove|status'); return 2 }
  if (action === 'install') {
    console.log(dim('  Sets the status line of each Claude Code here (statusLine in ~/.claude/settings.json; nothing else in it changes).'))
    console.log(dim('  It shows the model and how much of your Claude plan is used, and sends only those two percentages and when they'))
    console.log(dim('  reset to this app. A status line you already have is left as it is. The desktop app may not run status lines:'))
    console.log(dim('  the numbers then update when you use Claude Code in a terminal. Claude Code only runs it in folders you trusted'))
    console.log(dim('  (not in your home folder), and the numbers arrive with the first answer of a session.'))
  }
  const words = { written: 'installed', same: 'installed (already up to date)', ours: 'installed', absent: 'not installed', other: 'your own status line (not ours)' }
  for (const [where, r] of limitsStatusLine(action, { host: HOST, root: ROOT })) console.log(`  ${where.padEnd(10)} ${words[r] ?? r}`)
  return 0
}

/** Asked once, after a start or an update, to whoever installed before the installer asked it (they may think an update
 *  is enough). Only in an interactive terminal; the answer is remembered, so "no" is never asked again. */
const OFFICE_ASKED = path.join(ROOT, 'data', '.claude-office.json')
const question = async (text) => {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
  const answer = await new Promise((resolve) => rl.question(`  ${text} (Y/n) `, resolve))
  rl.close()
  return !/^n/i.test(answer.trim())
}

/** Asked once (the setting is unset until answered): count the tokens of models that do not go through this app. */
async function offerOutsideUsage() {
  if (!process.stdin.isTTY || !process.stdout.isTTY) return
  let current
  try { current = (await api('GET', '/api/settings')).external_usage } catch { return }
  if (current !== null && current !== undefined) return
  console.log(`\n${bold('New: usage of models outside this app')}`)
  console.log(dim("  Usage can also show what you spend with your own Claude Code (Pro/Max plan) and with OpenCode's own models"))
  console.log(dim('  (Qwen, DeepSeek...), apart from the accounts of this app. Only token counts are kept, never your messages.'))
  console.log(dim('  Change it any time in Settings > OpenCode.'))
  const yes = await question('Count the usage of models outside this app?')
  try { await api('PUT', '/api/settings', { external_usage: yes }) } catch { return }
  yes ? ok('Usage will show models outside this app (from new sessions on)') : console.log(dim('  Not counted. You will not be asked again.'))
}

async function offerClaudeOffice() {
  await offerOutsideUsage()
  if (!process.stdin.isTTY || !process.stdout.isTTY || fs.existsSync(OFFICE_ASKED)) return
  const remember = (answer) => { try { fs.mkdirSync(path.dirname(OFFICE_ASKED), { recursive: true }); fs.writeFileSync(OFFICE_ASKED, `${JSON.stringify({ answer, at: new Date().toISOString() })}\n`) } catch { /* asked again next time */ } }
  const homes = claudeHomes(HOST).filter((h) => fs.existsSync(h.dir))
  if (!homes.length) return
  if (homes.some((h) => pluginState(h.dir) === 'ours')) return remember('installed')
  console.log(`\n${bold('New: your own Claude Code in the Office')}`)
  console.log(`  Found in ${homes.map((h) => h.label).join(' and ')} (desktop app and terminal).`)
  console.log(dim('  OC Manager can show its sessions in the Office and count the tokens of your subscription in Usage.'))
  console.log(dim('  It adds a hooks-only plugin in ~/.claude/skills/oc-manager-office; your settings are not changed and no token'))
  console.log(dim('  is written. Only numbers are sent, never your messages. Later: oc-manager claude office install|remove'))
  const yes = await question('Connect your Claude Code to the Office and Usage?')
  remember(yes ? 'yes' : 'no')
  if (!yes) { console.log(dim('  Not connected. You will not be asked again.')); return }
  for (const [where, r] of officePlugin('install', { host: HOST, root: ROOT, version: currentVersion(ROOT) }))
    ['written', 'same'].includes(r) ? ok(`${where}: connected (new Claude Code sessions)`) : warn(`${where}: ${r}`)
}

/** The Office hooks for the user's own Codex (CLI, desktop app, IDE; ChatGPT plan): install, remove or status. */
function codexCommand() {
  const [group, action = 'status'] = rest
  if (group !== 'office' || !['install', 'remove', 'status'].includes(action)) { fail('Use: oc-manager codex office install|remove|status'); return 2 }
  if (action === 'install') {
    console.log(dim('  Adds our entries to ~/.codex/hooks.json of each Codex here. Hooks of your own are kept, and no token is written:'))
    console.log(dim('  the hook reads it from this app. It reports what each session does, and the token counts and plan limits of your'))
    console.log(dim('  ChatGPT plan when a turn ends (numbers only, never your messages).'))
  }
  const words = { written: 'installed', same: 'installed (already up to date)', ours: 'installed', absent: 'not installed', unreadable: 'hooks.json is not valid JSON: left as it is' }
  const results = codexOffice(action, { host: HOST, root: ROOT })
  for (const [where, r] of results) console.log(`  ${where.padEnd(10)} ${words[r] ?? r}`)
  if (action === 'install' && results.some(([, r]) => r === 'written')) console.log(dim('\n  Codex runs new hooks only after you review them: open Codex and run /hooks once, then start a new session.'))
  return 0
}

/** Asked once after a start or an update: connect the user's own Codex (when there is one) to the Office and Usage. */
const CODEX_ASKED = path.join(ROOT, 'data', '.codex-office.json')
async function offerCodexOffice() {
  if (!process.stdin.isTTY || !process.stdout.isTTY || fs.existsSync(CODEX_ASKED)) return
  const remember = (answer) => { try { fs.mkdirSync(path.dirname(CODEX_ASKED), { recursive: true }); fs.writeFileSync(CODEX_ASKED, `${JSON.stringify({ answer, at: new Date().toISOString() })}\n`) } catch { /* asked again next time */ } }
  const homes = codexHomes(HOST).filter((h) => fs.existsSync(h.dir))
  if (!homes.length) return
  if (homes.some((h) => hooksState(h.dir) === 'ours')) return remember('installed')
  console.log(`\n${bold('New: your own Codex in the Office')}`)
  console.log(`  Found in ${homes.map((h) => h.label).join(' and ')}.`)
  console.log(dim('  OC Manager can show its sessions in the Office, and count the tokens and plan limits of your ChatGPT plan.'))
  console.log(dim('  It adds entries to ~/.codex/hooks.json (yours are kept; Codex asks you to review them with /hooks). Only numbers'))
  console.log(dim('  are sent, never your messages. Later: oc-manager codex office install|remove'))
  const yes = await question('Connect your Codex to the Office and Usage?')
  remember(yes ? 'yes' : 'no')
  if (!yes) { console.log(dim('  Not connected. You will not be asked again.')); return }
  for (const [where, r] of codexOffice('install', { host: HOST, root: ROOT }))
    ['written', 'same'].includes(r) ? ok(`${where}: connected (review the hooks with /hooks in Codex)`) : warn(`${where}: ${r}`)
}

/** A desktop shortcut on Windows that runs `oc-manager claude --model <id>` in the folder the user picks. */
async function shortcut(own) {
  if (HOST === 'linux') { fail('Desktop shortcuts are for Windows. On Linux run: oc-manager claude --model <id>'); return 2 }
  const auto = own.model === 'ocm-autoswitch' ? { alias_id: 'ocm-autoswitch', claude_code: (await api('GET', '/api/settings')).auto_switch_free ? 'ready' : 'off' } : null
  const model = auto ?? (await api('GET', '/api/aliases')).find((a) => a.alias_id === own.model)
  if (!own.model || !model) { fail('Usage: oc-manager claude shortcut --model <id>  (see: oc-manager claude models)'); return 2 }
  if (model.claude_code !== 'ready') { fail(own.model === 'ocm-autoswitch' ? 'OC Manager Autoswitch is turned off. Turn it on in the dashboard (Settings > Free accounts).' : `'${own.model}' is not enabled for Claude Code. Enable it on the Claude Code page of the dashboard.`); return 2 }
  refreshWindowsCommand()
  console.log('Choose the folder where Claude Code will work (the window may open behind this one).')
  const r = powershell(`
    Add-Type -AssemblyName System.Windows.Forms
    $cmd = Join-Path $env:USERPROFILE '.local\\bin\\oc-manager.cmd'
    if (-not (Test-Path $cmd)) { 'nocmd'; return }
    $owner = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true }
    $pick = New-Object System.Windows.Forms.FolderBrowserDialog
    $pick.Description = 'Folder where Claude Code will work'
    if ($pick.ShowDialog($owner) -ne 'OK') { 'cancel'; return }
    $link = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path ([Environment]::GetFolderPath('Desktop')) ($env:OCM_TITLE + '.lnk')))
    $link.TargetPath = $env:ComSpec
    $link.Arguments = '/c ""' + $cmd + '" claude --model ' + $env:OCM_MODEL + ' || pause"'
    $link.WorkingDirectory = $pick.SelectedPath
    $link.Save()
    'ok|' + $pick.SelectedPath`, { OCM_MODEL: model.alias_id, OCM_TITLE: `Claude ${model.display_name}`.replace(/[^A-Za-z0-9 ._()-]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) })
  if (r.out === 'cancel') { console.log('Cancelled. Nothing was created.'); return 1 }
  if (r.out === 'nocmd') { fail('oc-manager is not installed on Windows. Run: oc-manager setup'); return 1 }
  if (!r.ok || !r.out.startsWith('ok|')) { fail('Could not create the shortcut.'); return 1 }
  ok(`'Claude ${model.display_name}' is on your desktop and works in ${r.out.slice(3)}`)
  return 0
}

/** Starts Claude Code with one of the dashboard's Claude accounts, only through this process's environment. */
async function claude() {
  if (rest[0] === 'delegate') return delegate(rest[1])
  if (rest[0] === 'office') return claudeOffice(rest[1])
  if (rest[0] === 'limits') return claudeLimits(rest[1])
  rememberApp()
  if (rest[0] === 'desktop') {
    console.log(`\n${bold('Claude desktop app')} (its models then go through this manager)\n`)
    console.log('  1. Help > Troubleshooting > Enable developer mode')
    console.log('  2. Developer > Configure third-party inference > Gateway')
    console.log(`  3. Gateway base URL   ${cyan(PROXY_FOR_CLAUDE)}`)
    console.log(`  4. Gateway API key    the value of OCM_API_TOKEN in ${path.join(ROOT, '.env')}`)
    console.log(dim('\n  Add the Claude model IDs shown by the dashboard if the app asks for a model list.\n'))
    return 0
  }
  if (!(await serverUp())) { fail(`Not running. Start it with: ${bold('oc-manager start')}`); return 1 }
  if (rest[0] === 'shortcut') return shortcut(parseArgs(rest.slice(1)))
  if (rest[0] === 'models') {
    const usable = (await api('GET', '/api/aliases')).filter((a) => a.claude_code === 'ready')
    if ((await api('GET', '/api/settings')).auto_switch_free) usable.unshift({ alias_id: 'ocm-autoswitch', display_name: 'OC Manager Autoswitch (your free accounts, one after another)' })
    for (const a of usable) console.log(`${a.alias_id}  ${a.display_name}`)
    if (!usable.length) console.log('No model is enabled. Enable one on the Claude Code page of the dashboard.')
    return 0
  }
  const forLauncher = rest[0] === 'env'   // read by the Windows launcher, which starts its own claude.exe
  const own = parseArgs(forLauncher ? rest.slice(1) : rest)
  const live = await api('GET', '/api/settings')
  const choice = choose(await api('GET', '/api/aliases'), { ...own, bridge: live.claude_bridge, autoswitch: live.auto_switch_free === true })
  if (choice.error) { fail(choice.error); return 2 }
  if (forLauncher) {
    const wanted = { ...claudeEnv({}, { url: PROXY_FOR_CLAUDE, token: env.OCM_API_TOKEN, choice }), ...(await windowsOfficeEnv()) }
    for (const [name, value] of Object.entries(wanted)) {
      console.log(`OCMENV|${name}|${value}`)
      console.log(`FAMENV|${name.replace(/^OCM_/, 'FAM_')}|${value}`)   // for launchers saved before 0.4.0
    }
    if (own.rest.length) console.log(`OCMREST|${windowsArgs(own.rest)}`)
    return 0
  }
  if (own.dir && !fs.statSync(own.dir, { throwIfNoEntry: false })?.isDirectory()) { fail(`Folder not found: ${own.dir}`); return 2 }
  console.log(dim(`Claude Code with ${choice.main.alias_id === 'ocm-autoswitch' ? '' : 'account '}'${choice.account}', model ${choice.main.alias_id}, through OC Manager.`))
  if (choice.bridged) console.log(dim('This model is not Claude: requests are translated. Thinking and web search are not available.'))
  const bin = process.env.OCM_CLAUDE_BIN || process.env.FAM_CLAUDE_BIN || 'claude'
  const childEnv = claudeEnv(process.env, { url: PROXY_FOR_CLAUDE, token: env.OCM_API_TOKEN, choice })
  const claudeArgs = [...(await officeArgs(own.rest, childEnv)), ...storeArgs(), ...own.rest]
  const [cmd, args] = process.platform === 'win32' ? ['cmd.exe', ['/d', '/c', bin, ...claudeArgs]] : [bin, claudeArgs]
  const child = spawnSync(cmd, args, { stdio: 'inherit', env: childEnv, cwd: own.dir ?? undefined })
  if (child.error?.code === 'ENOENT') {
    fail("Claude Code was not found. Install it (https://code.claude.com/docs/en/setup) or set OCM_CLAUDE_BIN to its path.")
    return 127
  }
  return child.status ?? 1
}

/** The code changed since the containers were built (a git pull, a new download): check the requirements again, keep a
 *  copy of the database, rebuild, and say what is new. The backend migrates the database by itself when it starts.
 *  Returns an exit code (0 when it worked). */
async function applyUpdate(before) {
  const version = currentVersion(ROOT)
  console.log(`\n${bold(before ? `Updating OC Manager ${before.version ?? ''} -> ${version}` : `Preparing OC Manager ${version}`)}\n`)
  const found = await checks({ running: true })
  if (found.some((c) => c.status === 'missing')) {
    printChecks(found)
    printFixes(found)
    fail('This version needs the items above. Install them, open a new terminal and run oc-manager start again. Nothing was changed.')
    return 1
  }
  // A copy of the database as it was, in case anything goes wrong: stopped first so the copy is complete.
  const db = path.join(ROOT, 'data', 'fam.db')
  if (fs.existsSync(db)) {
    compose('stop', 'backend')
    const dir = path.join(ROOT, 'backups', `before-update-${new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)}`)
    fs.mkdirSync(dir, { recursive: true })
    for (const f of ['fam.db', 'fam.db-wal', 'fam.db-shm']) if (fs.existsSync(path.join(ROOT, 'data', f))) fs.copyFileSync(path.join(ROOT, 'data', f), path.join(dir, f))
    ok(`Database copied to ${dir}`)
  }
  if (up('--build')) { fail('The update could not be built or started (see above). Your data is untouched; the copy is in backups/.'); return 1 }
  writeState(ROOT)
  ok(`Updated to ${version}. The database was migrated automatically.`)
  const news = whatsNew(ROOT, before?.version)
  if (news.length) {
    console.log(`\n${bold("What's new")}`)
    for (const n of news) { console.log(`  ${cyan(n.title)}`); for (const l of n.lines) console.log(`    ${l}`) }
  }
  console.log(dim('\n  Restart OpenCode (and Claude Code) so they load the updated plugin and model list.\n'))
  return 0
}

/** 0.4.0 rename (see rename-migration.mjs): before the containers start, so they read the new names. */
function migrateNames() {
  const r = migrateBeforeStart({ root: ROOT, host: HOST, ok, warn, title: (t) => console.log(`\n${bold(t)}`) })
  if (r.changed) env = readEnv()
  return r
}

/** Once the new containers are healthy: the old images go, and OpenCode has to be restarted to read the new names. */
function afterStart(renamed) {
  const images = removeLegacyImages()
  if (images.length) ok(`Old images removed: ${images.join(', ')}`)
  if (renamed.changed) console.log(yellow('\n  Close your terminals and restart OpenCode (and Claude Code) so they read the new names.\n'))
}

const COMMANDS = {
  start: ['Start the proxy and the dashboard (installs it the first time, applies an update), then show a summary', async () => {
    if (!env.OCM_MASTER_KEY) {   // never installed here: the installer sets it up and starts it
      console.log(`${bold('OC Manager is not installed yet.')} Starting the installer...\n`)
      return sh(process.execPath, [path.join(ROOT, 'scripts', 'install-oc-manager.mjs'), ...rest])
    }
    const renamed = migrateNames()
    ensureDirs()
    const before = readState(ROOT)
    if (!before || before.code !== fingerprint(ROOT)) {
      if (await applyUpdate(before)) return 1
    } else if (up()) { fail(`Could not start. Is Docker running? (${HOST === 'linux' ? 'sudo systemctl start docker' : 'open Docker Desktop'})`); return 1 }
    afterStart(renamed)
    refreshWindowsCommand()
    officePlugin('refresh', { host: HOST, root: ROOT, version: currentVersion(ROOT) })
    codexOffice('refresh', { host: HOST, root: ROOT })
    await offerClaudeOffice()
    await offerCodexOffice()
    rememberApp()
    ok(`Running. Dashboard ${cyan(DASHBOARD)}, proxy http://127.0.0.1:${PORT}/v1`)
    await COMMANDS.describe[1]()
    return 0
  }],
  stop: ['Stop them (data is kept). They stay stopped until the next oc-manager start', () => compose('stop')],
  restart: ['Restart them', () => compose('restart')],
  status: ['Show whether it runs, and each account right now', async () => {
    if (needsSetup()) return 1
    if (!(await serverUp())) { fail(`Not running. Start it with: ${bold('oc-manager start')}`); return 1 }
    ok(`Running. Dashboard ${cyan(DASHBOARD)}, proxy http://127.0.0.1:${PORT}/v1`)
    const live = await api('GET', '/api/usage/live')
    const resets = new Date(live.quota_day.resets_at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
    console.log(dim(`\nQuota day resets at ${resets}. Figures are local estimates.\n`))
    for (const a of live.accounts) {
      const st = !a.enabled ? dim('disabled') : a.status === 'available' ? green('● available') : yellow(`◐ ${a.status.replace('_', ' ')}`)
      const t = a.totals.quota_day
      console.log(`  ${bold(a.display_name.padEnd(16))} ${st.padEnd(22)} ${String(t.requests).padStart(5)} requests  ${String(t.input_tokens + t.output_tokens).padStart(10)} tokens today`)
      for (const m of a.models) for (const w of m.windows.filter((x) => x.percent !== null || x.blocked_until)) {
        console.log(dim(`  ${''.padEnd(16)} ${w.dimension.toUpperCase()} ${m.model}: ${w.blocked_until ? red('blocked') : `${w.percent}% of ${w.limit}`}`))
      }
    }
    return 0
  }],
  describe: ['Show URLs, containers and whether every requirement is installed', async () => {
    const up = await serverUp()
    console.log(`\n${bold('OC Manager')}\n`)
    console.log(`  Status      ${up ? green('● running') : yellow(env.OCM_MASTER_KEY ? '○ stopped (oc-manager start)' : '○ not installed (run the installer)')}`)
    console.log(`  Dashboard   ${cyan(DASHBOARD)}`)
    console.log(`  Proxy       http://127.0.0.1:${PORT}/v1`)
    console.log(`  Folder      ${ROOT}`)
    console.log(`  Data        ${path.join(ROOT, 'data')}`)
    console.log(`  Projects    ${env.OCM_PROJECTS_DIR || 'not set (bundles are global only; oc-manager setup to choose one)'}`)
    console.log(`  OpenCode    ${path.join(env.OCM_HOST_CONFIG_DIR || path.join(os.homedir(), '.config'), 'opencode-accounts-manager', 'opencode.json')}`)
    const ps = spawnSync('docker', ['compose', 'ps', '--format', '{{.Service}}: {{.Status}}'], { cwd: ROOT, encoding: 'utf8', env: composeEnv })
    console.log(`\n${bold('Containers')}`)
    console.log(ps.stdout?.trim() ? ps.stdout.trim().split('\n').map((l) => `  ${l}`).join('\n') : dim('  none running'))
    console.log(`\n${bold('Requirements')}`)
    const found = await checks({ ports: [PORT, env.OCM_DASHBOARD_PORT || '8788'], running: up })
    printChecks(found)
    return printFixes(found) ? 0 : 1
  }],
  open: ['Open the dashboard in your browser', () => openUrl(DASHBOARD)],
  password: ['Set or reset the dashboard password  [user]', () => compose('exec', 'backend', 'python', '-m', 'app.cli', 'set-password', rest[0] || 'admin')],
  sync: ['Rewrite the OpenCode config (then restart OpenCode)', async () => {
    if (needsSetup()) return 1
    const r = await api('POST', '/api/opencode/sync')
    if (!r.ok) { fail(r.error); return 1 }
    ok(`${r.models.length} model(s) written as ${r.format}${r.extra_path ? ' (+ Windows copy)' : ''}. Restart OpenCode to see them.`)
    return r.extra_error ? 1 : 0
  }],
  claude: ['Claude Code through this app  [--model ID] [--account NAME] [--dir FOLDER] | models | shortcut --model ID | delegate install|remove | office install|remove|status | limits install|remove|status | desktop', () => (!['delegate', 'office', 'limits'].includes(rest[0]) && needsSetup() ? 1 : claude())],
  codex: ['Codex on your ChatGPT plan in the Office and Usage  office install|remove|status', () => codexCommand()],
  logs: ['Follow the server log', () => compose('logs', '-f', '--tail', '100', 'backend')],
  backup: ['Write an encrypted backup to backups/', () => {
    if (needsSetup()) return 1
    const name = `ocm-backup-${new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)}.enc`
    if (sh('docker', ['compose', 'exec', '-T', '-w', '/srv/backend', 'backend', 'python', '-m', 'app.cli', 'backup', `/data/${name}`], { stdio: 'ignore' })) {
      fail('Backup failed: is it running? (oc-manager start)'); return 1
    }
    fs.mkdirSync(path.join(ROOT, 'backups'), { recursive: true })
    const target = path.join(ROOT, 'backups', name)
    fs.renameSync(path.join(ROOT, 'data', name), target)
    try { fs.chmodSync(target, 0o600) } catch { /* Windows */ }
    ok(`Backup written: ${target}`)
    console.log(dim('  Only readable with your OCM_MASTER_KEY.'))
    return 0
  }],
  restore: ['Restore a backup  <file> [--replace]', () => {
    if (!rest[0] || !fs.existsSync(rest[0])) { fail('Usage: oc-manager restore <backup file> [--replace]'); return 2 }
    const file = path.resolve(rest[0])
    compose('stop', 'backend')
    const code = compose('run', '--rm', '--no-deps', '-v', `${file}:/tmp/backup.enc:ro`, 'backend', 'python', '-m', 'app.cli', 'restore',
      '/tmp/backup.enc', ...rest.slice(1).filter((a) => a === '--replace'))
    up()
    return code
  }],
  office: ['Office tab  status | on | off | demo', async () => {
    if (needsSetup()) return 1
    const action = { status: officeStatus, on: () => officeSwitch(true), off: () => officeSwitch(false), demo: officeDemo }[rest[0] || 'status']
    if (!action) { fail('Usage: oc-manager office [status|on|off|demo]'); return 2 }
    if (!(await serverUp())) { fail(`Not running. Start it with: ${bold('oc-manager start')}`); return 1 }
    return action()
  }],
  update: ['Download the latest version (git pull) and apply it', async () => {
    if (!rest.includes('--pulled') && fs.existsSync(path.join(ROOT, '.git'))) {
      if (sh('git', ['pull', '--ff-only'])) { fail('git pull failed: see above. Nothing was changed.'); return 1 }
      // The rest is done by the code just downloaded, not by this (older) one.
      return sh(process.execPath, [path.join(ROOT, 'scripts', 'oc-manager.mjs'), 'update', '--pulled'])
    }
    const renamed = migrateNames()
    ensureDirs()
    const code = readState(ROOT)?.code === fingerprint(ROOT)
      ? (ok(`Already up to date (version ${currentVersion(ROOT)}).`), up())
      : await applyUpdate(readState(ROOT))
    if (!code) {
      afterStart(renamed)
      officePlugin('refresh', { host: HOST, root: ROOT, version: currentVersion(ROOT) })
      codexOffice('refresh', { host: HOST, root: ROOT })
      await offerClaudeOffice()
      await offerCodexOffice()
    }
    return code
  }],
  setup: ['Run the installer (first install, reconfigure)', () =>
    sh(process.execPath, [path.join(ROOT, 'scripts', 'install-oc-manager.mjs'), ...rest])],
  check: ['Check requirements and detect OpenCode, changing nothing', () =>
    sh(process.execPath, [path.join(ROOT, 'scripts', 'install-oc-manager.mjs'), '--check'])],
  uninstall: ['Remove the app. Asks whether to keep your data', () =>
    sh(process.execPath, [path.join(ROOT, 'scripts', 'install-oc-manager.mjs'), '--uninstall'])],
  help: ['Show this help', () => {
    console.log(`\n${bold('oc-manager')} ${dim('(OC Manager)')}\n`)
    for (const [name, [text]] of Object.entries(COMMANDS)) console.log(`  ${cyan(name.padEnd(10))} ${text}`)
    console.log(dim(`\n  Dashboard ${DASHBOARD}, installed at ${ROOT}\n`))
    return 0
  }],
}

const entry = COMMANDS[command] ?? COMMANDS[{ '--help': 'help', '-h': 'help' }[command]]
if (!entry) { fail(`Unknown command '${command}'.`); COMMANDS.help[1](); process.exit(2) }
Promise.resolve(entry[1]()).then((code) => process.exit(code ?? 0), (e) => { fail(e.message); process.exit(1) })
