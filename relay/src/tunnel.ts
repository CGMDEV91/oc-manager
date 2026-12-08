/** One Durable Object per tunnel, named by the hash of its token. It holds the agent's WebSocket (hibernating while
 *  nothing happens) and passes requests through it. It stores nothing and logs no bodies or headers. */
import { DurableObject } from 'cloudflare:workers'
import { offlinePage, plain } from './pages'
import { frames, MAX_IN_FLIGHT, parse, PING, PONG, tunnelId, unframe, type Pairs } from './protocol.mjs'
import type { Env } from './index'

export const HEADERS_TIMEOUT_MS = 30_000
const IDLE_TIMEOUT_MS = 60_000
const STREAM_MAX_MS = 3600_000

type Pending = {
  answer: (res: Response) => void
  stream?: ReadableStreamDefaultController<Uint8Array>
  timer: ReturnType<typeof setTimeout>
  sse: boolean
}

export class Tunnel extends DurableObject<Env> {
  private pending = new Map<number, Pending>()
  private nextId = crypto.getRandomValues(new Uint32Array(1))[0]
  private failures = { count: 0, until: 0, strikes: 0 }

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    // Heartbeats are answered by the platform: they do not wake a hibernating object.
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(PING, PONG))
  }

  /** Brute force guard, used on the instance named after the caller's IP. Kept in memory: while someone is trying,
   *  the object stays alive. Returns the seconds left to wait, 0 when another try is allowed. */
  async locked(): Promise<number> {
    return Math.max(0, Math.ceil((this.failures.until - Date.now()) / 1000))
  }

  async failed(): Promise<void> {
    if (++this.failures.count < 5) return
    this.failures = { count: 0, strikes: this.failures.strikes + 1, until: Date.now() + Math.min(3600, 60 * 2 ** this.failures.strikes) * 1000 }
  }

  async succeeded(): Promise<void> {
    this.failures = { count: 0, until: 0, strikes: 0 }
  }

  async online(): Promise<boolean> {
    return this.agent() !== undefined
  }

  private agent(): WebSocket | undefined {
    // 1 = open. A socket that is closing is still listed.
    return this.ctx.getWebSockets('agent').find((ws) => ws.readyState === 1)
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url)
    const hash = request.headers.get('x-ocm-hash') ?? ''
    if (url.pathname === '/__ocm/agent') return this.acceptAgent()
    return this.forward(request, url, hash)
  }

  private acceptAgent(): Response {
    const [client, server] = Object.values(new WebSocketPair())
    for (const old of this.ctx.getWebSockets('agent')) old.close(4000, 'replaced by a newer agent')
    this.ctx.acceptWebSocket(server, ['agent'])
    return new Response(null, { status: 101, webSocket: client })
  }

  private async forward(request: Request, url: URL, hash: string): Promise<Response> {
    const agent = this.agent()
    if (!agent) return offlinePage(tunnelId(hash))
    if (this.pending.size >= MAX_IN_FLIGHT) return plain('Too many requests at once', 429)

    const headers: Pairs = JSON.parse(request.headers.get('x-ocm-forward') ?? '[]')
    const body = new Uint8Array(await request.arrayBuffer())
    const id = (this.nextId = (this.nextId + 1) >>> 0)

    return new Promise<Response>((answer) => {
      const timer = setTimeout(() => this.drop(id, 504), HEADERS_TIMEOUT_MS)
      this.pending.set(id, { answer, timer, sse: false })
      try {
        agent.send(JSON.stringify({ t: 'req', id, enc: 'none', method: request.method, url: url.pathname + url.search, headers, body: body.length > 0 }))
        if (body.length) for (const part of frames(id, body)) agent.send(part)
      } catch {
        this.drop(id, 502)
      }
    })
  }

  /** Gives up on a request: an error page if nothing was answered yet, a broken stream otherwise. */
  private drop(id: number, status: number, tellAgent = true) {
    const p = this.pending.get(id)
    if (!p) return
    this.pending.delete(id)
    clearTimeout(p.timer)
    if (tellAgent) try { this.agent()?.send(JSON.stringify({ t: 'abort', id })) } catch { /* already gone */ }
    if (p.stream) try { p.stream.error(new Error('tunnel closed')) } catch { /* already closed */ }
    else p.answer(plain(status === 504 ? 'Your computer took too long to answer' : 'The tunnel could not complete the request', status))
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
    if (typeof message === 'string') {
      const m = parse(message)
      if (!m) return
      const p = this.pending.get(m.id)
      if (!p) return
      if (m.t === 'err') return this.drop(m.id, m.status, false)
      if (m.t !== 'res' || p.stream) return
      clearTimeout(p.timer)
      p.sse = m.headers.some(([k, v]) => k === 'content-type' && v.startsWith('text/event-stream'))
      p.timer = setTimeout(() => this.drop(m.id, 504), p.sse ? STREAM_MAX_MS : IDLE_TIMEOUT_MS)
      const empty = m.status === 204 || m.status === 205 || m.status === 304
      const stream = new ReadableStream<Uint8Array>({
        start: (controller) => { p.stream = controller },
        // The browser left: the agent stops reading from the local server.
        cancel: () => {
          p.stream = undefined
          this.pending.delete(m.id)
          clearTimeout(p.timer)
          try { this.agent()?.send(JSON.stringify({ t: 'abort', id: m.id })) } catch { /* gone */ }
        },
      })
      p.answer(new Response(empty ? null : stream, { status: m.status, headers: new Headers(m.headers) }))
      return
    }
    const part = unframe(message)
    if (!part) return
    const p = this.pending.get(part.id)
    if (!p?.stream) return
    try {
      if (part.bytes.length) p.stream.enqueue(part.bytes.slice())
      if (part.last) p.stream.close()
    } catch { /* the reader is gone */ }
    if (part.last) { clearTimeout(p.timer); this.pending.delete(part.id) }
    else if (!p.sse) { clearTimeout(p.timer); p.timer = setTimeout(() => this.drop(part.id, 504), IDLE_TIMEOUT_MS) }
  }

  async webSocketClose(ws: WebSocket, code: number) {
    try { ws.close(1000) } catch { /* already closed */ }
    if (!this.agent()) for (const id of [...this.pending.keys()]) this.drop(id, 502, false)
  }

  async webSocketError(ws: WebSocket) {
    await this.webSocketClose(ws, 1011)
  }
}
