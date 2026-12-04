import { useState } from 'react'
import { HELP } from '../components/help'
import { Icon } from '../components/icons'
import { Banner, Card, ErrorBox, Field, fmtNum, Page, Status } from '../components/ui'
import { useLoad } from '../hooks/useLoad'
import { api, type Alias } from '../services/api'

const CAPS = [['cap_tools', 'tools'], ['cap_vision', 'vision'], ['cap_reasoning', 'reasoning']] as const

export default function Models() {
  const { data, error, reload } = useLoad<Alias[]>('/aliases', 15000)
  const [message, setMessage] = useState<string | null>(null)
  const [names, setNames] = useState<Record<number, string>>({})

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
  return (
    <Page title="Models" help={HELP.models} subtitle="Each row is one entry in OpenCode's /models, bound to exactly one account. Restart OpenCode after changes."
      actions={<a className="btn" href="#accounts"><Icon name="plus" size={15} />Add account or model</a>}>
      <ErrorBox error={error} />
      <Banner message={message} onClose={() => setMessage(null)} />
      <Card title="Models in OpenCode" subtitle="Context and output are limits of the model. Account quota is separate (see Accounts &gt; Quota).">
        <table className="tbl">
          <thead><tr><th>Section</th><th>Model in OpenCode</th><th>Display name</th><th>Account</th><th>Upstream</th><th>Context / output</th><th>Capabilities</th><th>State</th></tr></thead>
          <tbody>
            {data?.map((a) => {
              const name = names[a.id] ?? a.display_name
              return (
                <tr key={a.id}>
                  <td className="whitespace-nowrap"><span className="chip">{a.section}</span></td>
                  <td className="mono whitespace-nowrap">{a.qualified_id}</td>
                  <td>
                    <div className="flex gap-1">
                      <input className="input min-w-44" aria-label={`Display name of ${a.alias_id}`} value={name} onChange={(e) => setNames({ ...names, [a.id]: e.target.value })} />
                      {name !== a.display_name && name && <button className="btn btn-sm btn-primary" onClick={() => void patch(a, { display_name: name })}>Save</button>}
                    </div>
                  </td>
                  <td><span className="font-medium">{a.account_name}</span><div className="mono muted">{a.quota_scope}</div></td>
                  <td className="mono whitespace-nowrap">{a.upstream_model}</td>
                  <td className="num whitespace-nowrap">{fmtNum(a.context_limit)} / {fmtNum(a.output_limit)}</td>
                  <td>{CAPS.map(([key, label]) => (
                    <label key={key} className="mr-2 whitespace-nowrap"><input type="checkbox" checked={a[key]} onChange={() => void patch(a, { [key]: !a[key] })} /> {label}</label>
                  ))}</td>
                  <td className="whitespace-nowrap">
                    <Status value={a.enabled ? 'available' : 'disabled'} />{' '}
                    <button className="btn btn-sm ml-1" onClick={() => void patch(a, { enabled: !a.enabled })}><Icon name="power" size={13} />{a.enabled ? 'Disable' : 'Enable'}</button>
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
