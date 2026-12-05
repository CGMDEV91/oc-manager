import { useState, type ReactNode } from 'react'
import { Section } from '../components/accordion'
import { HELP } from '../components/help'
import { Icon } from '../components/icons'
import { Select } from '../components/select'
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
    <li className="flex gap-3">
      <span aria-hidden="true" className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-sm font-bold" style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}>{n}</span>
      <div className="min-w-0 flex-1 space-y-2">
        <h2 className="pt-0.5 font-semibold">{title}</h2>
        {children}
      </div>
    </li>
  )
}

/** Using one of the dashboard's models from Claude Code, in three steps. */
export default function ClaudeCode() {
  const { data: aliases, error, reload } = useLoad<Alias[]>('/aliases')
  const { data: app } = useLoad<Partial<AppInfo>>('/claude/launcher')
  const [picked, setPicked] = useState('')
  const [failed, setFailed] = useState<string | null>(null)
  const usable = aliases?.filter((a) => a.claude_code === 'ready' || a.claude_code === 'off') ?? []
  const model = usable.find((a) => a.alias_id === picked) ?? usable.find((a) => a.claude_default) ?? usable.find((a) => a.claude_code === 'ready') ?? usable[0]
  const ready = model?.claude_code === 'ready'
  const known = app?.dir ? (app as AppInfo) : null

  const turnOn = async () => {
    setFailed(null)
    try {
      await api('/settings', 'PUT', { claude_bridge: true })
      await reload()
    } catch (e) { setFailed((e as Error).message) }
  }

  return (
    <Page title="Claude Code" help={HELP.claude} subtitle="Use one of these models in Claude Code. Your normal Claude and your subscription stay as they are.">
      <ErrorBox error={error ?? failed} />
      <Card>
        {aliases && !usable.length ? <p>There is no model Claude Code can use. <a className="link" href="#accounts">Add an account</a> first.</p> : (
          <ol className="space-y-6 text-sm">
            <Step n={1} title="Choose the model">
              {model && (
                <div className="max-w-md">
                  <Select label="Model" value={model.alias_id} onChange={setPicked} options={usable.map((a) => ({ value: a.alias_id, label: a.display_name }))} />
                </div>
              )}
              {model && !ready && (
                <div className="notice risk-review space-y-2">
                  <p>This is not a Claude model, so its requests have to be translated. Translation is off.</p>
                  <button type="button" className="btn btn-primary" onClick={() => void turnOn()}>Turn translation on</button>
                  <p className="modal-hint">With these models there is no thinking or web search.</p>
                </div>
              )}
            </Step>
            {model && ready && (known?.distro ? (
              <>
                <Step n={2} title="Create the shortcut (once per model)">
                  <p>Press the button, open <b>PowerShell</b>, paste with <b>Ctrl+V</b> and press <b>Enter</b>. Choose your project folder when it asks.</p>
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
            ))}
          </ol>
        )}
      </Card>

      {model && ready && known && (
        <Section title="I use the terminal in Linux or WSL" note="Claude Code must be installed there">
          <p>Download the launcher, put it in your project folder and run <code className="break-all">bash claude-{model.alias_id}.sh</code></p>
          <button type="button" className="btn self-start" onClick={() => save(`claude-${model.alias_id}.sh`, shellLauncher(known, model.alias_id))}><Icon name="download" size={14} />Download launcher</button>
          <p>Or stay on your subscription and only ask this app's models when you want: run <code>{APP} delegate install</code> once, in the app's folder.</p>
        </Section>
      )}
    </Page>
  )
}
