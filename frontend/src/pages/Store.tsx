import { useEffect, useState } from 'react'
import { HELP } from '../components/help'
import { Icon } from '../components/icons'
import { Select } from '../components/select'
import { RiskTag, Tag, TargetBoxes, Variables } from '../components/store'
import { Card, Empty, ErrorBox, fmtAgo, fmtNum, Page, toDate } from '../components/ui'
import { useLoad } from '../hooks/useLoad'
import { api } from '../services/api'
import { install, TRUST, type StoreDetail, type StoreItem, type StoreStatus, type Target } from '../services/store'

const DAY = 24 * 3600_000
const FILTERS = [
  { key: 'trust', label: 'Source', options: [['', 'Any source'], ['official', 'Official'], ['verified', 'Verified domain'], ['community', 'Community']] },
  { key: 'runs', label: 'Runs', options: [['', 'Local or remote'], ['local', 'On this computer'], ['remote', 'Remote service']] },
  { key: 'needs_key', label: 'Needs a key', options: [['', 'With or without key'], ['yes', 'Needs a key'], ['no', 'No key']] },
  { key: 'order', label: 'Order', options: [['trusted', 'Most trusted'], ['updated', 'Recently updated'], ['name', 'Name']] },
] as const
const START = { q: '', trust: '', runs: '', needs_key: '', order: 'trusted' }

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
      const result = await install(item.name, targets)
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
  const [page, setPage] = useState(1)
  const [open, setOpen] = useState<string | null>(null)
  const query = new URLSearchParams({ ...filters, page: String(page) }).toString()
  const status = useLoad<StoreStatus>('/store/status', 3000)
  const list = useLoad<{ total: number; page_size: number; items: StoreItem[] }>(`/store/mcp?${query}`)
  const state = status.data
  const set = (change: Partial<typeof START>) => { setFilters((f) => ({ ...f, ...change })); setPage(1); setOpen(null) }
  const refresh = async () => { await api('/store/refresh', 'POST'); await status.reload() }

  // An old catalogue is renewed on its own; the first download is the user's choice.
  const stale = !!state?.synced_at && !state.refreshing && !state.error && Date.now() - toDate(state.synced_at).getTime() > DAY
  useEffect(() => { if (stale) void refresh() }, [stale])   // eslint-disable-line react-hooks/exhaustive-deps
  const synced = state?.synced_at
  useEffect(() => { void list.reload() }, [synced])   // eslint-disable-line react-hooks/exhaustive-deps

  const pages = list.data ? Math.max(1, Math.ceil(list.data.total / list.data.page_size)) : 1
  return (
    <Page title="Store" help={HELP.store} subtitle="MCP servers from the official MCP Registry. Skills and agents are not available yet." actions={state && (
      <>
        <span className="muted text-xs">{state.total ? `${fmtNum(state.total)} servers, updated ${fmtAgo(state.synced_at)}` : ''}</span>
        <button className="btn" disabled={state.refreshing} onClick={() => void refresh()}>
          <Icon name="refresh" size={14} />{state.refreshing ? 'Downloading…' : state.total ? 'Refresh' : 'Download catalogue'}
        </button>
      </>
    )}>
      <ErrorBox error={status.error ?? list.error ?? state?.error ?? null} />
      <Card>
        <div className="flex flex-wrap gap-2">
          <input className="input w-full sm:!w-64" type="search" aria-label="Search" placeholder="Search by name or what it does" value={filters.q}
            onChange={(e) => set({ q: e.target.value })} />
          {FILTERS.map((f) => (
            <div key={f.key} className="w-full sm:w-52">
              <Select label={f.label} value={filters[f.key]} onChange={(v) => set({ [f.key]: v })} options={f.options.map(([value, label]) => ({ value, label }))} />
            </div>
          ))}
        </div>
        {state?.total === 0 && <Empty icon="download">{state.refreshing ? 'Downloading the catalogue. This takes a few minutes the first time.' : 'The catalogue is not downloaded yet.'}</Empty>}
        {!!state?.total && list.data?.total === 0 && <Empty icon="info">Nothing matches.</Empty>}
        <ul className="mt-3 max-h-[65vh] space-y-2 overflow-y-auto pr-1" aria-label="MCP servers">
          {list.data?.items.map((item) => (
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
              {open === item.name && <Details item={item} onDone={() => void list.reload()} />}
            </li>
          ))}
        </ul>
        {pages > 1 && (
          <div className="mt-3 flex items-center justify-center gap-3 text-sm">
            <button className="btn btn-sm" disabled={page <= 1} onClick={() => { setPage(page - 1); setOpen(null) }}><Icon name="back" size={14} />Previous</button>
            <span className="num">Page {page} of {fmtNum(pages)}</span>
            <button className="btn btn-sm" disabled={page >= pages} onClick={() => { setPage(page + 1); setOpen(null) }}>Next<Icon name="forward" size={14} /></button>
          </div>
        )}
      </Card>
    </Page>
  )
}
