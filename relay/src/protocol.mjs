// The wire protocol between the relay (Cloudflare) and the agent (your computer): one WebSocket, many requests.
// Used by both sides, so there is a single implementation. Plain JavaScript with no dependencies.
//
// Text frames are JSON control messages; binary frames carry body bytes:
//   relay -> agent   {t:'req', id, enc, method, url, headers, body}   {t:'abort', id}
//   agent -> relay   {t:'res', id, enc, status, headers}              {t:'err', id, status}
//   both ways        binary: [uint32 id][uint8 flags][bytes]          flags & 1 = last piece of that body
//   heartbeat        the text 'ping', answered 'pong' without waking the relay
// `enc` is 'none' today. It is there so a later version can encrypt bodies from browser to agent.

export const VERSION = 1
export const CHUNK = 256 * 1024
export const MAX_REQUEST_BODY = 10 * 1024 * 1024
export const MAX_IN_FLIGHT = 32
export const PING = 'ping'
export const PONG = 'pong'
const HEAD = 5

/** Never forwarded: they describe one connection, not the request. */
const HOP = new Set(['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'proxy-connection',
  'te', 'trailer', 'transfer-encoding', 'upgrade', 'host', 'content-length', 'expect'])

/** Header pairs without the hop-by-hop ones, including any the Connection header names. */
export function forwardable(pairs) {
  const named = new Set(pairs.filter(([k]) => k.toLowerCase() === 'connection')
    .flatMap(([, v]) => String(v).split(',').map((x) => x.trim().toLowerCase())))
  return pairs.map(([k, v]) => [k.toLowerCase(), String(v)]).filter(([k]) => !HOP.has(k) && !named.has(k))
}

export function frame(id, bytes = new Uint8Array(0), last = false) {
  const out = new Uint8Array(HEAD + bytes.byteLength)
  new DataView(out.buffer).setUint32(0, id)
  out[4] = last ? 1 : 0
  out.set(bytes, HEAD)
  return out
}

/** @returns {{id:number,last:boolean,bytes:Uint8Array}|null} */
export function unframe(data) {
  const u = data instanceof Uint8Array ? data : new Uint8Array(data)
  if (u.byteLength < HEAD) return null
  return { id: new DataView(u.buffer, u.byteOffset, HEAD).getUint32(0), last: (u[4] & 1) === 1, bytes: u.subarray(HEAD) }
}

/** The body cut in pieces of at most CHUNK; the last one is flagged. An empty body is one empty last piece. */
export function* frames(id, bytes, last = true) {
  if (!bytes.byteLength) { if (last) yield frame(id, bytes, true); return }
  for (let at = 0; at < bytes.byteLength; at += CHUNK) {
    const part = bytes.subarray(at, at + CHUNK)
    yield frame(id, part, last && at + part.byteLength >= bytes.byteLength)
  }
}

const isId = (v) => Number.isInteger(v) && v >= 0 && v <= 0xffffffff
const isPairs = (v) => Array.isArray(v) && v.length <= 100
  && v.every((p) => Array.isArray(p) && p.length === 2 && p.every((x) => typeof x === 'string'))

/** A control message that has the shape above, or null. Nothing else from the other side is trusted. */
export function parse(text) {
  let m
  try { m = JSON.parse(text) } catch { return null }
  if (!m || typeof m !== 'object' || !isId(m.id)) return null
  if (m.t === 'abort') return m
  if (m.t === 'err') return Number.isInteger(m.status) && m.status >= 400 && m.status <= 599 ? m : null
  if (!isPairs(m.headers) || m.enc !== 'none') return null
  if (m.t === 'res') return Number.isInteger(m.status) && m.status >= 200 && m.status <= 599 ? m : null
  if (m.t === 'req') return typeof m.method === 'string' && /^[A-Z]{3,10}$/.test(m.method)
    && typeof m.url === 'string' && m.url.startsWith('/') && !m.url.startsWith('//') ? m : null
  return null
}

/** SHA-256 of a text, in hex. The relay knows a tunnel only by this, never by the token. */
export async function hashToken(token) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** The short name of a tunnel, for people to compare. */
export const tunnelId = (hash) => hash.slice(0, 12)

/** 32 random bytes in base64url. */
export function newToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

export const isToken = (t) => typeof t === 'string' && /^[A-Za-z0-9_-]{43}$/.test(t)

/** Compares two strings of the same alphabet without stopping at the first difference. */
export function same(a, b) {
  let diff = a.length ^ b.length
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0)
  return diff === 0
}
