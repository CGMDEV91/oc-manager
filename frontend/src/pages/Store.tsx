import { useEffect, useRef, useState } from 'react'
import { HELP } from '../components/help'
import { Icon } from '../components/icons'
import { InstallEditor } from '../components/installEditor'
import { LibraryEditor } from '../components/libraryEditor'
import { Select } from '../components/select'
import { RiskTag, Tag } from '../components/store'
import { StoreCard } from '../components/storeCard'
import { Empty, ErrorBox, Page } from '../components/ui'
import { api } from '../services/api'
import { CATEGORIES, KINDS, summary, type Kind, type LibraryItem, type StoreItem, type StoreResults } from '../services/store'

type Option = readonly [string, string]
type Filter = { key: string; label: string; options: readonly Option[] }
const CATEGORY: Filter = { key: 'category', label: 'Category', options: [['', 'All categories'], ...Object.entries(CATEGORIES)] }
const FILTERS: Record<'mcp' | 'library', Filter[]> = {
  mcp: [CATEGORY,
    { key: 'trust', label: 'Source', options: [['', 'Any source'], ['official', 'Official'], ['verified', 'Verified domain'], ['community', 'Community']] },
    { key: 'runs', label: 'Runs', options: [['', 'Local or remote'], ['local', 'On this computer'], ['remote', 'Remote service']] },
    { key: 'needs_key', label: 'Needs a key', options: [['', 'With or without key'], ['yes', 'Needs a key'], ['no', 'No key']] }],
  library: [CATEGORY, { key: 'source', label: 'Source', options: [['', 'Any source'], ['official', 'Official'], ['community', 'Community']] }],
}
const TYPING_MS = 400   // one request when the user stops typing, not one per letter
type Item = StoreItem | LibraryItem
const idOf = (i: Item) => ('id' in i ? i.id : i.name)

/** The live search of one kind. It is remounted when the kind changes, so nothing is carried over. */
function Results({ kind }: { kind: Kind }) {
  const [q, setQ] = useState('')
  const [filters, setFilters] = useState<Record<string, string>>({})
  const [open, setOpen] = useState<string | null>(null)
  const [found, setFound] = useState<StoreResults<Item> | null>(null)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const asked = useRef(0)   // answers to an older search are ignored

  const ask = async (cursor: string, before: Item[]) => {
    const mine = ++asked.current
    setBusy(true); setError(null)
    try {
      const params = new URLSearchParams({ ...(kind === 'mcp' ? {} : { kind }), q, ...filters, cursor })
      const result = await api<StoreResults<Item>>(`/store/${kind === 'mcp' ? 'mcp' : 'library'}?${params}`)
      if (mine !== asked.current) return
      const known = new Set(before.map(idOf))
      setFound({ ...result, items: [...before, ...result.items.filter((i) => !known.has(idOf(i)))] })
    } catch (e) {
      if (mine === asked.current) { setError((e as Error).message); if (!before.length) setFound(null) }
    } finally {
      if (mine === asked.current) setBusy(false)
    }
  }
  useEffect(() => {
    const t = setTimeout(() => void ask('', []), q ? TYPING_MS : 0)
    return () => clearTimeout(t)
  }, [q, filters])   // eslint-disable-line react-hooks/exhaustive-deps

  const installed = (id: string) => setFound((f) => f && { ...f, items: f.items.map((i) => (idOf(i) === id ? { ...i, installed: i.version } : i)) })
  const label = KINDS.find((k) => k.value === kind)!.label
  const status = busy ? 'Searching…'
    : found?.featured ? 'Official servers. Type or choose a category to search the whole registry.'
    : found ? (found.total !== undefined ? `${found.items.length} of ${found.total} shown` : `${found.items.length} shown${found.next ? ', there may be more' : ''}`) : ''

  return (
    <div className="space-y-3">
      <ErrorBox error={error} />
      <div className="flex flex-wrap gap-2">
        <input className="input w-full sm:!w-64" type="search" aria-label="Search" placeholder="Search by name, for example github" value={q} onChange={(e) => setQ(e.target.value)} />
        {FILTERS[kind === 'mcp' ? 'mcp' : 'library'].map((f) => (
          <div key={f.key} className="w-full sm:w-52">
            <Select label={f.label} value={filters[f.key] ?? ''} onChange={(v) => setFilters((all) => ({ ...all, [f.key]: v }))} options={f.options.map(([value, text]) => ({ value, label: text }))} />
          </div>
        ))}
      </div>
      <p role="status" className="muted text-xs">{status}</p>
      {!busy && !error && found?.items.length === 0 && <Empty icon="info">{found.next ? 'Nothing matches so far.' : 'Nothing matches.'}</Empty>}
      <ul className="store-grid" aria-label={label}>
        {found?.items.map((i) => 'id' in i ? (
          <StoreCard key={i.id} id={i.id} title={i.title} publisher={i.publisher} description={summary(i.description)} trust={i.trust} category={i.category}
            corner={i.kind === 'agent' ? 'Agent' : 'Skill'} foot={i.kind === 'skill' ? `${i.files} ${i.files === 1 ? 'file' : 'files'}` : ''}
            tags={i.installed ? <Tag>{i.installed === i.version ? 'Installed' : 'Update'}</Tag> : null} onOpen={() => setOpen(i.id)} />
        ) : (
          <StoreCard key={i.name} id={i.name} title={i.title} publisher={i.publisher} description={i.description} trust={i.trust} category={i.category}
            corner={i.runs === 'local' ? 'Local' : i.runs === 'remote' ? 'Remote' : 'Manual'} foot={`v${i.version}`}
            tags={<><RiskTag risk={i.risk} />{i.installed ? <Tag>Installed</Tag> : i.needs_key ? <Tag>Needs a key</Tag> : i.needs_input ? <Tag>Needs input</Tag> : null}</>}
            onOpen={() => setOpen(i.name)} />
        ))}
      </ul>
      {found?.next && (
        <div className="flex justify-center">
          <button className="btn btn-sm" disabled={busy} onClick={() => void ask(found.next!, found.items)}><Icon name="plus" size={14} />Load more</button>
        </div>
      )}
      {open && (kind === 'mcp'
        ? <InstallEditor name={open} onClose={() => setOpen(null)} onInstalled={() => installed(open)} />
        : <LibraryEditor item={{ id: open, kind }} onClose={() => setOpen(null)} onInstalled={() => installed(open)} />)}
    </div>
  )
}

const ABOUT: Record<Kind, string> = {
  agent: 'Agents from Anthropic and two community collections on GitHub, read live.',
  skill: 'Skills from Anthropic and a community collection on GitHub, read live.',
  mcp: 'MCP servers, searched live in the official MCP Registry. Its categories are guessed from the description.',
}

export default function Store() {
  const [kind, setKind] = useState<Kind>('agent')
  return (
    <Page title="Store" help={HELP.store} subtitle={ABOUT[kind]}>
      <div className="seg" role="group" aria-label="What to browse">
        {KINDS.map((k) => <button key={k.value} type="button" aria-pressed={kind === k.value} onClick={() => setKind(k.value)}>{k.label}</button>)}
      </div>
      <Results key={kind} kind={kind} />
    </Page>
  )
}
