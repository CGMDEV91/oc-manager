import { useState } from 'react'
import { api, providerLabel, type Account, type Alias } from '../services/api'
import { useLoad } from '../hooks/useLoad'
import { claudeCommand, save, shellLauncher, type AppInfo } from '../services/launchers'
import { Command } from './Command'
import { Icon } from './icons'
import { Segmented } from './ui'

type S = { auto_switch_free?: boolean; autoswitch_order?: number[]; autoswitch_excluded?: number[]; autoswitch_smart?: boolean; autoswitch_note?: boolean; repair_tool_calls?: boolean }
type Score = { alias_id: string; display_name: string; account: string; score: number; reliability: number; speed: number; headroom: number; limited: boolean; latency_ms: number | null; answers: number }

export const AUTOSWITCH_MODEL = 'och-autoswitch'

const pct = (x: number) => `${Math.round(x * 100)}%`

/** How Autoswitch orders the free models: the person's order, or the smart score. The models in the order they would be
 *  tried right now, with what the score is made of. */
function Order({ smart, note, save: saveValues, busy }: { smart: boolean; note: boolean; save: (v: S) => Promise<void>; busy: boolean }) {
  const { data } = useLoad<Score[]>('/autoswitch/scores', 20000)
  const scores = Array.isArray(data) ? data : []
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-3">
        <b className="text-sm">Order</b>
        <Segmented label="Autoswitch order" value={smart ? 'smart' : 'yours'} options={[['yours', 'Your order'], ['smart', 'Smart']]}
          onChange={(v) => { if (!busy) void saveValues({ autoswitch_smart: v === 'smart' }) }} />
      </div>
      <p className="muted text-xs">
        {smart ? 'Smart: first the model that worked best in the last 24 hours (50% answers without error, 30% speed, 20% quota left; much lower for 10 minutes after a limit). A conversation stays on the same model for 30 minutes.'
          : 'Your order: the accounts below, first to last. A model the provider says has nothing left is skipped, and one with under 10% left goes last.'}
      </p>
      {scores.length > 0 && (
        <ol className="space-y-1 text-xs" data-testid="autoswitch-scores">
          {scores.map((x, i) => (
            <li key={x.alias_id} className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
              <span className="muted w-4 text-right">{i + 1}</span>
              <span className="min-w-0 font-medium">{x.account} / {x.display_name}</span>
              {smart && <span className="chip mono" title="score">{x.score.toFixed(2)}</span>}
              <span className="muted">{x.answers >= 3 ? `${pct(x.reliability)} ok` : 'few answers yet'} · {x.latency_ms != null ? `${(x.latency_ms / 1000).toFixed(1)} s` : 'speed unknown'} · {pct(x.headroom)} left{x.limited ? ' · limited lately' : ''}</span>
            </li>
          ))}
        </ol>
      )}
      <label className="flex cursor-pointer items-center gap-2 text-xs">
        <input type="checkbox" checked={note} disabled={busy} onChange={(e) => void saveValues({ autoswitch_note: e.target.checked })} />
        Tell the new model when Autoswitch moves a conversation (one system line)
      </label>
    </div>
  )
}

/** Account priority: which free accounts Autoswitch uses, with their models, in the order they are tried (drag to reorder). */
function Pool({ order, excluded, save: saveValues, busy }: { order: number[]; excluded: number[]; save: (v: S) => Promise<void>; busy: boolean }) {
  const { data } = useLoad<Account[]>('/accounts')
  const { data: aliases } = useLoad<Alias[]>('/aliases')
  const [dragging, setDragging] = useState<number | null>(null)
  const [over, setOver] = useState<number | null>(null)
  const free = (Array.isArray(data) ? data : []).filter((a) => a.tier === 'free' && a.enabled)
  const rank = (id: number) => (order.includes(id) ? order.indexOf(id) : order.length + id)
  const list = [...free].sort((a, b) => rank(a.id) - rank(b.id))
  if (!data) return null
  const ids = list.map((a) => a.id)
  const models = (id: number) => (Array.isArray(aliases) ? aliases : []).filter((m) => m.account_id === id && m.enabled)
  const reorder = (from: number, to: number) => {
    if (from === to) return Promise.resolve()
    const next = ids.filter((x) => x !== from)
    next.splice(next.indexOf(to), 0, from)
    return saveValues({ autoswitch_order: next })
  }
  const move = (i: number, by: -1 | 1) => {   // the same as a drag, for the keyboard
    const next = [...ids]
    ;[next[i], next[i + by]] = [next[i + by], next[i]]
    return saveValues({ autoswitch_order: next })
  }
  const toggle = (id: number) => saveValues({ autoswitch_excluded: excluded.includes(id) ? excluded.filter((x) => x !== id) : [...excluded, id] })
  const used = list.filter((a) => !excluded.includes(a.id)).length
  return (
    <details className="rounded-lg border border-[var(--border)] p-3">
      <summary className="cursor-pointer font-semibold">Account priority <span className="muted text-sm font-normal">· {used} of {list.length} in use</span></summary>
      {!list.length ? <p className="muted mt-2 text-sm">There are no free accounts yet. <a className="link" href="#accounts">Add one</a> to use Autoswitch.</p> : (
        <div className="mt-3 space-y-2">
          <p className="muted text-sm">Drag the accounts into the order to try them, and untick the ones to leave out. It stays on the first that can answer. To try a provider first, put its accounts at the top. Paid accounts never appear here.</p>
          <ol className="space-y-1">
            {list.map((a, i) => {
              const on = !excluded.includes(a.id)
              const ms = models(a.id)
              return (
                <li key={a.id} draggable={!busy} aria-label={`${a.display_name}, position ${i + 1}`}
                  onDragStart={(e) => { setDragging(a.id); e.dataTransfer?.setData('text/plain', String(a.id)) }}
                  onDragOver={(e) => { e.preventDefault(); setOver(a.id) }}
                  onDragLeave={() => setOver((o) => (o === a.id ? null : o))}
                  onDrop={(e) => { e.preventDefault(); const from = dragging; setDragging(null); setOver(null); if (from !== null) void reorder(from, a.id) }}
                  onDragEnd={() => { setDragging(null); setOver(null) }}
                  className="model-row cursor-grab items-start"
                  style={{ opacity: dragging === a.id ? 0.5 : 1, outline: over === a.id && dragging !== a.id ? '2px dashed var(--accent)' : undefined }}>
                  <span aria-hidden className="muted select-none pt-0.5" title="Drag to reorder">⠿</span>
                  <input type="checkbox" className="mt-1" checked={on} disabled={busy} aria-label={`Use ${a.display_name} in Autoswitch`} onChange={() => void toggle(a.id)} />
                  <span className="min-w-0 flex-1" style={{ opacity: on ? 1 : 0.55 }}>
                    <span className="block break-words font-medium">{i + 1}. {a.display_name} <span className="muted text-xs font-normal">· {providerLabel(a.provider).replace(' (API key)', '')}</span></span>
                    <span className="mt-1 flex flex-wrap gap-1">
                      {ms.length ? ms.map((m) => <span key={m.alias_id} className="chip" title={m.upstream_model}>{m.upstream_model}</span>)
                        : <span className="muted text-xs">No model yet: add one in Accounts, or it is skipped.</span>}
                    </span>
                  </span>
                  <span className="flex flex-none gap-1">
                    <button type="button" className="btn btn-sm" disabled={busy || i === 0} aria-label={`Move ${a.display_name} up`} onClick={() => void move(i, -1)}>↑</button>
                    <button type="button" className="btn btn-sm" disabled={busy || i === list.length - 1} aria-label={`Move ${a.display_name} down`} onClick={() => void move(i, 1)}>↓</button>
                  </span>
                </li>
              )
            })}
          </ol>
        </div>
      )}
    </details>
  )
}

/** How to use the virtual model from Claude Code: the command to copy, and a script to download. */
function ClaudeCodeUse() {
  const { data: app } = useLoad<Partial<AppInfo>>('/claude/launcher')
  const known = app?.dir ? (app as AppInfo) : null
  return (
    <div className="space-y-2">
      <p className="text-sm">In <b>Claude Code</b>, run this in a terminal. It starts Claude Code with Autoswitch as its model:</p>
      <Command text={claudeCommand(AUTOSWITCH_MODEL)} />
      {known && (
        <button type="button" className="btn btn-sm" onClick={() => save(`claude-${AUTOSWITCH_MODEL}.sh`, shellLauncher(known, AUTOSWITCH_MODEL))}>
          <Icon name="download" size={13} />Download script (.sh)
        </button>
      )}
      <p className="muted text-xs">The script holds no key: put it in your project folder and run <code>bash claude-{AUTOSWITCH_MODEL}.sh</code>. It stops working when you turn Autoswitch off here.</p>
    </div>
  )
}

/** The switch for OpenCode Harbor Autoswitch, a model of its own that uses the free accounts one after another. The models of
 *  each account never jump: turning this off only makes the Autoswitch model answer with an error that says it is off. */
export function AutoSwitch({ compact = false }: { compact?: boolean }) {
  const { data, reload, error } = useLoad<S>('/settings')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  if (!data) return error ? <p className="text-xs" role="alert" style={{ color: 'var(--bad)' }}>{error}</p> : null
  const on = data.auto_switch_free === true

  const set = async (values: S): Promise<void> => {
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
    <div className="space-y-3">
      <label className="flex cursor-pointer items-start gap-3">
        <button type="button" role="switch" aria-checked={on} disabled={busy} onClick={() => void set({ auto_switch_free: !on })}
          aria-label="OpenCode Harbor Autoswitch"
          className="relative mt-0.5 h-6 w-11 flex-none rounded-full border border-[var(--border-strong)] transition-colors"
          style={{ background: on ? 'var(--accent)' : 'var(--surface-2)' }}>
          <span className="absolute top-0.5 h-5 w-5 rounded-full bg-white transition-[left]" style={{ left: on ? '22px' : '2px' }} />
        </button>
        <span className="min-w-0">
          <span className="block font-semibold">OpenCode Harbor Autoswitch</span>
          <span className="muted block text-sm">
            {on ? 'On: the model “OpenCode Harbor Autoswitch” answers with your free accounts, one after another: when one hits a limit, the next one takes over. It never uses a paid account.'
              : 'Off: the model “OpenCode Harbor Autoswitch” answers with an error that says it is off. Every other model uses only its own account.'}
          </span>
        </span>
      </label>
      {on && !compact && (
        <div className="ml-14 space-y-3">
          <p className="text-sm"><b>In OpenCode</b>, open <code>/models</code> and pick <b>OpenCode Harbor Autoswitch</b> (restart OpenCode after the first sync). Pick another model whenever you want to use one account only.</p>
          <Order smart={data.autoswitch_smart === true} note={data.autoswitch_note === true} save={set} busy={busy} />
          <Pool order={data.autoswitch_order ?? []} excluded={data.autoswitch_excluded ?? []} save={set} busy={busy} />
          <ClaudeCodeUse />
          <p className="muted text-xs">It uses the free accounts across providers, oldest first, and stays on one until it is limited. Usage shows which account answered, and the reply carries it in <code>x-och-routed-via</code>. Keep to each provider's terms: every account must be your own.</p>
        </div>
      )}
      {problem && <p role="alert" className="text-xs" style={{ color: 'var(--bad)' }}>{problem}</p>}
    </div>
  )
}
