// The Office for the user's own Codex (CLI, desktop app and IDE, on their ChatGPT plan): our entries in
// <home>/.codex/hooks.json. Only written when the user says yes (`oc-manager codex office install`). The file is merged,
// never replaced: hooks of your own are kept, and removing takes out only the entries that run our script.
// Codex asks you to review new hooks once (`/hooks` in the CLI) before it runs them.
import fs from 'node:fs'
import path from 'node:path'
import { HOOK_EVENTS } from './codex-hook.mjs'
import { claudeHomes, hookCommand } from './claude-office-plugin.mjs'

export const SCRIPT = 'codex-hook.mjs'

/** Where Codex keeps its hooks on this computer: this side and the other one, like Claude Code's homes. */
export function codexHomes(host, env = process.env) {
  return claudeHomes(host).map((h) => ({ ...h, dir: h.side === host && env.CODEX_HOME ? env.CODEX_HOME : h.dir.replace(/\.claude$/, '.codex') }))
}

const file = (dir) => path.join(dir, 'hooks.json')
const isOurs = (handler) => typeof handler?.command === 'string' && handler.command.includes(SCRIPT)
const readHooks = (dir) => {
  try { return { json: JSON.parse(fs.readFileSync(file(dir), 'utf8')), exists: true } } catch (e) { return e.code === 'ENOENT' ? { json: {}, exists: false } : null }
}

/** 'absent', 'ours' or 'unreadable' (a hooks.json that is not valid JSON: never touched). */
export function hooksState(dir) {
  const read = readHooks(dir)
  if (!read) return 'unreadable'
  const groups = Object.values(read.json?.hooks ?? {}).flat()
  return groups.some((g) => (g?.hooks ?? []).some(isOurs)) ? 'ours' : 'absent'
}

const withoutOurs = (hooks) => Object.fromEntries(Object.entries(hooks ?? {}).map(([event, groups]) => [event,
  (Array.isArray(groups) ? groups : []).map((g) => ({ ...g, hooks: (g?.hooks ?? []).filter((h) => !isOurs(h)) })).filter((g) => g.hooks.length)]).filter(([, g]) => g.length))

/** Adds (or refreshes) our entries. Returns 'written', 'same' or the reason it was not. */
export function installHooks(dir, hook) {
  if (!fs.existsSync(dir)) return 'no Codex here'
  const read = readHooks(dir)
  if (!read) return `${file(dir)} is not valid JSON: left as it is`
  const entry = { type: 'command', ...hook, async: true, timeout: 20 }
  const hooks = withoutOurs(read.json.hooks)
  for (const e of HOOK_EVENTS) hooks[e] = [...(hooks[e] ?? []), { hooks: [entry] }]
  const next = `${JSON.stringify({ ...read.json, hooks }, null, 2)}\n`
  if (read.exists && fs.readFileSync(file(dir), 'utf8') === next) return 'same'
  fs.writeFileSync(file(dir), next)
  return 'written'
}

/** Removes only our entries, and the file if nothing else is left in it. */
export function removeHooks(dir) {
  const read = readHooks(dir)
  if (!read || hooksState(dir) !== 'ours') return false
  const hooks = withoutOurs(read.json.hooks)
  const { hooks: _gone, ...rest } = read.json
  if (!Object.keys(hooks).length && !Object.keys(rest).length) fs.rmSync(file(dir), { force: true })
  else fs.writeFileSync(file(dir), `${JSON.stringify(Object.keys(hooks).length ? { ...rest, hooks } : rest, null, 2)}\n`)
  return true
}

/** Installs, refreshes or removes the hooks everywhere Codex is. Returns [label, result] pairs. */
export function codexOffice(action, { host, root, node = process.execPath }) {
  const script = path.join(root, 'scripts', SCRIPT)
  const results = []
  for (const h of codexHomes(host)) {
    if (action === 'status') { results.push([h.label, fs.existsSync(h.dir) ? hooksState(h.dir) : 'no Codex']); continue }
    if (action === 'remove') { results.push([h.label, removeHooks(h.dir) ? 'removed' : 'not installed']); continue }
    if (action === 'refresh' && hooksState(h.dir) !== 'ours') continue
    const distro = h.side === 'wsl' && host === 'windows' ? h.distro : process.env.WSL_DISTRO_NAME
    const cmd = hookCommand({ app: host, target: h.side, node, script, distro })
    results.push([h.label, cmd ? installHooks(h.dir, { ...cmd, command: cmd.command.replace(' --official', '') }) : 'paths with unusual characters: not installed'])
  }
  return results
}
