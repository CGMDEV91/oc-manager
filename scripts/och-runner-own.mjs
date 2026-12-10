// The person's own OpenCode providers (in their global OpenCode config), offered to the chat's Claude Code too.
// The config is only read. A key written as {env:NAME} is taken from this runner's environment; the key goes to this
// app's server in memory, over the local connection, and is never written anywhere.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/** JSON with // and /* comments and trailing commas (OpenCode accepts them), without touching strings. */
export function parseJsonc(text) {
  let out = ''
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === '"') {
      let j = i + 1
      while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1
      out += text.slice(i, j + 1)
      i = j
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++
      out += '\n'
    } else if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2)
      i = end < 0 ? text.length : end + 1
    } else out += c
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, '$1'))
}

export const slug = (id) => String(id).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'provider'

/** [{ id, slug, name, baseURL, key, models: [{ id, name }] }] of the OpenAI-compatible providers with an address. */
export function ownProviders({ env = process.env, home = os.homedir() } = {}) {
  const dir = env.XDG_CONFIG_HOME ? path.join(env.XDG_CONFIG_HOME, 'opencode') : path.join(home, '.config', 'opencode')
  let config = null
  for (const name of ['opencode.json', 'opencode.jsonc']) {
    try { config = parseJsonc(fs.readFileSync(path.join(dir, name), 'utf8')); break } catch { /* next */ }
  }
  const out = []
  for (const [id, p] of Object.entries(config?.provider ?? {})) {
    const options = p?.options ?? {}
    if (typeof options.baseURL !== 'string' || !/^https?:\/\//.test(options.baseURL)) continue
    if (p.npm && p.npm !== '@ai-sdk/openai-compatible') continue   // only Chat Completions can be bridged
    let key = typeof options.apiKey === 'string' ? options.apiKey : ''
    const ref = /^\{env:([A-Za-z_][A-Za-z0-9_]*)\}$/.exec(key)
    if (ref) key = env[ref[1]] ?? ''
    if (/^\{(env|file):/.test(key)) key = ''
    const models = Object.entries(p.models ?? {}).slice(0, 200).map(([mid, m]) => ({ id: mid, name: String(m?.name ?? mid).slice(0, 120) }))
    if (!models.length) continue
    out.push({ id, slug: slug(id), name: String(p.name ?? id).slice(0, 120), baseURL: options.baseURL.replace(/\/+$/, ''), key, models })
    if (out.length >= 20) break
  }
  return out
}
