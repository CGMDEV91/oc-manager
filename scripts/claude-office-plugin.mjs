// The Office for the user's own Claude Code (official app and CLI, on their subscription): a hooks-only plugin in
// <home>/.claude/skills/och-office, which Claude Code loads by itself as `och-office@skills-dir` in the
// terminal and in the desktop app. Only written when the user says yes (installer or `och claude office install`).
// Nothing else of ~/.claude is read or changed, and no secret goes in it: the hook reads the token from the app's .env.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { HOOK_EVENTS } from './claude-hook.mjs'

export const PLUGIN = 'och-office'
const AUTHOR = 'OpenCode Harbor'

/** The command each hook runs. `target` is where Claude Code runs, `app` where this app (and its node) lives. */
export function hookCommand({ app, target, node, script, distro }) {
  const fwd = (v) => v.replaceAll('\\', '/')
  if (target === app || (target !== 'windows' && app !== 'windows')) return { command: `"${fwd(node)}" "${fwd(script)}" --official` }
  if (target === 'windows') {
    // Claude Code on Windows, the app in WSL: the hook runs inside the distribution (PowerShell is always there).
    if (![distro, node, script].every((v) => /^[A-Za-z0-9_./ -]+$/.test(v ?? ''))) return null
    return { command: `wsl.exe -d "${distro}" -- bash -c "exec '${node}' '${script}' --official"`, shell: 'powershell' }
  }
  // Claude Code in WSL, the app on Windows: Windows node through WSL interop. Its transcripts are read via \\wsl.localhost.
  if (!/^[A-Za-z0-9_. -]+$/.test(distro ?? '')) return null
  const unix = (p) => p.replace(/^([A-Za-z]):[\\/]/, (_, d) => `/mnt/${d.toLowerCase()}/`).replaceAll('\\', '/')
  return { command: `"${unix(node)}" "${script.replaceAll('\\', '/')}" --official --distro "${distro}"` }
}

/** The plugin's files, by path inside its folder. */
export function pluginFiles(hook, version) {
  const entry = { type: 'command', ...hook, async: true, timeout: 20 }
  return {
    '.claude-plugin/plugin.json': `${JSON.stringify({
      name: PLUGIN, version,
      description: 'Shows your Claude Code sessions in the OpenCode Harbor Office and counts the tokens of your subscription. Remove with: och claude office remove',
      author: { name: AUTHOR },
    }, null, 2)}\n`,
    'hooks/hooks.json': `${JSON.stringify({ hooks: Object.fromEntries(HOOK_EVENTS.map((e) => [e, [{ hooks: [entry] }]])) }, null, 2)}\n`,
  }
}

const folder = (claudeDir) => path.join(claudeDir, 'skills', PLUGIN)

// Before the rename to OpenCode Harbor the plugin was `oc-manager-office`, written by "OC Manager". An install that has
// it is moved to the new name by `och start` (refresh): the new one is written and the old one removed, so the hooks
// never run twice.
export const LEGACY_PLUGIN = 'oc-manager-office'
const LEGACY_AUTHORS = ['OC Manager', 'OpenCode Manager']
const legacyFolder = (claudeDir) => path.join(claudeDir, 'skills', LEGACY_PLUGIN)

/** 'absent', 'ours' (written by the old name of this app) or 'other' (never touched). */
export function legacyPluginState(claudeDir) {
  const dir = legacyFolder(claudeDir)
  if (!fs.existsSync(dir)) return 'absent'
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, '.claude-plugin', 'plugin.json'), 'utf8'))
    return manifest.name === LEGACY_PLUGIN && LEGACY_AUTHORS.includes(manifest.author?.name) ? 'ours' : 'other'
  } catch { return 'other' }
}

/** Removes only the files the old plugin had, then its folders if they are left empty. */
export function removeLegacyPlugin(claudeDir) {
  if (legacyPluginState(claudeDir) !== 'ours') return false
  const dir = legacyFolder(claudeDir)
  for (const f of ['.claude-plugin/plugin.json', 'hooks/hooks.json']) fs.rmSync(path.join(dir, f), { force: true })
  for (const d of [path.join(dir, '.claude-plugin'), path.join(dir, 'hooks'), dir]) try { fs.rmdirSync(d) } catch { /* has other files */ }
  return true
}

/** 'absent', 'ours' or 'other' (a folder with that name that this app did not write: never touched). */
export function pluginState(claudeDir) {
  const dir = folder(claudeDir)
  if (!fs.existsSync(dir)) return 'absent'
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, '.claude-plugin', 'plugin.json'), 'utf8'))
    return manifest.name === PLUGIN && manifest.author?.name === AUTHOR ? 'ours' : 'other'
  } catch { return 'other' }
}

/** Writes (or rewrites) the plugin. Returns 'written', 'same' or the reason it was not. */
export function installPlugin(claudeDir, files) {
  if (!fs.existsSync(claudeDir)) return 'no Claude Code here'
  if (pluginState(claudeDir) === 'other') return `${folder(claudeDir)} exists and is not ours`
  const dir = folder(claudeDir)
  const same = Object.entries(files).every(([f, text]) => { try { return fs.readFileSync(path.join(dir, f), 'utf8') === text } catch { return false } })
  if (same) return 'same'
  for (const [f, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true })
    fs.writeFileSync(path.join(dir, f), text)
  }
  return 'written'
}

/** Removes only the files this app wrote, then the folders if they are left empty. */
export function removePlugin(claudeDir) {
  if (pluginState(claudeDir) !== 'ours') return false
  const dir = folder(claudeDir)
  for (const f of ['.claude-plugin/plugin.json', 'hooks/hooks.json']) fs.rmSync(path.join(dir, f), { force: true })
  for (const d of [path.join(dir, '.claude-plugin'), path.join(dir, 'hooks'), dir]) try { fs.rmdirSync(d) } catch { /* has other files */ }
  return true
}

const out = (cmd, args) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: 30_000, cwd: cmd.endsWith('.exe') ? '/mnt/c' : undefined, env: { ...process.env, WSL_UTF8: '1' } })
  return r.status === 0 ? `${r.stdout}`.replace(/\r|\0/g, '').trim() : ''
}

/** Where Claude Code keeps its settings on this computer: this side, and the other one (Windows from WSL, or WSL from
 *  Windows). Each with its side and, for WSL seen from Windows, the distribution. */
export function claudeHomes(host) {
  const homes = [{ side: host, label: host === 'windows' ? 'Windows' : host === 'wsl' ? 'WSL' : 'Linux', dir: path.join(os.homedir(), '.claude'),
    distro: process.env.WSL_DISTRO_NAME }]
  if (host === 'wsl') {
    const win = out('cmd.exe', ['/d', '/c', 'echo %USERPROFILE%'])
    const unix = win && !win.includes('%') ? out('wslpath', ['-u', win]) : ''
    if (unix) homes.push({ side: 'windows', label: 'Windows', dir: path.join(unix, '.claude') })
  }
  if (host === 'windows') {
    const distro = out('wsl.exe', ['-l', '-q']).split('\n').map((s) => s.trim()).find((s) => s && !s.startsWith('docker-desktop'))
    const home = distro && out('wsl.exe', ['-d', distro, '--', 'bash', '-c', 'printf %s "$HOME"'])
    if (home) homes.push({ side: 'wsl', label: `WSL (${distro})`, dir: `\\\\wsl.localhost\\${distro}${home.replaceAll('/', '\\')}\\.claude`, distro })
  }
  return homes
}

/** Installs, refreshes or removes the plugin everywhere Claude Code is. Returns [label, result] pairs.
 *  `refresh` only rewrites a plugin already installed (after an update, or when node moved). */
export function officePlugin(action, { host, root, node = process.execPath, version }) {
  const script = path.join(root, 'scripts', 'claude-hook.mjs')
  const results = []
  for (const h of claudeHomes(host)) {
    if (action === 'status') { results.push([h.label, fs.existsSync(h.dir) ? pluginState(h.dir) : 'no Claude Code']); continue }
    if (action === 'remove') { results.push([h.label, removePlugin(h.dir) ? 'removed' : 'not installed']); continue }
    const legacy = fs.existsSync(h.dir) && legacyPluginState(h.dir) === 'ours'
    if (action === 'refresh' && pluginState(h.dir) !== 'ours' && !legacy) continue
    const distro = h.side === 'wsl' && host === 'windows' ? h.distro : process.env.WSL_DISTRO_NAME
    const hook = hookCommand({ app: host, target: h.side, node, script, distro })
    const result = hook ? installPlugin(h.dir, pluginFiles(hook, version)) : 'paths with unusual characters: not installed'
    if (legacy && hook && ['written', 'same'].includes(result)) removeLegacyPlugin(h.dir)
    results.push([h.label, legacy && result === 'written' ? 'moved to och-office' : result])
  }
  return results
}

// The status line that reports the Claude plan's limits (`och claude limits install`). Unlike the plugin it lives
// in <home>/.claude/settings.json, so it is only written on request, only when there is no status line yet (or it is
// ours), and only the `statusLine` key is touched: the rest of the file is kept as it was.
const STATUS_SCRIPT = 'claude-statusline.mjs'

/** 'absent', 'ours', 'other' (a status line of the user's: never replaced) or 'unreadable' (not plain JSON). */
export function statusLineState(claudeDir) {
  let text
  try { text = fs.readFileSync(path.join(claudeDir, 'settings.json'), 'utf8') } catch { return 'absent' }
  try {
    const line = JSON.parse(text).statusLine
    if (!line) return 'absent'
    return typeof line.command === 'string' && line.command.includes(STATUS_SCRIPT) ? 'ours' : 'other'
  } catch { return 'unreadable' }
}

function editSettings(claudeDir, change) {
  const file = path.join(claudeDir, 'settings.json')
  let text = '{}\n'
  try { text = fs.readFileSync(file, 'utf8') } catch { /* no file yet */ }
  const settings = JSON.parse(text)
  change(settings)
  const out = `${JSON.stringify(settings, null, 2)}\n`
  if (out === text) return 'same'
  fs.writeFileSync(file, out)
  return 'written'
}

/** Writes the status line. Returns 'written', 'same' or why it was not. */
export function installStatusLine(claudeDir, command) {
  if (!fs.existsSync(claudeDir)) return 'no Claude Code here'
  const state = statusLineState(claudeDir)
  if (state === 'other') return 'you already have a status line: left as it is'
  if (state === 'unreadable') return 'settings.json is not plain JSON: left as it is'
  return editSettings(claudeDir, (s) => { s.statusLine = { type: 'command', command } })
}

export function removeStatusLine(claudeDir) {
  if (statusLineState(claudeDir) !== 'ours') return false
  editSettings(claudeDir, (s) => { delete s.statusLine })
  return true
}

/** Installs, removes or shows the status line everywhere Claude Code is. Returns [label, result] pairs. */
export function limitsStatusLine(action, { host, root, node = process.execPath }) {
  const script = path.join(root, 'scripts', STATUS_SCRIPT)
  return claudeHomes(host).map((h) => {
    if (action === 'status') return [h.label, fs.existsSync(h.dir) ? statusLineState(h.dir) : 'no Claude Code']
    if (action === 'remove') return [h.label, removeStatusLine(h.dir) ? 'removed' : 'not installed']
    const distro = h.side === 'wsl' && host === 'windows' ? h.distro : process.env.WSL_DISTRO_NAME
    const run = hookCommand({ app: host, target: h.side, node, script, distro })
    return [h.label, run ? installStatusLine(h.dir, run.command.replace(/ --official( --distro "[^"]*")?/, '')) : 'paths with unusual characters: not installed']
  })
}
