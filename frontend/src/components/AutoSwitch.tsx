import { useState } from 'react'
import { api } from '../services/api'
import { useLoad } from '../hooks/useLoad'

type S = { auto_switch_free?: boolean; auto_switch_other_models?: boolean }

/** The one switch for jumping between free accounts. Off until the person turns it on; it never touches a paid account. */
export function AutoSwitch({ compact = false }: { compact?: boolean }) {
  const { data, reload, error } = useLoad<S>('/settings')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  if (!data) return error ? <p className="text-xs" role="alert" style={{ color: 'var(--bad)' }}>{error}</p> : null
  const on = data.auto_switch_free === true
  const others = data.auto_switch_other_models !== false

  const set = async (values: S) => {
    setBusy(true)
    setProblem(null)
    try {
      await api('/settings', 'PUT', values)
      await reload()
    } catch (e) {
      setProblem((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-2">
      <label className="flex cursor-pointer items-start gap-3">
        <button type="button" role="switch" aria-checked={on} disabled={busy} onClick={() => void set({ auto_switch_free: !on })}
          aria-label="Switch to another free account when one hits a limit"
          className="relative mt-0.5 h-6 w-11 flex-none rounded-full border border-[var(--border-strong)] transition-colors"
          style={{ background: on ? 'var(--accent)' : 'var(--surface-2)' }}>
          <span className="absolute top-0.5 h-5 w-5 rounded-full bg-white transition-[left]" style={{ left: on ? '22px' : '2px' }} />
        </button>
        <span className="min-w-0">
          <span className="block font-semibold">Jump to another free account when one hits a limit</span>
          <span className="muted block text-sm">
            {on ? 'On: a request that a free account cannot answer goes to the next free account, and OpenCode keeps working. It never goes to, or leaves, a paid account.'
              : 'Off: each model uses only its own account. When it is limited you pick another model yourself.'}
          </span>
        </span>
      </label>
      {on && !compact && (
        <label className="muted ml-14 flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1" checked={others} disabled={busy} onChange={() => void set({ auto_switch_other_models: !others })} />
          <span>When no other free account has the same model, use a different free model (one that can do what the request needs).</span>
        </label>
      )}
      {on && !compact && (
        <p className="muted ml-14 text-xs">It applies to chat requests that OpenCode sends through OC Manager, between accounts of the same provider. Usage still shows which account answered, and the reply carries it in <code>x-ocm-routed-via</code>. Keep to each provider's terms: every account must be your own.</p>
      )}
      {problem && <p role="alert" className="text-xs" style={{ color: 'var(--bad)' }}>{problem}</p>}
    </div>
  )
}
