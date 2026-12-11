import { useEffect, useRef, useState } from 'react'
import { setConnectionHandler, type Link } from '../services/api'
import { Icon } from './icons'

export const BACK_MS = 4000
/** While something is wrong, how often the website is asked whether the computer is back. */
export const RETRY_MS = 3000
/** While all is well, how often it is asked anyway: a dashboard left alone also learns the computer has gone. */
export const HEARTBEAT_MS = 20_000
/** How long the computer may stay away (a restart of OpenCode Harbor, a short network cut) before the session ends. */
export const GIVE_UP_MS = 20_000

type Session = { connected?: boolean; state?: 'ok' | 'none' | 'ended' | 'offline' }

/** What the website says about this browser's session: its state, or `network` when it cannot be asked. */
async function askWebsite(): Promise<Link | 'ended'> {
  try {
    const r = await fetch('/__ocm/session', { cache: 'no-store', credentials: 'include' })
    if (!r.ok) return 'network'
    const s = (await r.json()) as Session
    if (s.connected) return 'ok'
    return s.state === 'offline' ? 'offline' : 'ended'
  } catch {
    return 'network'
  }
}

/** Only through remote access: says when the computer stops answering and when it is back. If it stays away, the
 *  session ends and the browser goes to the website's home page, which says the connection has ended. A device with
 *  no network just waits: that is not the computer's doing. */
export function RemoteConnection() {
  const [state, setState] = useState<Link | 'back'>('ok')
  const current = useRef<Link>('ok')
  const awaySince = useRef<number | null>(null)

  useEffect(() => {
    let live = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const show = (link: Link) => {
      if (link === 'offline') awaySince.current ??= Date.now()
      else awaySince.current = null   // answered, or this device is the one without network: start again
      if (link === current.current) return
      const was = current.current
      current.current = link
      setState(link === 'ok' ? (was === 'ok' ? 'ok' : 'back') : link)
      schedule()
    }
    const check = async () => {
      const said = await askWebsite()
      if (!live) return
      if (said === 'ended') { location.assign('/?remote=ended'); return }
      show(said)
      if (said === 'offline' && awaySince.current !== null && Date.now() - awaySince.current >= GIVE_UP_MS) {
        location.assign('/__ocm/logout?why=lost')
        return
      }
      schedule()
    }
    function schedule() {
      clearTimeout(timer)
      if (live) timer = setTimeout(check, current.current === 'ok' ? HEARTBEAT_MS : RETRY_MS)
    }
    setConnectionHandler(show)
    schedule()
    return () => { live = false; clearTimeout(timer); setConnectionHandler(() => {}) }
  }, [])

  useEffect(() => {
    if (state !== 'back') return
    const t = setTimeout(() => setState('ok'), BACK_MS)
    return () => clearTimeout(t)
  }, [state])

  if (state === 'ok') return null
  const bad = state !== 'back'
  const color = `var(${bad ? '--bad' : '--good'})`
  const text = state === 'offline' ? 'Your computer is not answering: OpenCode Harbor stopped there or Remote was turned off. Waiting for it…'
    : state === 'network' ? 'No connection from this device. Trying again…'
      : 'Connected again.'
  return (
    <div role={bad ? 'alert' : 'status'} className="card anim-in fixed right-4 top-4 z-50 flex max-w-[min(92vw,420px)] items-center gap-2 py-3 text-sm"
      style={{ borderColor: `color-mix(in srgb, ${color} 55%, transparent)`, background: 'var(--bg)' }}>
      <Icon name={bad ? 'alert' : 'check'} size={16} style={{ flex: 'none', color }} />
      {text}
    </div>
  )
}
