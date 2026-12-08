/** OC Manager relay: your own reverse tunnel on Cloudflare. Browsers prove they hold the tunnel token, get a signed
 *  cookie, and their requests go to the agent on your computer. Nothing of the dashboard is stored here.
 *  Never log request bodies or headers. */
import { clearCookie, makeCookie, readCookie, withoutRelayCookie } from './cookie'
import { bouncePage, loginPage, plain } from './pages'
import { forwardable, hashToken, isToken, MAX_REQUEST_BODY, same, type Pairs } from './protocol.mjs'
import { Tunnel } from './tunnel'

export { Tunnel }

export interface Env {
  TUNNEL: DurableObjectNamespace<Tunnel>
  /** Signs the session cookie. `wrangler secret put COOKIE_SECRET`. */
  COOKIE_SECRET: string
  /** SHA-256 (hex) of the tunnel tokens this relay serves, separated by commas. `wrangler secret put ALLOWED_HASHES`. */
  ALLOWED_HASHES?: string
}

/** Only your tokens: someone else cannot use your relay, nor your free quota. */
function allowed(env: Env, hash: string) {
  const list = (env.ALLOWED_HASHES ?? '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean)
  return list.filter((h) => same(h, hash)).length > 0
}

const tunnel = (env: Env, hash: string) => env.TUNNEL.get(env.TUNNEL.idFromName(hash))

async function agentConnect(request: Request, env: Env) {
  if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') return plain('Expected a WebSocket', 426)
  const token = request.headers.get('authorization')?.replace(/^Bearer /, '') ?? ''
  if (!isToken(token)) return plain('Not allowed', 401)
  const hash = await hashToken(token)
  if (!allowed(env, hash)) return plain('Not allowed', 401)
  return tunnel(env, hash).fetch(new Request(request.url, { headers: { upgrade: 'websocket' } }))
}

async function login(request: Request, env: Env, url: URL) {
  if (request.method !== 'POST') return loginPage('', 200)
  // Same-origin forms only.
  const origin = request.headers.get('origin')
  if (origin && origin !== url.origin) return plain('Not allowed', 403)

  const limiter = env.TUNNEL.get(env.TUNNEL.idFromName(`ip:${request.headers.get('cf-connecting-ip') ?? 'local'}`))
  const wait = await limiter.locked()
  if (wait) return loginPage(`Too many attempts. Try again in ${wait} seconds.`, 429, { 'retry-after': String(wait) })

  if (Number(request.headers.get('content-length') ?? 0) > 1024) return plain('Too large', 413)
  const form = await request.formData().catch(() => null)
  const token = String(form?.get('token') ?? '').trim()
  const hash = isToken(token) ? await hashToken(token) : ''
  if (!hash || !allowed(env, hash)) {
    await limiter.failed()
    return loginPage('That token is not valid.')
  }
  await limiter.succeeded()
  return new Response(null, { status: 303, headers: { location: '/', 'set-cookie': await makeCookie(env.COOKIE_SECRET, hash), 'cache-control': 'no-store' } })
}

async function proxy(request: Request, env: Env, url: URL) {
  const hash = await readCookie(env.COOKIE_SECRET, request.headers.get('cookie'))
  if (!hash || !allowed(env, hash)) {
    if (request.headers.get('sec-fetch-site') === 'cross-site' && request.headers.get('sec-fetch-mode') === 'navigate') {
      return bouncePage(url.pathname + url.search)
    }
    return loginPage()
  }
  if (request.headers.get('upgrade')) return plain('WebSockets are not tunnelled', 501)
  if (Number(request.headers.get('content-length') ?? 0) > MAX_REQUEST_BODY) return plain('Request too large', 413)
  const body = request.body ? await request.arrayBuffer() : null
  if (body && body.byteLength > MAX_REQUEST_BODY) return plain('Request too large', 413)

  const headers: Pairs = []
  for (const [name, value] of forwardable([...request.headers])) {
    if (name.startsWith('cf-') || name.startsWith('x-ocm-hash') || name === 'x-ocm-forward' || name.startsWith('x-forwarded') || name === 'x-real-ip') continue
    const kept = name === 'cookie' ? withoutRelayCookie(value) : value
    if (kept) headers.push([name, kept])
  }
  const res = await tunnel(env, hash).fetch(new Request(request.url, {
    method: request.method,
    headers: { 'x-ocm-hash': hash, 'x-ocm-forward': JSON.stringify(headers) },
    body,
  }))

  // The app is served over plain HTTP at home; through the relay its cookies must only travel over HTTPS.
  const out = new Headers(res.headers)
  const cookies = out.getSetCookie()
  if (cookies.length) {
    out.delete('set-cookie')
    for (const c of cookies) out.append('set-cookie', /;\s*secure/i.test(c) ? c : `${c}; Secure`)
  }
  out.set('strict-transport-security', 'max-age=31536000')
  return new Response(res.body, { status: res.status, headers: out })
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url)
    if (!env.COOKIE_SECRET || env.COOKIE_SECRET.length < 32 || !env.ALLOWED_HASHES) {
      return plain('This relay is not set up yet. Run: oc-manager tunnel setup', 500)
    }
    switch (url.pathname) {
      case '/__ocm/agent': return agentConnect(request, env)
      case '/__ocm/login': return login(request, env, url)
      case '/__ocm/logout': return new Response(null, { status: 303, headers: { location: '/__ocm/login', 'set-cookie': clearCookie() } })
      default: return proxy(request, env, url)
    }
  },
} satisfies ExportedHandler<Env>
