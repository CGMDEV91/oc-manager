import { useState } from 'react'
import { Section } from '../components/accordion'
import { HELP } from '../components/help'
import { Select } from '../components/select'
import { Card, ErrorBox, Page } from '../components/ui'
import { useLoad } from '../hooks/useLoad'
import type { Alias } from '../services/api'
import { save, shellLauncher, windowsLauncher, windowsShortcut, type AppInfo } from '../services/launchers'

function Command({ text, label = 'Command' }: { text: string; label?: string }) {
  const [state, setState] = useState('Copy')
  const copy = () => navigator.clipboard.writeText(text).then(() => setState('Copied'), () => setState('Select it by hand'))
  return (
    <div className="flex items-start gap-2">
      <pre aria-label={label} className="mono min-w-0 flex-1 overflow-x-auto rounded-lg border border-[var(--border-strong)] p-2 text-xs">{text}</pre>
      <button type="button" className="btn btn-sm" onClick={() => void copy()}>{state}</button>
    </div>
  )
}

const APP = 'node scripts/oc-manager.mjs claude'

/** What to do, step by step, to use the dashboard's models from Claude Code and to go back. */
export default function ClaudeCode() {
  const { data: aliases, error } = useLoad<Alias[]>('/aliases')
  const { data: settings } = useLoad<{ public_base_url: string; claude_bridge: boolean }>('/settings')
  const [picked, setPicked] = useState('')
  const { data: app } = useLoad<Partial<AppInfo>>('/claude/launcher')
  const usable = aliases?.filter((a) => a.claude_code === 'ready') ?? []
  const model = usable.find((a) => a.alias_id === picked) ?? usable.find((a) => a.claude_default) ?? usable[0]
  const id = model?.alias_id ?? '<model-id>'
  const url = `${settings?.public_base_url ?? 'http://127.0.0.1:8787'}/anthropic`
  const powershell = [`$env:ANTHROPIC_BASE_URL = "${url}"`, '$env:ANTHROPIC_AUTH_TOKEN = "<FAM_API_TOKEN>"', '$env:ANTHROPIC_API_KEY = $null',
    ...['MODEL', 'SMALL_FAST_MODEL', 'DEFAULT_OPUS_MODEL', 'DEFAULT_SONNET_MODEL', 'DEFAULT_HAIKU_MODEL'].map((name) => `$env:ANTHROPIC_${name} = "${id}"`), 'claude'].join('\n')
  return (
    <Page title="Claude Code" help={HELP.claude} subtitle="Your subscription and this app's models, without mixing them up.">
      <ErrorBox error={error} />
      <Card>
        {usable.length ? (
          <div className="max-w-md">
            <Select label="Model for the commands below" value={id} onChange={setPicked} options={usable.map((a) => ({ value: a.alias_id, label: a.display_name }))} />
          </div>
        ) : <p>No model is ready for Claude Code. In <a className="link" href="#models">Models</a>, press <b>Use in Claude Code</b> on one.</p>}
        {model && app?.dir && app.distro && (
          <div className="mt-4 space-y-2 text-sm">
            <p className="font-semibold">Windows: a shortcut on your desktop (easiest)</p>
            <p>Copy this, paste it into PowerShell and press Enter. Choose your project folder when it asks. Then double click the new icon.</p>
            <div className="max-h-28 overflow-hidden"><Command label="Shortcut command" text={windowsShortcut(app as AppInfo, id, model.display_name)} /></div>
          </div>
        )}
        {model && (app?.dir ? (
          <div className="mt-3 flex flex-wrap gap-2">
            {app.distro && <button type="button" className="btn" onClick={() => save(`claude-${id}.cmd`, windowsLauncher(app as AppInfo, id))}>Download Windows launcher</button>}
            <button type="button" className="btn" onClick={() => save(`claude-${id}.sh`, shellLauncher(app as AppInfo, id))}>Download WSL / Linux launcher</button>
          </div>
        ) : <p className="mt-3 text-sm">For double-click launchers, run <code>{APP} models</code> once in the app's folder and reload.</p>)}
        {model && app?.dir && (
          <ul className="muted mt-2 list-disc pl-5 text-xs">
            <li>Put the file in the folder you want to work in. It holds no key; the app must be running.</li>
            <li><b>Windows launcher file</b>: double-click it (if it opens in an editor, use the shortcut instead). It uses the Claude Code installed in Windows. Windows may warn you because it was downloaded.</li>
            <li><b>WSL / Linux</b>: run <code>bash claude-{id}.sh</code>. Claude Code must be installed there too.</li>
          </ul>
        )}
        <p className="muted mt-2 text-xs">Only models marked Ready are listed. {settings && !settings.claude_bridge && 'Gemini, OpenRouter and OpenAI models need translation turned on first (Use in Claude Code, in Models).'}</p>
      </Card>

      <div className="space-y-3 text-sm">
        <Section tone="fill" title="Keep your subscription and ask another model" note="recommended">
          <p>You work in Claude Code as always. When you ask for another model, Claude starts a second session with it and brings back the answer.</p>
          <p><b>1.</b> Once, in the WSL or Linux terminal, inside the app's folder (<code>opencode-accounts-manager</code>):</p>
          <Command text={`${APP} delegate install`} />
          <p><b>2.</b> Close Claude Code and open it again.</p>
          <p><b>3.</b> Ask, for example: <i>"ask {model?.display_name ?? 'another model'} to review this function"</i>. Claude asks your permission before running it.</p>
          <p className="modal-hint">It adds one skill file to your <code>~/.claude/skills</code> folder and nothing else. Remove it with <code>{APP} delegate remove</code>. The other model only receives what is sent in that question. This works in the Claude Code of the same system where you ran step 1.</p>
        </Section>

        <Section tone="claude" title="A whole session on this app: terminal in WSL or Linux">
          <p><b>1.</b> Go to the app's folder and run:</p>
          <Command text={`${APP} --model ${id}`} />
          <p><b>2.</b> To work on another project, run it from that folder with the full path to <code>scripts/oc-manager.mjs</code>.</p>
          <p className="modal-hint">Only that session uses this app. Close it and run <code>claude</code> to be on your subscription.</p>
        </Section>

        <Section tone="files" title="A whole session on this app: Windows PowerShell">
          <p><b>1.</b> Start the app (in WSL). <b>2.</b> Open a new PowerShell window in your project. <b>3.</b> Replace <code>&lt;FAM_API_TOKEN&gt;</code> with the value in the app's <code>.env</code> file and run:</p>
          <Command label="PowerShell commands" text={powershell} />
          <p className="modal-hint">These values live only in that window. Close it to go back to your subscription. Not tested on Windows by this app.</p>
        </Section>

        <Section tone="keys" title="Claude desktop app">
          <p><b>1.</b> In the app menu: Help, Troubleshooting, <b>Enable Developer Mode</b>.</p>
          <p><b>2.</b> Developer, <b>Configure Third-Party Inference</b>, provider <b>Gateway</b>, credential <b>Static API key</b>, scheme <b>Bearer</b>.</p>
          <p><b>3.</b> Gateway base URL (without /v1):</p>
          <Command label="Gateway base URL" text={url} />
          <p><b>4.</b> Gateway API key: the value of <code>FAM_API_TOKEN</code> in the app's <code>.env</code> file.</p>
          <p><b>5.</b> Add the model ID to the model list, because the app only discovers Claude names by itself:</p>
          <Command label="Model ID" text={id} />
          <p><b>6.</b> <b>Apply Changes</b>. The app restarts.</p>
          <p className="modal-hint">This changes the whole desktop app, not one session. Not tested: it may not accept a local address or a model that is not Claude.</p>
        </Section>

        <Section title="Go back to your subscription">
          <p><b>Terminal or PowerShell:</b> close that session and run <code>claude</code> in a new window. Use <code>/status</code> inside it to check which login is active.</p>
          <p><b>Desktop app:</b> closing it is <b>not</b> enough, the gateway setting stays. Fully quit it, open it and choose to sign in with Claude.ai on the login screen. Anthropic's documentation does not describe the exact steps to remove the setting.</p>
        </Section>
      </div>
    </Page>
  )
}
