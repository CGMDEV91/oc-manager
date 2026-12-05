import { useEffect, useRef, useState } from 'react'
import { HELP } from '../components/help'
import { Icon } from '../components/icons'
import { Select } from '../components/select'
import { InstallEditor } from '../components/installEditor'
import { StoreCard } from '../components/storeCard'
import { Card, Empty, ErrorBox, Page } from '../components/ui'
import { api } from '../services/api'
import type { StoreItem, StoreResults } from '../services/store'

const FILTERS = [
  { key: 'trust', label: 'Source', options: [['', 'Any source'], ['official', 'Official'], ['verified', 'Verified domain'], ['community', 'Community']] },
  { key: 'runs', label: 'Runs', options: [['', 'Local or remote'], ['local', 'On this computer'], ['remote', 'Remote service']] },
  { key: 'needs_key', label: 'Needs a key', options: [['', 'With or without key'], ['yes', 'Needs a key'], ['no', 'No key']] },
] as const
const START = { q: '', trust: '', runs: '', needs_key: '' }
const TYPING_MS = 400   // one request when the user stops typing, not one per letter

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

  const set = (change: Partial<typeof START>) => setFilters((f) => ({ ...f, ...change }))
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
        <ul className="store-grid" aria-label="MCP servers">
          {found?.items.map((item) => <StoreCard key={item.name} item={item} onOpen={() => setOpen(item.name)} />)}
        </ul>
        {found?.next && (
          <div className="mt-3 flex justify-center">
            <button className="btn btn-sm" disabled={busy} onClick={() => void ask(found.next!, found.items)}><Icon name="plus" size={14} />Load more</button>
          </div>
        )}
      </Card>
      {open && <InstallEditor name={open} onClose={() => setOpen(null)} onInstalled={() => installed(open)} />}
    </Page>
  )
}
