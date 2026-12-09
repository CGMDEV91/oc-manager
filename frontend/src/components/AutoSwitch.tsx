import { useState } from 'react'
import { api } from '../services/api'
import { useLoad } from '../hooks/useLoad'
import { claudeCommand, save, shellLauncher, type AppInfo } from '../services/launchers'
import { Command } from './Command'
import { Icon } from './icons'

type S = { auto_switch_free?: boolean }

export const AUTOSWITCH_MODEL = 'ocm-autoswitch'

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

/** The switch for OC Manager Autoswitch, a model of its own that uses the free accounts one after another. The models of
 *  each account never jump: turning this off only makes the Autoswitch model answer with an error that says it is off. */
export function AutoSwitch({ compact = false }: { compact?: boolean }) {
  const { data, reload, error } = useLoad<S>('/settings')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  if (!data) return error ? <p className="text-xs" role="alert" style={{ color: 'var(--bad)' }}>{error}</p> : null
  const on = data.auto_switch_free === true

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
    <div className="space-y-3">
      <label className="flex cursor-pointer items-start gap-3">
        <button type="button" role="switch" aria-checked={on} disabled={busy} onClick={() => void set({ auto_switch_free: !on })}
          aria-label="OC Manager Autoswitch"
          className="relative mt-0.5 h-6 w-11 flex-none rounded-full border border-[var(--border-strong)] transition-colors"
          style={{ background: on ? 'var(--accent)' : 'var(--surface-2)' }}>
          <span className="absolute top-0.5 h-5 w-5 rounded-full bg-white transition-[left]" style={{ left: on ? '22px' : '2px' }} />
        </button>
        <span className="min-w-0">
          <span className="block font-semibold">OC Manager Autoswitch</span>
          <span className="muted block text-sm">
            {on ? 'On: the model “OC Manager Autoswitch” answers with your free accounts, one after another: when one hits a limit, the next one takes over. It never uses a paid account.'
              : 'Off: the model “OC Manager Autoswitch” answers with an error that says it is off. Every other model uses only its own account.'}
          </span>
        </span>
      </label>
      {on && !compact && (
        <div className="ml-14 space-y-3">
          <p className="text-sm"><b>In OpenCode</b>, open <code>/models</code> and pick <b>OC Manager Autoswitch</b> (restart OpenCode after the first sync). Pick another model whenever you want to use one account only.</p>
          <ClaudeCodeUse />
          <p className="muted text-xs">It uses the free accounts across providers, oldest first, and stays on one until it is limited. Usage shows which account answered, and the reply carries it in <code>x-ocm-routed-via</code>. Keep to each provider's terms: every account must be your own.</p>
        </div>
      )}
      {problem && <p role="alert" className="text-xs" style={{ color: 'var(--bad)' }}>{problem}</p>}
    </div>
  )
}
