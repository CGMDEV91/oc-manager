/** The relay's session cookie: which tunnel this browser may reach, until when, signed with COOKIE_SECRET.
 *  Nothing is stored: a valid signature is the whole session. */
import { same } from './protocol.mjs'

export const COOKIE = '__Host-ocm_relay'
export const SESSION_S = 12 * 3600

async function sign(secret: string, text: string) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(text))
  return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

export async function makeCookie(secret: string, hash: string, now = Date.now()) {
  const body = `${hash}.${Math.floor(now / 1000) + SESSION_S}`
  return `${COOKIE}=${body}.${await sign(secret, body)}; Path=/; Max-Age=${SESSION_S}; HttpOnly; Secure; SameSite=Strict`
}

export const clearCookie = () => `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict`

/** The token hash of a valid, unexpired cookie, or null. */
export async function readCookie(secret: string, header: string | null, now = Date.now()) {
  const value = header?.split(';').map((c) => c.trim()).find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1)
  const m = value?.match(/^([0-9a-f]{64})\.(\d{1,12})\.([0-9a-f]{64})$/)
  if (!m || Number(m[2]) * 1000 <= now) return null
  return same(await sign(secret, `${m[1]}.${m[2]}`), m[3]) ? m[1] : null
}

/** The Cookie header without ours: the app behind the tunnel never sees it. */
export const withoutRelayCookie = (header: string) =>
  header.split(';').map((c) => c.trim()).filter((c) => c && !c.startsWith(`${COOKIE}=`)).join('; ')
