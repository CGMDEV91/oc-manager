import { useState } from 'react'
import { HELP } from '../components/help'
import { Icon } from '../components/icons'
import { OwnBundles } from '../components/bundles'
import { InstallEditor } from '../components/installEditor'
import { LibraryEditor, type LibraryRef } from '../components/libraryEditor'
import { RiskTag, Tag, TargetBoxes, Variables } from '../components/store'
import { Card, Empty, ErrorBox, Page } from '../components/ui'
import { useLoad } from '../hooks/useLoad'
import { api } from '../services/api'
import { KINDS, type Installed, type InstalledList } from '../services/store'

export default function InstalledPage() {
  const { data, error, reload } = useLoad<InstalledList>('/store/installed')
  const [failed, setFailed] = useState<string | null>(null)
  const [changed, setChanged] = useState(false)
  const [editing, setEditing] = useState<Installed | null>(null)   // review again: change values or update
  const [files, setFiles] = useState<{ item: LibraryRef; row: Installed } | null>(null)
  const done = () => { setChanged(true); void reload(); void recheck() }
  const edit = (i: Installed) => {
    if (i.kind === 'mcp') setEditing(i)
    else setFiles({ row: i, item: newer?.[i.id] ? { id: i.name, kind: i.kind } : { installed: i.id, title: i.title } })
  }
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
  const patch = (i: Installed, body: Partial<Pick<Installed, 'targets' | 'enabled' | 'general'>>) => run(() => api(`/store/installed/${i.id}`, 'PATCH', body))
  const remove = (i: Installed) => { if (confirm(`Remove ${i.title}?`)) void run(() => api(`/store/installed/${i.id}`, 'DELETE')) }

  return (
    <Page title="Installed" help={HELP.installed} subtitle="What you added from the Store. Your own configuration files are never changed.">
      <ErrorBox error={error ?? failed} />
      {changed && <p role="status" className="muted text-sm">Saved. Restart OpenCode, or start Claude Code again with oc-manager claude.</p>}
      {data?.installed.length === 0 && <Card><Empty icon="download">Nothing installed yet. <a className="underline" href="#store">Open the Store</a>.</Empty></Card>}
      {data && <OwnBundles installed={data.installed} onChanged={() => { setChanged(true); void reload() }} />}
      {KINDS.map((k) => {
        const rows = data?.installed.filter((i) => i.kind === k.value) ?? []
        return !rows.length ? null : (
          <Card key={k.value}>
            <h2 className="card-title">{k.label}</h2>
            <ul className="divide-y divide-[var(--border)]">
              {rows.map((i) => (
            <li key={i.id} className="space-y-2 py-3.5">
              <div className="flex flex-wrap items-center gap-2" style={{ opacity: i.enabled ? 1 : 0.55 }}>
                <span className="min-w-0 break-words font-semibold">{i.title}</span>
                <span className="muted mono break-all text-xs">{i.key}, {i.version}</span>
                {i.runs && <Tag>{i.runs === 'local' ? 'Local' : 'Remote'}</Tag>}
                <RiskTag risk={i.risk} />
                {!i.enabled && <Tag>Disabled</Tag>}
                {!!i.bundles?.length && <Tag>In {i.bundles.join(', ')}</Tag>}
                {i.general === false && <Tag>Only through bundles</Tag>}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3">
                {i.general === false ? (
                  <button className="btn btn-sm" title="Load it in every project too, like the items outside bundles" onClick={() => void patch(i, { general: true })}>Also load it everywhere</button>
                ) : <span className="flex flex-wrap items-center gap-3">
                  <TargetBoxes name={i.title} value={i.targets} onChange={(targets) => void patch(i, { targets })} />
                  {!!i.bundles?.length && i.kind !== 'mcp' && <button className="btn btn-sm" title="Keep it only in its bundles" onClick={() => void patch(i, { general: false })}>Only through bundles</button>}
                </span>}
                <span className="flex flex-wrap gap-2">
                  <button className={`btn btn-sm ${newer?.[i.id] ? 'btn-primary' : ''}`} onClick={() => edit(i)}>
                    <Icon name={newer?.[i.id] ? 'refresh' : 'edit'} size={14} />{newer?.[i.id] ? `Review update ${newer[i.id]}` : 'Edit'}
                  </button>
                  <button className="btn btn-sm" onClick={() => void patch(i, { enabled: !i.enabled })}><Icon name="power" size={14} />{i.enabled ? 'Disable' : 'Enable'}</button>
                  <button className="btn btn-danger btn-sm" onClick={() => remove(i)}><Icon name="trash" size={14} />Remove</button>
                </span>
              </div>
              <Variables items={i.variables} />
            </li>
              ))}
            </ul>
          </Card>
        )
      })}
      {editing && <InstallEditor name={editing.name} targets={editing.targets} values={editing.values} onClose={() => setEditing(null)}
        onInstalled={done} />}
      {files && <LibraryEditor item={files.item} targets={files.row.targets} onClose={() => setFiles(null)} onInstalled={done} />}
    </Page>
  )
}
