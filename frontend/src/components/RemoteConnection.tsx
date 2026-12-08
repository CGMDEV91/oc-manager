import { useEffect, useRef, useState } from 'react'
import { setConnectionHandler } from '../services/api'
import { Icon } from './icons'

export const BACK_MS = 4000

/** Only through remote access: says when the computer stops answering, and when it is back. */
export function RemoteConnection() {
  const [state, setState] = useState<'ok' | 'lost' | 'back'>('ok')
  const lost = useRef(false)
  useEffect(() => {
    setConnectionHandler((ok) => {
      if (ok === !lost.current) return
      lost.current = !ok
      setState(ok ? 'back' : 'lost')
    })
    return () => setConnectionHandler(() => {})
  }, [])
  useEffect(() => {
    if (state !== 'back') return
    const t = setTimeout(() => setState('ok'), BACK_MS)
    return () => clearTimeout(t)
  }, [state])
  if (state === 'ok') return null
  const bad = state === 'lost'
  const color = `var(${bad ? '--bad' : '--good'})`
  return (
    <div role={bad ? 'alert' : 'status'} className="card anim-in fixed right-4 top-4 z-50 flex max-w-[min(92vw,420px)] items-center gap-2 py-3 text-sm"
      style={{ borderColor: `color-mix(in srgb, ${color} 55%, transparent)`, background: 'var(--bg)' }}>
      <Icon name={bad ? 'alert' : 'check'} size={16} style={{ flex: 'none', color }} />
      {bad ? 'Lost the connection to your computer. Trying again…' : 'Connected again.'}
    </div>
  )
}
