import { useState } from 'react'
import { HELP } from '../components/help'
import { Icon } from '../components/icons'
import { RiskTag, Tag, TargetBoxes, Variables } from '../components/store'
import { Card, Empty, ErrorBox, Page } from '../components/ui'
import { useLoad } from '../hooks/useLoad'
import { api } from '../services/api'
import { install, type Installed, type InstalledList } from '../services/store'

export default function InstalledPage() {
  const { data, error, reload } = useLoad<InstalledList>('/store/installed')
  const [failed, setFailed] = useState<string | null>(null)
  const [changed, setChanged] = useState(false)
  // Asked to the registry live; without an answer there is simply no update button.
  const { data: newer, reload: recheck } = useLoad<Record<string, string>>('/store/updates')
  const run = async (action: () => Promise<InstalledList | null>) => {
    setFailed(null)
    try {
      const result = await action()
      if (!result) return
      if (result.sync_error) setFailed(`A config file could not be written: ${result.sync_error}`)
      setChanged(true)
      await reload()
      await recheck()
    } catch (e) { setFailed((e as Error).message) }
  }
  const patch = (i: Installed, body: Partial<Pick<Installed, 'targets' | 'enabled'>>) => run(() => api(`/store/installed/${i.id}`, 'PATCH', body))
  const remove = (i: Installed) => { if (confirm(`Remove ${i.title}?`)) void run(() => api(`/store/installed/${i.id}`, 'DELETE')) }

  return (
    <Page title="Installed" help={HELP.installed} subtitle="What you added from the Store. Your own configuration files are never changed.">
      <ErrorBox error={error ?? failed} />
      {changed && <p role="status" className="muted text-sm">Saved. Restart OpenCode, or start Claude Code again with oc-manager claude.</p>}
      <Card>
        {data?.installed.length === 0 && <Empty icon="download">Nothing installed yet. <a className="underline" href="#store">Open the Store</a>.</Empty>}
        {!!data?.installed.length && <h2 className="card-title">MCP servers</h2>}
        <ul className="divide-y divide-[var(--border)]">
          {data?.installed.map((i) => (
            <li key={i.id} className="space-y-2 py-3.5">
              <div className="flex flex-wrap items-center gap-2" style={{ opacity: i.enabled ? 1 : 0.55 }}>
                <span className="min-w-0 break-words font-semibold">{i.title}</span>
                <span className="muted mono break-all text-xs">{i.key}, {i.version}</span>
                <Tag>{i.runs === 'local' ? 'Local' : 'Remote'}</Tag>
                <RiskTag risk={i.risk} />
                {!i.enabled && <Tag>Disabled</Tag>}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <TargetBoxes name={i.title} value={i.targets} onChange={(targets) => void patch(i, { targets })} />
                <span className="flex flex-wrap gap-2">
                  {newer?.[i.id] && <button className="btn btn-primary btn-sm" onClick={() => void run(() => install(i.name, newer[i.id], i.targets))}><Icon name="refresh" size={14} />Update to {newer[i.id]}</button>}
                  <button className="btn btn-sm" onClick={() => void patch(i, { enabled: !i.enabled })}><Icon name="power" size={14} />{i.enabled ? 'Disable' : 'Enable'}</button>
                  <button className="btn btn-danger btn-sm" onClick={() => remove(i)}><Icon name="trash" size={14} />Remove</button>
                </span>
              </div>
              <Variables items={i.variables} />
            </li>
          ))}
        </ul>
      </Card>
    </Page>
  )
}
