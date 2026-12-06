import { useState, type ReactNode } from 'react'
import { Section } from '../components/accordion'
import { HELP } from '../components/help'
import { Icon } from '../components/icons'
import { Card, ErrorBox, Page } from '../components/ui'
import { useLoad } from '../hooks/useLoad'
import { api, type Alias } from '../services/api'
import { save, shellLauncher, windowsShortcut, type AppInfo } from '../services/launchers'

const APP = 'node scripts/oc-manager.mjs claude'

function CopyButton({ text, label, primary }: { text: string; label: string; primary?: boolean }) {
  const [state, setState] = useState<string | null>(null)
  const copy = () => navigator.clipboard.writeText(text).then(() => setState('Copied'), () => setState('The browser did not allow copying'))
  return <button type="button" className={`btn ${primary ? 'btn-primary' : ''}`} onClick={() => void copy()}>{state === 'Copied' && <Icon name="check" size={14} />}{state ?? label}</button>
}

function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <div className="flex gap-3">
      <span aria-hidden="true" className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-sm font-bold" style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}>{n}</span>
      <div className="min-w-0 flex-1 space-y-2">
        <h2 className="pt-0.5 font-semibold">{title}</h2>
        {children}
      </div>
    </div>
  )
}

const STATE = { ready: 'Enabled', off: 'Not enabled', unsupported: 'Not supported', disabled: 'Model disabled', key_rejected: 'Key rejected' } as const

/** One model: select it when it is enabled, or enable it right here. */
function Row({ a, selected, onSelect, onUse }: { a: Alias; selected: boolean; onSelect: () => void; onUse: (enabled: boolean) => void }) {
  const state = a.claude_code ?? 'ready'
  const claude = a.section === 'Claude'
  return (
    <li className={`model-row ${selected ? 'is-selected' : ''}`}>
      <label className="flex min-w-0 flex-[1_1_12rem] cursor-pointer items-center gap-3">
        <input type="radio" name="claude-model" checked={selected} disabled={state !== 'ready'} onChange={onSelect} />
        <span className="min-w-0">
          <span className="block break-words font-medium">{a.display_name}</span>
          <span className="muted block text-xs">{a.section}</span>
        </span>
      </label>
      <span className="chip whitespace-nowrap"><span aria-hidden style={{ color: state === 'ready' ? 'var(--ok, #34c77b)' : 'var(--muted)' }}>●</span> {STATE[state]}</span>
      {!claude && (state === 'ready' || state === 'off') && (
        <button type="button" className={`btn btn-sm ${state === 'off' ? 'btn-primary' : ''}`} aria-label={`${state === 'off' ? 'Enable' : 'Disable'} ${a.display_name}`} onClick={() => onUse(state === 'off')}>
          {state === 'off' ? 'Enable' : 'Disable'}
        </button>
      )}
    </li>
  )
}

/** Everything about Claude Code in one place: which models it may use, and the shortcut for the selected one. */
export default function ClaudeCode() {
  const { data: aliases, error, reload } = useLoad<Alias[]>('/aliases', 15000)
  const { data: settings, reload: reread } = useLoad<{ claude_bridge: boolean }>('/settings')
  const { data: app } = useLoad<Partial<AppInfo>>('/claude/launcher')
  const [picked, setPicked] = useState('')
  const [failed, setFailed] = useState<string | null>(null)
  const ready = aliases?.filter((a) => a.claude_code === 'ready') ?? []
  const model = ready.find((a) => a.alias_id === picked) ?? ready[0]
  const known = app?.dir ? (app as AppInfo) : null

  const change = async (action: () => Promise<unknown>) => {
    setFailed(null)
    try {
      await action()
      await Promise.all([reload(), reread()])
    } catch (e) { setFailed((e as Error).message) }
  }
  const use = (a: Alias, enabled: boolean) => void change(async () => {
    await api(`/aliases/${a.id}/claude-code`, 'PUT', { enabled })
    if (enabled) setPicked(a.alias_id)
  })

  return (
    <Page title="Claude Code" help={HELP.claude} subtitle="Choose which models Claude Code can use. Your normal Claude and your subscription stay as they are.">
      <ErrorBox error={error ?? failed} />
      <Card>
        <label className="flex items-start gap-3">
          <input type="checkbox" className="mt-1" checked={!!settings?.claude_bridge} onChange={(e) => void change(() => api('/settings', 'PUT', { claude_bridge: e.target.checked }))} />
          <span>
            <span className="block font-semibold">Let Claude Code use Gemini, OpenRouter and OpenAI models</span>
            <span className="muted block text-xs">Their requests are translated, without thinking or web search. Pressing Enable below turns this on.</span>
          </span>
        </label>
      </Card>

      <div className="space-y-4 text-sm">
        <Card>
          <Step n={1} title="Enable and select a model">
            {aliases?.length === 0 && <p>There are no models yet. <a className="link" href="#accounts">Add an account</a> first.</p>}
            <ul className="space-y-2">
              {aliases?.map((a) => <Row key={a.id} a={a} selected={model?.alias_id === a.alias_id} onSelect={() => setPicked(a.alias_id)} onUse={(on) => use(a, on)} />)}
            </ul>
          </Step>
        </Card>
        {model && (
          <Card>
            <div className="space-y-6">
              {known?.distro ? (
                <>
                  <Step n={2} title="Create the shortcut (once per model)">
                    <p>For <b>{model.display_name}</b>: press the button, open <b>PowerShell</b>, paste with <b>Ctrl+V</b> and press <b>Enter</b>. Choose your project folder when it asks.</p>
                    <CopyButton key={model.alias_id} primary label="Copy command" text={windowsShortcut(known, model.alias_id, model.display_name)} />
                  </Step>
                  <Step n={3} title="Work">
                    <p>Double click the new <b>Claude</b> icon on your desktop. This app must be running.</p>
                    <p className="modal-hint">To go back to your subscription, close that window and open Claude as always. Nothing else to undo.</p>
                  </Step>
                </>
              ) : (
                <Step n={2} title="Prepare the app (once)">
                  <p>In the app's folder run <code>{APP} models</code>, then reload this page.</p>
                </Step>
              )}
            </div>
          </Card>
        )}
      </div>

      {model && known && (
        <Section title="I use the terminal in Linux or WSL" note="Claude Code must be installed there">
          <p>Download the launcher, put it in your project folder and run <code className="break-all">bash claude-{model.alias_id}.sh</code></p>
          <button type="button" className="btn self-start" onClick={() => save(`claude-${model.alias_id}.sh`, shellLauncher(known, model.alias_id))}><Icon name="download" size={14} />Download launcher</button>
          <p>Or stay on your subscription and only ask this app's models when you want: run <code>{APP} delegate install</code> once, in the app's folder.</p>
        </Section>
      )}
    </Page>
  )
}
