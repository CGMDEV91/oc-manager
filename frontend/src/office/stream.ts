/** Live activity from the backend (server-sent events). EventSource reconnects on its own after a dropped
 *  connection; after an HTTP error it gives up, so this retries with a growing delay. */
import { api } from '../services/api'
import type { OfficeEvent, SessionSnapshot } from './types'

export type StreamStatus = 'connecting' | 'live' | 'reconnecting'
export type StreamHandlers = {
  snapshot: (sessions: SessionSnapshot[]) => void
  event: (event: OfficeEvent) => void
  status: (status: StreamStatus) => void
}

export const BACKOFF_MS = [1000, 2000, 5000, 10_000]
const STREAM_URL = '/api/office/stream'

const parse = (message: Event) => {
  try { return JSON.parse((message as MessageEvent).data) } catch { return null }
}

/** Returns a function that closes the connection for good. */
export function connectOffice(on: StreamHandlers): () => void {
  let source: EventSource | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  let failures = 0
  let closed = false

  const open = () => {
    if (closed || typeof EventSource === 'undefined') return
    source = new EventSource(STREAM_URL, { withCredentials: true })
    source.onopen = () => { failures = 0; on.status('live') }
    source.addEventListener('snapshot', (m) => { const d = parse(m); if (d) on.snapshot(d.sessions) })
    source.addEventListener('office', (m) => { const d = parse(m); if (d) on.event(d) })
    source.onerror = () => {
      on.status('reconnecting')
      if (source?.readyState !== 2 /* CLOSED */) return
      source.close()
      const wait = BACKOFF_MS[Math.min(failures++, BACKOFF_MS.length - 1)]
      timer = setTimeout(() => {
        // A plain request tells an expired session apart: a 401 sends the user to the login page.
        api('/office/state').catch(() => undefined).finally(open)
      }, wait)
    }
  }

  on.status('connecting')
  open()
  return () => { closed = true; clearTimeout(timer); source?.close() }
}
