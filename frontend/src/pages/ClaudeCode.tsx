import { useState } from 'react'
import { Section } from '../components/accordion'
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

const INSTALLERS = [
  { value: 'windows', label: 'Windows: shortcut on the desktop (recommended)' },
  { value: 'terminal', label: 'Windows: command for a terminal' },
  { value: 'linux', label: 'Linux or WSL: launcher script' },
  { value: 'skill', label: 'Your normal Claude: ask another model only when you want' },
] as const
type Installer = typeof INSTALLERS[number]['value']

/** What to do for the chosen kind of installer. */
function Install({ kind, app, model }: { kind: Installer; app: AppInfo; model: Alias }) {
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
      <p>Or download a launcher, put it in your project folder and run <code className="break-all">bash claude-{model.alias_id}.sh</code></p>
      <button type="button" className="btn self-start" onClick={() => save(`claude-${model.alias_id}.sh`, shellLauncher(app, model.alias_id))}><Icon name="download" size={14} />Download launcher</button>
    </>
  )
  if (kind === 'skill') return (
    <p>You stay on your subscription. Run <code className="break-all">{APP} delegate install</code> once in the app's folder, then ask Claude, for example, "ask another model to review this". It is not tied to the selected model.</p>
  )
  if (!app.distro) return <p>This option needs the app to run in WSL.</p>
  if (kind === 'terminal') return (
    <>
      <p>Copy the command, paste it into <b>PowerShell</b> and press <b>Enter</b>: Claude Code starts with <b>{model.display_name}</b> in that terminal.</p>
      {where('C:\\Users\\you\\my-project')}
      <CopyButton key={`ps-${model.alias_id}-${folder}`} primary label="Copy command" text={windowsCommand(app, model.alias_id, folder)} />
      <p className="modal-hint">When you close Claude, the same terminal goes back to your subscription. This app must be running.</p>
    </>
  )
  return (
    <>
      <p>Press the button, open <b>PowerShell</b>, paste with <b>Ctrl+V</b> and press <b>Enter</b>. Choose your project folder when it asks.</p>
      <CopyButton key={model.alias_id} primary label="Copy command" text={windowsShortcut(app, model.alias_id, model.display_name)} />
      <p>Then double click the new <b>Claude</b> icon on your desktop. This app must be running.</p>
      <p className="modal-hint">To go back to your subscription, close that window and open Claude as always. A shortcut made before the last update does not show in the Office: create it again.</p>
    </>
  )
}

/** Everything about Claude Code in one place: which models it may use, and the installer for the selected one. */
export default function ClaudeCode() {
  const { data: aliases, error, reload } = useLoad<Alias[]>('/aliases', 15000)
  const { data: settings, reload: reread } = useLoad<{ claude_bridge: boolean }>('/settings')
  const { data: app } = useLoad<Partial<AppInfo>>('/claude/launcher')
  const [picked, setPicked] = useState('')
  const [kind, setKind] = useState<Installer>('windows')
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
      <div className="space-y-3 text-sm">
        <Section title="1. Enable models in Claude Code" note={aliases ? `${ready.length} enabled` : undefined}>
          <label className="flex items-start gap-3">
            <input type="checkbox" className="mt-1" checked={!!settings?.claude_bridge} onChange={(e) => void change(() => api('/settings', 'PUT', { claude_bridge: e.target.checked }))} />
            <span>
              <span className="block font-semibold">Let Claude Code use Gemini, OpenRouter and OpenAI models</span>
              <span className="muted block text-xs">Their requests are translated, without thinking or web search. Pressing Enable below turns this on.</span>
            </span>
          </label>
          {aliases?.length === 0 && <p>There are no models yet. <a className="link" href="#accounts">Add an account</a> first.</p>}
          {!!aliases?.length && <p className="muted text-xs">Enable the models you want and select the one to install.</p>}
          <ul className="space-y-2">
            {aliases?.map((a) => <Row key={a.id} a={a} selected={model?.alias_id === a.alias_id} onSelect={() => setPicked(a.alias_id)} onUse={(on) => use(a, on)} />)}
          </ul>
        </Section>
        <Section title="2. Create an installer" note={model?.display_name ?? 'Enable a model first'}>
          {!model && <p>Enable a model in step 1 first.</p>}
          {model && !known && <p>Prepare the app once: in its folder run <code>{APP} models</code>, then reload this page.</p>}
          {model && known && (
            <>
              <p>For <b>{model.display_name}</b></p>
              <label className="block">
                <span className="mb-1 block font-semibold">Installer</span>
                <select className="input" value={kind} onChange={(e) => setKind(e.target.value as Installer)}>
                  {INSTALLERS.map((i) => <option key={i.value} value={i.value}>{i.label}</option>)}
                </select>
              </label>
              <Install kind={kind} app={known} model={model} />
            </>
          )}
        </Section>
      </div>
    </Page>
  )
}
