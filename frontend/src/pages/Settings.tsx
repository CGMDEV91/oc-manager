import { Select } from '../components/select'
import { useEffect, useState } from 'react'
import { AutoSwitch } from '../components/AutoSwitch'
import { PlanSources } from '../components/PlanSources'
import { HELP } from '../components/help'
import { Icon } from '../components/icons'
import { Banner, Card, ErrorBox, Field, Page } from '../components/ui'
import { useLoad } from '../hooks/useLoad'
import { api, request } from '../services/api'

type S = {
  host: string; port: number; public_base_url: string; timezone: string; opencode_config_path: string
  opencode_config_filename: string; opencode_format: string; effective_format: string; format_source: string
  quota_thresholds: number[]; muted_kinds: string[]; notification_kinds: string[]; webhook_enabled: boolean
  limit_error_status_long: number; log_retention: Retention; external_usage: boolean | null; repair_tool_calls?: boolean
  claude_plan_side?: string; codex_plan_side?: string
}

type Retention = 'session' | '7d' | '30d'
const RETENTION: { value: Retention; label: string }[] = [
  { value: 'session', label: 'Clear every time the app starts' },
  { value: '7d', label: 'Keep 7 days (default)' },
  { value: '30d', label: 'Keep 30 days' },
]

export default function Settings() {
  const { data, error, reload } = useLoad<S>('/settings')
  const [format, setFormat] = useState('')
  const [filename, setFilename] = useState('')
  const [thresholds, setThresholds] = useState('')
  const [muted, setMuted] = useState<string[]>([])
  const [retention, setRetention] = useState<Retention>('7d')
  const [outside, setOutside] = useState(false)
  const [repair, setRepair] = useState(true)
  const [claudeSide, setClaudeSide] = useState('auto')
  const [codexSide, setCodexSide] = useState('auto')
  const [message, setMessage] = useState<string | null>(null)

  useEffect(() => {
    if (!data) return
    setFormat(data.opencode_format)
    setFilename(data.opencode_config_filename)
    setThresholds(data.quota_thresholds.join(', '))
    setMuted(data.muted_kinds)
    setRetention(data.log_retention ?? '7d')
    setOutside(data.external_usage === true)
    setRepair(data.repair_tool_calls !== false)
    setClaudeSide(data.claude_plan_side ?? 'auto')
    setCodexSide(data.codex_plan_side ?? 'auto')
  }, [data])

  async function run(fn: () => Promise<string>) {
    try {
      setMessage(await fn())
    } catch (e) {
      setMessage(`✕ ${(e as Error).message}`)
    }
  }
  const save = () => run(async () => {
    await api('/settings', 'PUT', {
      opencode_format: format, opencode_config_filename: filename, muted_kinds: muted, log_retention: retention, external_usage: outside, repair_tool_calls: repair,
      claude_plan_side: claudeSide, codex_plan_side: codexSide,
      quota_thresholds: thresholds.split(',').map((t) => Number(t.trim())).filter(Boolean),
    })
    await reload()
    return 'Settings saved.'
  })
  const sync = () => run(async () => {
    const r = await api('/opencode/sync', 'POST')
    return r.ok ? `Synced ${r.models.length} model(s) as ${r.format}. ${r.message}` : `✕ Sync failed: ${r.error}`
  })
  const backup = () => run(async () => {
    const res = await request('/backup/export', 'POST')
    const a = document.createElement('a')
    a.href = URL.createObjectURL(await res.blob())
    a.download = res.headers.get('content-disposition')?.match(/filename="([^"]+)"/)?.[1] ?? 'och-backup.enc'
    a.click()
    URL.revokeObjectURL(a.href)
    return 'Backup downloaded. It can only be read with your OCH_MASTER_KEY: keep that key somewhere safe.'
  })

  return (
    <Page title="Settings" help={HELP.settings} subtitle="Server values come from .env. OpenCode and notification preferences are saved here."
      actions={<button className="btn btn-primary" onClick={() => void save()}><Icon name="check" size={14} />Save settings</button>}>
      <ErrorBox error={error} />
      <Banner message={message} onClose={() => setMessage(null)} />
      {data && (
        <>
          <Card title="Server" subtitle="Set in .env. Changes need a restart." help={HELP.server}>
            <table className="tbl"><tbody>
              <tr><th className="w-72">Listen host / port</th><td>{data.host}:{data.port} (published on 127.0.0.1 only)</td></tr>
              <tr><th className="w-72">URL OpenCode uses</th><td>{data.public_base_url}/v1</td></tr>
              <tr><th className="w-72">Time zone</th><td>{data.timezone}</td></tr>
              <tr><th className="w-72">HTTP status for daily/monthly limits</th><td>{data.limit_error_status_long}</td></tr>
              <tr><th className="w-72">Webhook</th><td>{data.webhook_enabled ? 'enabled' : 'disabled'}</td></tr>
            </tbody></table>
          </Card>
          <Card title="Free accounts" subtitle="Keep working when a free account runs out." help={HELP.autoSwitch}>
            <AutoSwitch />
          </Card>
          <Card title="OpenCode" help={HELP.opencode}>
            <p className="muted mb-2 [overflow-wrap:anywhere] text-xs">Config file (inside the backend): {data.opencode_config_path}. Format in use: {data.effective_format} ({data.format_source}).</p>
            <div className="grid gap-3 md:grid-cols-2">
              <Field label="Config file name"><input className="input" value={filename} onChange={(e) => setFilename(e.target.value)} /></Field>
              <Field label="Config format">
                <Select label="Config format" value={format} onChange={setFormat}
                  options={[{ value: '', label: 'Default (from .env)' }, { value: 'auto', label: 'Auto' }, { value: 'v1', label: 'V1 (OpenCode 1.x)' }, { value: 'v2', label: 'V2 (OpenCode 2.x)' }]} />
              </Field>
            </div>
            <label className="mt-4 flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-1" checked={outside} onChange={(e) => setOutside(e.target.checked)} />
              <span>Count the usage of models outside this app
                <span className="muted block text-xs">Your own Claude Code on its plan, and OpenCode's own models (Qwen, DeepSeek...). Shown in Usage, apart from this app's totals. Only token counts are kept. Your Claude Code needs <span className="mono">och claude office install</span>.</span>
              </span>
            </label>
            <label className="mt-4 flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-1" checked={repair} onChange={(e) => setRepair(e.target.checked)} />
              <span>Repair tool calls written as text
                <span className="muted block text-xs">Some free models (Qwen, Llama, Kimi, DeepSeek) write a tool call as text instead of calling the tool, and the task stops. When the text is a call to one of the request's tools, OpenCode and Claude Code get it as a real call. Logs counts each repair.</span>
              </span>
            </label>
            <button className="btn mt-4" onClick={() => void sync()}><Icon name="refresh" size={14} />Sync now</button>
          </Card>
          <Card title="Plan usage" subtitle="Where the share used of your Claude and ChatGPT plans is read, when Claude Code or Codex is logged in on more than one side (WSL and Windows).">
            <PlanSources claude={claudeSide} codex={codexSide} onClaude={setClaudeSide} onCodex={setCodexSide} />
          </Card>
          <Card title="Notifications" help={HELP.notificationSettings}>
            <Field label="Quota warning thresholds (%)" hint="Only against known limits."><input className="input" value={thresholds} onChange={(e) => setThresholds(e.target.value)} /></Field>
            <div className="mt-3 max-w-xs">
              <Field label="Keep logs" hint="Events and failed requests in Logs. Successful requests and usage are always kept.">
                <Select label="Keep logs" value={retention} onChange={(v) => setRetention(v as Retention)} options={RETENTION} />
              </Field>
            </div>
            <fieldset className="mt-3">
              <legend className="mb-1 text-xs font-semibold">Notify me about</legend>
              <div className="grid gap-1 md:grid-cols-3 capitalize">
                {data.notification_kinds.map((k) => (
                  <label key={k} className="flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-[var(--surface-2)]"><input type="checkbox" checked={!muted.includes(k)} onChange={(e) => setMuted(e.target.checked ? muted.filter((m) => m !== k) : [...muted, k])} /> {k.replaceAll('_', ' ')}</label>
                ))}
              </div>
            </fieldset>
          </Card>
          <Card title="Backup" help={HELP.backup}>
            <p className="muted mb-2 text-xs">Accounts, models, limits, usage and notifications, encrypted with the master key. Dashboard passwords are not included.</p>
            <button className="btn" onClick={() => void backup()}><Icon name="download" size={14} />Export encrypted backup</button>
          </Card>
        </>
      )}
    </Page>
  )
}
