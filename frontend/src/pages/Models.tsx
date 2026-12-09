import { useState } from 'react'
import { HELP } from '../components/help'
import { Icon } from '../components/icons'
import { Banner, Card, ErrorBox, Field, fmtNum, Page, Status } from '../components/ui'
import { useLoad } from '../hooks/useLoad'
import { api, type Alias } from '../services/api'
import { ask } from '../components/confirm'

const STATE = {
  ready: ['Ready', 'var(--ok, #34c77b)'], disabled: ['Disabled', 'var(--muted)'], key_rejected: ['Key rejected', 'var(--bad)'],
  off: ['Not enabled', '#e0a526'], unsupported: ['Not supported', 'var(--muted)'],
} as const

function App({ name, state }: { name: string; state: keyof typeof STATE }) {
  const [text, color] = STATE[state]
  return <span className="chip whitespace-nowrap"><span aria-hidden style={{ color }}>●</span> {name}: {text}</span>
}

const CAPS = [['cap_tools', 'tools'], ['cap_vision', 'vision'], ['cap_reasoning', 'reasoning']] as const

export default function Models() {
  const { data, error, reload } = useLoad<Alias[]>('/aliases', 15000)
  const [message, setMessage] = useState<string | null>(null)

  async function run(fn: () => Promise<unknown>) {
    try {
      await fn()
      setMessage('Saved. Restart OpenCode to see the changes in /models.')
      await reload()
    } catch (e) {
      setMessage(`✕ ${(e as Error).message}`)
    }
  }
  const patch = (a: Alias, body: object) => run(() => api(`/aliases/${a.id}`, 'PATCH', body))
  const remove = async (a: Alias) => {
    if (!(await ask({ title: `Delete ${a.display_name}?`, message: 'It is removed from OpenCode and its usage history, errors and limits are deleted. This cannot be undone. To keep them, use Disable instead.', confirm: 'Delete', danger: true }))) return
    void run(() => api(`/aliases/${a.id}`, 'DELETE'))
  }
  return (
    <Page title="Models" help={HELP.models} subtitle="Each row is one entry in OpenCode's /models, bound to exactly one account. Restart OpenCode after changes."
      actions={<a className="btn" href="#accounts"><Icon name="plus" size={15} />Add account or model</a>}>
      <ErrorBox error={error} />
      <Banner message={message} onClose={() => setMessage(null)} />
      <p className="muted text-[13px]">Enable models for Claude Code on its <a className="link" href="#claude">own page</a>. "Ready" means configured here.</p>
      <Card title="Models" subtitle="Context and output are limits of the model. Account quota is separate (see Accounts &gt; Quota).">
        <table className="tbl">
          <thead><tr><th>Model</th><th>Account</th><th>Limits and capabilities</th><th>Ready in</th><th>State</th></tr></thead>
          <tbody>
            {data?.map((a) => {
              return (
                <tr key={a.id}>
                  <td className="min-w-[240px]">
                    <div className="break-words font-medium">{a.display_name}</div>
                    <div className="mono text-xs [overflow-wrap:anywhere]">{a.qualified_id}</div>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5"><span className="chip">{a.section}</span><span className="mono muted text-xs">{a.upstream_model}</span></div>
                  </td>
                  <td><span className="font-medium">{a.account_name}</span><div className="mono muted [overflow-wrap:anywhere]">{a.quota_scope}</div></td>
                  <td>
                    <div className="num mb-1 whitespace-nowrap text-xs">{fmtNum(a.context_limit)} in / {fmtNum(a.output_limit)} out</div>
                    {CAPS.map(([key, label]) => (
                    <label key={key} className="mr-2 whitespace-nowrap"><input type="checkbox" checked={a[key]} onChange={() => void patch(a, { [key]: !a[key] })} /> {label}</label>
                  ))}
                  </td>
                  <td>
                    <div className="flex flex-col items-start gap-1.5">
                      <App name="OpenCode" state={a.opencode ?? 'ready'} />
                      <App name="Claude Code" state={a.claude_code ?? 'ready'} />
                    </div>
                  </td>
                  <td>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Status value={a.enabled ? 'available' : 'disabled'} />
                      <button className="btn btn-sm" onClick={() => void patch(a, { enabled: !a.enabled })}><Icon name="power" size={13} />{a.enabled ? 'Disable' : 'Enable'}</button>
                      <button className="btn btn-sm" style={{ color: 'var(--bad)' }} onClick={() => remove(a)}><Icon name="trash" size={13} />Delete</button>
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {data?.length === 0 && <p className="muted py-6 text-center">No models yet. Add an account on the <a className="link" href="#accounts">Accounts</a> page: it creates its model too.</p>}
      </Card>
    </Page>
  )
}
