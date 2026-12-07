// The Office for the user's own Claude Code (official app and CLI, on their subscription): a hooks-only plugin in
// <home>/.claude/skills/oc-manager-office, which Claude Code loads by itself as `oc-manager-office@skills-dir` in the
// terminal and in the desktop app. Only written when the user says yes (installer or `oc-manager claude office install`).
// Nothing else of ~/.claude is read or changed, and no secret goes in it: the hook reads the token from the app's .env.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { HOOK_EVENTS } from './claude-hook.mjs'

export const PLUGIN = 'oc-manager-office'
const AUTHOR = 'OC Manager'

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
      description: 'Shows your Claude Code sessions in the OC Manager Office and counts the tokens of your subscription. Remove with: oc-manager claude office remove',
      author: { name: AUTHOR },
    }, null, 2)}\n`,
    'hooks/hooks.json': `${JSON.stringify({ hooks: Object.fromEntries(HOOK_EVENTS.map((e) => [e, [{ hooks: [entry] }]])) }, null, 2)}\n`,
  }
}

const folder = (claudeDir) => path.join(claudeDir, 'skills', PLUGIN)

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
    if (action === 'refresh' && pluginState(h.dir) !== 'ours') continue
    const distro = h.side === 'wsl' && host === 'windows' ? h.distro : process.env.WSL_DISTRO_NAME
    const hook = hookCommand({ app: host, target: h.side, node, script, distro })
    results.push([h.label, hook ? installPlugin(h.dir, pluginFiles(hook, version)) : 'paths with unusual characters: not installed'])
  }
  return results
}
