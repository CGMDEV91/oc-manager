import { useEffect, useState, type ReactNode } from 'react'
import { HELP } from '../components/help'
import { Icon } from '../components/icons'
import { ErrorBox, Page } from '../components/ui'
import { useLoad } from '../hooks/useLoad'
import { api, type Alias } from '../services/api'
import { save, shellCommand, shellLauncher, windowsCommand, windowsShortcut, type AppInfo } from '../services/launchers'

const APP = 'node scripts/oc-manager.mjs claude'

function CopyButton({ text, label, primary }: { text: string; label: string; primary?: boolean }) {
  const [state, setState] = useState<string | null>(null)
  const copy = () => navigator.clipboard.writeText(text).then(() => setState('Copied'), () => setState('The browser did not allow copying'))
  return <button type="button" className={`btn self-start ${primary ? 'btn-primary' : ''}`} onClick={() => void copy()}>{state === 'Copied' && <Icon name="check" size={14} />}{state ?? label}</button>
}

/** A command inside a sentence: shown apart, with a button that copies only the command. */
function Command({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  const copy = () => navigator.clipboard.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500) }, () => {})
  return (
    <span className="cmd">
      <code>{text}</code>
      <button type="button" className="cmd-copy" aria-label={`Copy ${text}`} title={copied ? 'Copied' : 'Copy command'} onClick={() => void copy()}>
        <Icon name={copied ? 'check' : 'copy'} size={13} />
      </button>
    </span>
  )
}

const STATE = { ready: 'Enabled', off: 'Not enabled', unsupported: 'Not supported', disabled: 'Model disabled', key_rejected: 'Key rejected' } as const

/** One model: enable or disable it for Claude Code. */
function Row({ a, onUse }: { a: Alias; onUse: (enabled: boolean) => void }) {
  const state = a.claude_code ?? 'ready'
  const claude = a.section === 'Claude'
  return (
    <li className={`model-row ${state === 'ready' ? 'is-selected' : ''}`}>
      <span className="min-w-0 flex-[1_1_12rem]">
        <span className="block break-words font-medium">{a.display_name}</span>
        <span className="muted block text-xs">{a.section}</span>
      </span>
      <span className="chip whitespace-nowrap"><span aria-hidden style={{ color: state === 'ready' ? 'var(--ok, #34c77b)' : 'var(--muted)' }}>●</span> {STATE[state]}</span>
      {!claude && (state === 'ready' || state === 'off') && (
        <button type="button" className={`btn btn-sm ${state === 'off' ? 'btn-primary' : ''}`} aria-label={`${state === 'off' ? 'Enable' : 'Disable'} ${a.display_name}`} onClick={() => onUse(state === 'off')}>
          {state === 'off' ? 'Enable' : 'Disable'}
        </button>
      )}
    </li>
  )
}

const LAUNCHERS = [
  { value: 'windows', label: 'Desktop shortcut on Windows (recommended)' },
  { value: 'terminal', label: 'Command for a Windows terminal' },
  { value: 'linux', label: 'Command for a Linux or WSL terminal' },
  { value: 'skill', label: 'Ask another model from your normal Claude' },
] as const
type Launcher = typeof LAUNCHERS[number]['value']

/** What to do for the chosen kind of launcher. */
function Install({ kind, app, model }: { kind: Launcher; app: AppInfo; model: Alias }) {
  const [folder, setFolder] = useState('')
  const where = (example: string) => (
    <label className="block">
      <span className="mb-1 block font-semibold">Project folder (optional)</span>
      <input className="input" value={folder} onChange={(e) => setFolder(e.target.value)} placeholder={example} />
      <span className="muted block text-xs">{folder.trim() ? 'Claude Code will start in this folder.' : 'Empty: Claude Code starts in the folder where your terminal is.'}</span>
    </label>
  )
  if (kind === 'linux') return (
    <>
      <p>Claude Code must be installed there. Copy the command and run it in a terminal: Claude Code starts with <b>{model.display_name}</b>.</p>
      {where('/home/you/my-project')}
      <CopyButton key={`sh-${model.alias_id}-${folder}`} primary label="Copy command" text={shellCommand(app, model.alias_id, folder)} />
      <p>Or download a script, put it in your project folder and run <Command text={`bash claude-${model.alias_id}.sh`} /></p>
      <button type="button" className="btn self-start" onClick={() => save(`claude-${model.alias_id}.sh`, shellLauncher(app, model.alias_id))}><Icon name="download" size={14} />Download script</button>
    </>
  )
  if (kind === 'skill') return (
    <p>You stay on your subscription. Run <Command text={`${APP} delegate install`} /> once in the app's folder, then ask Claude, for example, "ask another model to review this". It is not tied to the selected model.</p>
  )
  if (!app.distro) return <p>This option needs the app to run in WSL.</p>
  if (kind === 'terminal') return (
    <>
      <p>Copy the command, paste it into <b>PowerShell</b> or <b>Command Prompt</b> and press <b>Enter</b>: Claude Code starts with <b>{model.display_name}</b> in that terminal.</p>
      {where('C:\\Users\\you\\my-project')}
      <CopyButton key={`ps-${model.alias_id}-${folder}`} primary label="Copy command" text={windowsCommand(app, model.alias_id, folder)} />
      <p className="modal-hint">When you close Claude, the same terminal goes back to your subscription. This app must be running.</p>
    </>
  )
  return (
    <>
      <p>Press the button, open <b>PowerShell</b> or <b>Command Prompt</b>, paste with <b>Ctrl+V</b> and press <b>Enter</b>. Choose your project folder when it asks.</p>
      <CopyButton key={model.alias_id} primary label="Copy command" text={windowsShortcut(app, model.alias_id, model.display_name)} />
      <p>Then double click the new <b>Claude</b> icon on your desktop. This app must be running.</p>
      <p className="modal-hint">To go back to your subscription, close that window and open Claude as always. A shortcut made before the last update does not show in the Office: create it again.</p>
    </>
  )
}

type StepProps = { n: number; title: string; hint: string; status: ReactNode; open: boolean; done?: boolean; locked?: boolean; onToggle: () => void; children: ReactNode }

/** One numbered step: its header always says what it is for and where it stands; only one is open at a time. */
function Step({ n, title, hint, status, open, done, locked, onToggle, children }: StepProps) {
  return (
    <section className={`step-card ${open ? 'is-open' : ''} ${locked ? 'is-locked' : ''}`}>
      <button type="button" className="step-head" aria-expanded={open} disabled={locked} onClick={onToggle}>
        <span aria-hidden="true" className={`step-num ${done && !open ? 'is-done' : ''}`}>{done && !open ? <Icon name="check" size={16} /> : n}</span>
        <span className="min-w-0 flex-1">
          <span className="block font-semibold">{title}</span>
          <span className="muted block text-xs">{hint}</span>
        </span>
        <span className="chip">{status}</span>
        {!locked && <span className="step-toggle">{open ? 'Hide' : 'Open'}<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M2 4l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.6" /></svg></span>}
      </button>
      {open && <div className="step-body">{children}</div>}
    </section>
  )
}

/** Everything about Claude Code in one place: which models it may use, and the launcher for the selected one. */
export default function ClaudeCode() {
  const { data: aliases, error, reload } = useLoad<Alias[]>('/aliases', 15000)
  const { data: settings, reload: reread } = useLoad<{ claude_bridge: boolean }>('/settings')
  const { data: app } = useLoad<Partial<AppInfo>>('/claude/launcher')
  const [picked, setPicked] = useState('')
  const [kind, setKind] = useState<Launcher>('windows')
  const [failed, setFailed] = useState<string | null>(null)
  const ready = aliases?.filter((a) => a.claude_code === 'ready') ?? []
  const model = ready.find((a) => a.alias_id === picked) ?? ready[0]
  const known = app?.dir ? (app as AppInfo) : null
  const [open, setOpen] = useState<1 | 2 | null>(null)
  const loaded = aliases !== undefined && aliases !== null
  // First visit: step 1 while nothing is enabled, otherwise straight to the launcher.
  useEffect(() => { if (loaded) setOpen((o) => o ?? (ready.length ? 2 : 1)) }, [loaded, ready.length])
  const toggle = (n: 1 | 2) => setOpen((o) => (o === n ? null : n))

  const change = async (action: () => Promise<unknown>) => {
    setFailed(null)
    try {
      await action()
      await Promise.all([reload(), reread()])
    } catch (e) { setFailed((e as Error).message) }
  }
  const use = (a: Alias, enabled: boolean) => void change(async () => {
    await api(`/aliases/${a.id}/claude-code`, 'PUT', { enabled })
  })

  return (
    <Page title="Claude Code" help={HELP.claude} subtitle="Choose which models Claude Code can use. Your normal Claude and your subscription stay as they are.">
      <ErrorBox error={error ?? failed} />
      <div className="space-y-3 text-sm">
        <Step n={1} title="Enable models for Claude Code" hint="Turn on the models of your accounts that Claude Code may use." open={open === 1} done={ready.length > 0} onToggle={() => toggle(1)}
          status={ready.length ? `${ready.length} enabled` : 'None enabled yet'}>
          <label className="flex items-start gap-3">
            <input type="checkbox" className="mt-1" checked={!!settings?.claude_bridge} onChange={(e) => void change(() => api('/settings', 'PUT', { claude_bridge: e.target.checked }))} />
            <span>
              <span className="block font-semibold">Let Claude Code use Gemini, OpenRouter and OpenAI models</span>
              <span className="muted block text-xs">Their requests are translated, without thinking or web search. Pressing Enable below turns this on.</span>
            </span>
          </label>
          {aliases?.length === 0 && <p>There are no models yet. <a className="link" href="#accounts">Add an account</a> first.</p>}
          {!!aliases?.length && <p className="muted text-xs">Enable the models Claude Code may use. You choose which one to open in step 2.</p>}
          <ul className="space-y-2">
            {aliases?.map((a) => <Row key={a.id} a={a} onUse={(on) => use(a, on)} />)}
          </ul>
          {model && <button type="button" className="btn btn-primary self-start" onClick={() => setOpen(2)}>Next: create a launcher</button>}
        </Step>
        <Step n={2} title="Create a launcher" hint="Pick an enabled model and how you want to open Claude Code with it." open={open === 2} locked={!model} onToggle={() => toggle(2)}
          status={model ? `${ready.length} to choose from` : 'Enable a model first'}>
          {!model && <p>Enable a model in step 1 first.</p>}
          {model && !known && <p>Prepare the app once: in its folder run <Command text={`${APP} models`} />, then reload this page.</p>}
          {model && known && (
            <>
              <label className="block">
                <span className="mb-1 block font-semibold">Model</span>
                <select className="input" aria-label="Model" value={model.alias_id} onChange={(e) => setPicked(e.target.value)}>
                  {ready.map((a) => <option key={a.alias_id} value={a.alias_id}>{a.display_name}</option>)}
                </select>
              </label>
              <label className="block">
                <span className="mb-1 block font-semibold">Launcher</span>
                <select className="input" aria-label="Launcher" value={kind} onChange={(e) => setKind(e.target.value as Launcher)}>
                  {LAUNCHERS.map((i) => <option key={i.value} value={i.value}>{i.label}</option>)}
                </select>
              </label>
              <Install kind={kind} app={known} model={model} />
            </>
          )}
        </Step>
      </div>
    </Page>
  )
}
