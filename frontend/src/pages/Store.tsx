import { useEffect, useRef, useState } from 'react'
import { HELP } from '../components/help'
import { Icon } from '../components/icons'
import { Select } from '../components/select'
import { RiskTag, Tag, TargetBoxes, Variables } from '../components/store'
import { Card, Empty, ErrorBox, Page } from '../components/ui'
import { useLoad } from '../hooks/useLoad'
import { api } from '../services/api'
import { install, TRUST, type StoreDetail, type StoreItem, type StoreResults, type Target } from '../services/store'

const FILTERS = [
  { key: 'trust', label: 'Source', options: [['', 'Any source'], ['official', 'Official'], ['verified', 'Verified domain'], ['community', 'Community']] },
  { key: 'runs', label: 'Runs', options: [['', 'Local or remote'], ['local', 'On this computer'], ['remote', 'Remote service']] },
  { key: 'needs_key', label: 'Needs a key', options: [['', 'With or without key'], ['yes', 'Needs a key'], ['no', 'No key']] },
] as const
const START = { q: '', trust: '', runs: '', needs_key: '' }
const TYPING_MS = 400   // one request when the user stops typing, not one per letter

function Details({ item, onDone }: { item: StoreItem; onDone: () => void }) {
  const { data, error } = useLoad<StoreDetail>(`/store/mcp/item?name=${encodeURIComponent(item.name)}`)
  const [targets, setTargets] = useState<Target[]>(['opencode'])
  const [note, setNote] = useState<string | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  if (!data) return <ErrorBox error={error} />
  const add = async () => {
    setBusy(true); setFailed(null)
    try {
      const result = await install(item.name, data.version, targets)
      if (!result) return
      if (result.sync_error) setFailed(`Installed, but a config file could not be written: ${result.sync_error}`)
      else setNote('Installed. Restart OpenCode, or start Claude Code with oc-manager claude.')
      onDone()
    } catch (e) { setFailed((e as Error).message) } finally { setBusy(false) }
  }
  return (
    <div className="mt-3 space-y-3 border-t border-[var(--border)] pt-3 text-sm">
      <p className="break-words">{data.description}</p>
      <dl className="muted space-y-1 text-xs">
        <div>Registry name: <span className="mono break-all">{data.name}</span>, version {data.version}</div>
        {data.url && <div>Connects to: <span className="mono break-all">{data.url}</span></div>}
        {data.command && <div>Runs: <code className="mono break-all">{data.command}</code></div>}
        {data.repository && <div>Source code: <a className="underline break-all" href={data.repository} target="_blank" rel="noreferrer noopener">{data.repository}</a></div>}
      </dl>
      <div>
        <div className="font-medium">Safety review</div>
        <ul className="list-disc pl-5">{data.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
        <p className="muted mt-1 text-xs">Only the published description is checked. The code and the tools it offers are not read.</p>
      </div>
      <Variables items={data.variables} />
      <ErrorBox error={failed} />
      {note && <p role="status">{note}</p>}
      {data.runs ? (
        <div className="flex flex-wrap items-center gap-3">
          <span className="muted text-xs">Install in</span>
          <TargetBoxes name={data.title} value={targets} onChange={setTargets} />
          <button className="btn btn-primary btn-sm" disabled={busy} onClick={() => void add()}>
            <Icon name="download" size={14} />{item.installed ? (item.installed === data.version ? 'Reinstall' : 'Update') : 'Install'}
          </button>
        </div>
      ) : <p className="muted">This one needs manual setup. Follow the publisher's instructions.</p>}
    </div>
  )
}

export default function Store() {
  const [filters, setFilters] = useState(START)
  const [open, setOpen] = useState<string | null>(null)
  const [found, setFound] = useState<StoreResults | null>(null)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const asked = useRef(0)   // answers to an older search are ignored

  const ask = async (cursor: string, before: StoreItem[]) => {
    const mine = ++asked.current
    setBusy(true); setError(null)
    try {
      const result = await api<StoreResults>(`/store/mcp?${new URLSearchParams({ ...filters, cursor })}`)
      if (mine !== asked.current) return
      const known = new Set(before.map((i) => i.name))
      setFound({ ...result, items: [...before, ...result.items.filter((i) => !known.has(i.name))] })
    } catch (e) {
      if (mine === asked.current) setError((e as Error).message)
    } finally {
      if (mine === asked.current) setBusy(false)
    }
  }
  useEffect(() => {
    const t = setTimeout(() => void ask('', []), filters.q ? TYPING_MS : 0)
    return () => clearTimeout(t)
  }, [filters])   // eslint-disable-line react-hooks/exhaustive-deps

  const set = (change: Partial<typeof START>) => { setFilters((f) => ({ ...f, ...change })); setOpen(null) }
  const installed = (name: string) => setFound((f) => f && { ...f, items: f.items.map((i) => (i.name === name ? { ...i, installed: i.version } : i)) })

  return (
    <Page title="Store" help={HELP.store} subtitle="MCP servers, searched live in the official MCP Registry. Skills and agents are not available yet.">
      <ErrorBox error={error} />
      <Card>
        <div className="flex flex-wrap gap-2">
          <input className="input w-full sm:!w-64" type="search" aria-label="Search" placeholder="Search by name, for example github" value={filters.q}
            onChange={(e) => set({ q: e.target.value })} />
          {FILTERS.map((f) => (
            <div key={f.key} className="w-full sm:w-52">
              <Select label={f.label} value={filters[f.key]} onChange={(v) => set({ [f.key]: v })} options={f.options.map(([value, label]) => ({ value, label }))} />
            </div>
          ))}
        </div>
        <p role="status" className="muted mt-3 text-xs">
          {busy ? 'Searching the registry…' : found?.featured ? 'Official servers. Type to search the whole registry.' : found ? `${found.items.length} shown${found.next ? ', there may be more' : ''}` : ''}
        </p>
        {!busy && !error && found?.items.length === 0 && <Empty icon="info">{found.next ? 'Nothing matches so far.' : 'Nothing matches.'}</Empty>}
        <ul className="mt-2 max-h-[65vh] space-y-2 overflow-y-auto pr-1" aria-label="MCP servers">
          {found?.items.map((item) => (
            <li key={item.name} className="rounded-xl border border-[var(--border)] p-3">
              <button type="button" className="w-full text-left" aria-expanded={open === item.name} onClick={() => setOpen(open === item.name ? null : item.name)}>
                <span className="flex flex-wrap items-center gap-2">
                  <span className="min-w-0 break-words font-semibold">{item.title}</span>
                  <span className="muted break-all text-xs">{item.publisher}</span>
                  <span className="ml-auto flex flex-wrap gap-1.5">
                    {item.installed && <Tag>Installed</Tag>}
                    <Tag>{TRUST[item.trust]}</Tag>
                    <Tag>{item.runs === 'local' ? 'Local' : item.runs === 'remote' ? 'Remote' : 'Manual setup'}</Tag>
                    {item.needs_key && <Tag>Needs a key</Tag>}
                    <RiskTag risk={item.risk} />
                  </span>
                </span>
                {open !== item.name && <span className="muted mt-1 line-clamp-1 text-sm">{item.description}</span>}
              </button>
              {open === item.name && <Details item={item} onDone={() => installed(item.name)} />}
            </li>
          ))}
        </ul>
        {found?.next && (
          <div className="mt-3 flex justify-center">
            <button className="btn btn-sm" disabled={busy} onClick={() => void ask(found.next!, found.items)}><Icon name="plus" size={14} />Load more</button>
          </div>
        )}
      </Card>
    </Page>
  )
}
