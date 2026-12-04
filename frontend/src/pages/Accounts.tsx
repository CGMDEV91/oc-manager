import { useState, type FormEvent } from 'react'
import { HELP } from '../components/help'
import { Icon } from '../components/icons'
import { Operations } from '../components/operations'
import { Select } from '../components/select'
import { Banner, Card, Empty, ErrorBox, Field, fmtNum, fmtTime, Page, Status } from '../components/ui'
import { Avatar } from '../components/quota'
import { useLoad } from '../hooks/useLoad'
import { api, PROVIDERS, providerLabel, type Account, type Alias, type Limit, type ProviderId, type ProviderModel } from '../services/api'

const PROJECT_RE = /^(projects\/)?([a-z][a-z0-9-]{4,28}[a-z0-9]|\d{6,20})$/

/** name '' = automatic: follows the account name until the user types their own. */
type Pick = { name: string; label: string; context: string; output: string }

/** One model: exactly the account name. Several: account name + model name ("Team Claude Code Sonnet"). */
const autoName = (prefix: string, label: string, count: number) => (count === 1 && prefix ? prefix : `${prefix} ${label}`.trim())
const shownName = (p: Pick, prefix: string, count: number) => p.name || autoName(prefix, p.label, count)

/** Checklist of the models a key can use. Each ticked model becomes its own entry in OpenCode, with its own name. */
function ModelPicker({ models, picked, setPicked, prefix, taken = [], freeOnly = false }: {
  models: ProviderModel[]; picked: Record<string, Pick>; setPicked: (p: Record<string, Pick>) => void; prefix: string; taken?: string[]; freeOnly?: boolean
}) {
  const [filter, setFilter] = useState('')
  const [showAll, setShowAll] = useState(false)
  // free_tier is undefined for providers without one; null means Google's page does not say.
  const checked = models.some((m) => typeof m.free_tier === 'boolean')
  const filtering = freeOnly && checked
  const hidden = filtering ? models.filter((m) => m.free_tier !== true).length : 0
  const shown = models.filter((m) => (!filtering || showAll || m.free_tier === true || picked[m.id])
    && `${m.id} ${m.name}`.toLowerCase().includes(filter.toLowerCase()))
  const toggle = (m: ProviderModel) => {
    const next = { ...picked }
    if (next[m.id]) delete next[m.id]
    else next[m.id] = { name: '', label: m.name, context: '', output: '' }
    setPicked(next)
  }
  const edit = (id: string, k: keyof Pick, v: string) => setPicked({ ...picked, [id]: { ...picked[id], [k]: v } })
  return (
    <div className="space-y-2">
      {freeOnly && !checked && <p className="text-xs" style={{ color: 'var(--warn)' }}>Google’s pricing page could not be read, so all models are listed. Some may have no free tier.</p>}
      {filtering && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="muted">Free tier according to Google’s pricing page, read just now or within the last hour.</span>
          {hidden > 0 && <label className="flex items-center gap-1.5"><input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />Show the other {hidden} models</label>}
        </div>
      )}
      {models.length > 8 && <input className="input" placeholder="Filter models" value={filter} onChange={(e) => setFilter(e.target.value)} />}
      <div className="max-h-80 space-y-1 overflow-auto rounded-xl border p-2" style={{ borderColor: 'var(--border)' }}>
        {shown.map((m) => {
          const p = picked[m.id]
          const inUse = taken.includes(m.id)
          return (
            <div key={m.id} className="rounded-lg p-2" style={p ? { background: 'color-mix(in srgb, var(--accent) 8%, transparent)' } : undefined}>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={!!p} onChange={() => toggle(m)} />
                <span className="font-medium">{m.name}</span><span className="mono muted text-xs">{m.id}</span>
                {m.context && <span className="chip">{fmtNum(m.context)} ctx</span>}
                {m.vision && <span className="chip">images</span>}
                {m.reasoning && <span className="chip">reasoning</span>}
                {filtering && m.free_tier === false && <span className="chip" style={{ color: 'var(--warn)' }}>paid only</span>}
                {filtering && m.free_tier == null && <span className="chip">free tier not stated</span>}
                {inUse && <span className="chip">already added</span>}
              </label>
              {p && (
                <div className="mt-2 grid gap-2 pl-6 md:grid-cols-3">
                  <Field label="Name shown in OpenCode" hint={p.name ? undefined : 'Filled from the display name. With several models, the model name is added. You can edit it.'}>
                    <input className="input" required value={shownName(p, prefix, Object.keys(picked).length)} onChange={(e) => edit(m.id, 'name', e.target.value)} />
                  </Field>
                  {(!m.context || !m.output) && (
                    <>
                      <Field label="Context limit" hint="Unknown model: enter it"><input className="input" type="number" min={1} required value={p.context} onChange={(e) => edit(m.id, 'context', e.target.value)} /></Field>
                      <Field label="Output limit"><input className="input" type="number" min={1} required value={p.output} onChange={(e) => edit(m.id, 'output', e.target.value)} /></Field>
                    </>
                  )}
                </div>
              )}
            </div>
          )
        })}
        {shown.length === 0 && <p className="muted p-2">No models match.</p>}
      </div>
    </div>
  )
}

const choices = (picked: Record<string, Pick>, prefix: string) => Object.entries(picked).map(([model, p], _, all) => ({
  model, display_name: shownName(p, prefix, all.length).trim() || undefined,
  context_limit: p.context ? Number(p.context) : undefined, output_limit: p.output ? Number(p.output) : undefined,
}))

function AccountForm({ account, notice, onDone }: { account: Account | null; notice: string; onDone: (msg?: string) => void }) {
  const [f, setF] = useState({
    provider: (account?.provider ?? 'gemini') as ProviderId,
    display_name: account?.display_name ?? '', api_key: '', project_id: account?.project_id ?? '',
    tier: account?.tier ?? 'free', legitimacy_ack: account?.legitimacy_ack ?? false,
    legitimacy_reason: account?.legitimacy_ack_reason ?? '',
  })
  const [models, setModels] = useState<ProviderModel[] | null>(null)
  const [picked, setPicked] = useState<Record<string, Pick>>({})
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const set = (k: keyof typeof f, v: string | boolean) => setF({ ...f, [k]: v })
  const gemini = f.provider === 'gemini'
  const provider = PROVIDERS.find((p) => p.id === f.provider)!
  const badProject = gemini && f.project_id !== '' && !PROJECT_RE.test(f.project_id.trim())
  const needsAck = gemini && f.tier === 'free'

  function changeProvider(v: ProviderId) {
    setF({ ...f, provider: v, tier: v === 'gemini' ? f.tier : 'paid' })
    setModels(null)
    setPicked({})
  }

  async function loadModels() {
    setLoading(true)
    setError(null)
    try {
      const res = await api('/accounts/provider-models', 'POST', { provider: f.provider, api_key: f.api_key })
      setModels(res.models)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setLoading(false)
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    const body: Record<string, unknown> = { ...f }
    if (!f.api_key) delete body.api_key
    if (!gemini) { delete body.tier; delete body.legitimacy_ack; delete body.legitimacy_reason }
    if (!f.project_id.trim()) body.project_id = null
    if (account) {
      delete body.provider
      // Keep the original confirmation date: only resend the acknowledgement if it changed.
      if (account.legitimacy_ack && f.legitimacy_reason === (account.legitimacy_ack_reason ?? '')) {
        delete body.legitimacy_ack
        delete body.legitimacy_reason
      }
    } else {
      if (!Object.keys(picked).length) { setError('Load the models and tick at least one: each ticked model appears in OpenCode.'); return }
      body.models = choices(picked, f.display_name.trim())
    }
    try {
      const res = await api(account ? `/accounts/${account.id}` : '/accounts', account ? 'PATCH' : 'POST', body)
      onDone(res.opencode_sync.ok ? 'Saved. Restart OpenCode to see model changes.' : `Saved, but sync failed: ${res.opencode_sync.error}`)
    } catch (err) {
      setError((err as Error).message)
    }
  }

  return (
    <Card title={account ? `Edit ${account.display_name}` : 'New account'} help={HELP.accountForm}>
      <form onSubmit={submit} className="grid gap-3 md:grid-cols-2">
        {!account && (
          <Field label="Provider" hint={`Shown in OpenCode under “${provider.section}”. API keys only: Claude Pro/Max and ChatGPT Plus/Pro subscriptions cannot be used.`}>
            <Select label="Provider" value={f.provider} onChange={(v) => changeProvider(v as ProviderId)}
              options={PROVIDERS.map((p) => ({ value: p.id, label: p.label }))} />
          </Field>
        )}
        <Field label="Display name" hint="Name of this account in the dashboard, e.g. “Google Gemini Custom”. Model names in OpenCode start from it.">
          <input className="input" required value={f.display_name} onChange={(e) => set('display_name', e.target.value)} />
        </Field>
        <Field label="API key" hint={account ? `Current: ${account.key_hint}. Leave empty to keep it.` : <>Stored encrypted. Only the last 4 characters are shown. Create one at <a className="link" href={provider.keyUrl} target="_blank" rel="noreferrer">{new URL(provider.keyUrl).host}</a>.</>}>
          <input className="input" type="password" autoComplete="off" required={!account} value={f.api_key}
            onChange={(e) => { set('api_key', e.target.value); setModels(null); setPicked({}) }} />
        </Field>
        {gemini ? (
          <>
            <Field label="Google Cloud project_id" hint={badProject ? '✕ Not a valid project ID or number' : '“Project” column in aistudio.google.com/apikey. Quota is enforced per project.'}>
              <input className="input" required value={f.project_id} onChange={(e) => set('project_id', e.target.value)} />
            </Field>
            <Field label="Tier">
              <Select label="Tier" value={f.tier} onChange={(v) => set('tier', v)}
                options={[{ value: 'free', label: 'Free' }, { value: 'paid', label: 'Paid' }]} />
            </Field>
          </>
        ) : (
          <Field label={f.provider === 'anthropic' ? 'Organization ID (optional)' : 'Project ID (optional)'}
            hint="Limits belong to the organization/project. Give it if two keys share one, so they are not offered as alternatives to each other. Billed per token (paid).">
            <input className="input mono" value={f.project_id} onChange={(e) => set('project_id', e.target.value)} />
          </Field>
        )}
        {!account && (
          <div className="space-y-2 md:col-span-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">Models to add to OpenCode</span>
              <button type="button" className="btn btn-sm" disabled={!f.api_key || loading} onClick={() => void loadModels()}>
                <Icon name="refresh" size={13} />{loading ? 'Loading...' : models ? 'Reload models' : 'Load models'}
              </button>
              <span className="muted text-xs">{models ? `${Object.keys(picked).length} selected. Each one is a separate model in OpenCode with the same key and quota.` : 'Enter the API key first: the list comes from the provider with that key.'}</span>
            </div>
            {models && <ModelPicker models={models} picked={picked} setPicked={setPicked} prefix={f.display_name.trim()} freeOnly={gemini && f.tier === 'free'} />}
          </div>
        )}
        {needsAck && (
          <div className="space-y-3 rounded-xl border p-4 md:col-span-2" style={{ borderColor: 'color-mix(in srgb, var(--warn) 45%, transparent)', background: 'color-mix(in srgb, var(--warn) 7%, transparent)' }}>
            <p className="flex gap-2"><Icon name="alert" size={16} style={{ color: 'var(--warn)', flex: 'none', marginTop: 2 }} /> {notice}</p>
            <Field label="Legitimate owner or purpose (e.g. personal, work)">
              <input className="input" required value={f.legitimacy_reason} onChange={(e) => set('legitimacy_reason', e.target.value)} />
            </Field>
            <label className="flex items-start gap-2">
              <input type="checkbox" required checked={f.legitimacy_ack} onChange={(e) => set('legitimacy_ack', e.target.checked)} />
              <span>I confirm this account has a distinct legitimate owner or purpose.</span>
            </label>
          </div>
        )}
        <div className="md:col-span-2"><ErrorBox error={error} /></div>
        <div className="flex gap-2 md:col-span-2">
          <button className="btn btn-primary" disabled={badProject}><Icon name="check" size={14} />Save</button>
          <button type="button" className="btn" onClick={() => onDone()}>Cancel</button>
        </div>
      </form>
    </Card>
  )
}

function Quota({ account }: { account: Account }) {
  const { data, error, reload } = useLoad<{ limits: Limit[]; official_limits_url: string }>(`/accounts/${account.id}/limits`, 15000)
  const [f, setF] = useState({ model: 'gemini-3.5-flash-lite', dimension: 'rpd', limit: '' })
  const [saveError, setSaveError] = useState<string | null>(null)

  async function save(e: FormEvent) {
    e.preventDefault()
    try {
      await api(`/accounts/${account.id}/limits`, 'PUT', { ...f, limit: f.limit ? Number(f.limit) : null })
      setSaveError(null)
      await reload()
    } catch (err) {
      setSaveError((err as Error).message)
    }
  }

  return (
    <Card title={`Quota and usage: ${account.display_name}`} help={HELP.quota}>
      <p className="muted mb-2 text-xs">
        Consumption is a local estimate (only what went through this app). Percentages appear only against a known limit.{' '}
        <a className="link" href={data?.official_limits_url} target="_blank" rel="noreferrer">Official limits</a>
      </p>
      <ErrorBox error={error ?? saveError} />
      <table className="tbl">
        <thead><tr><th>Model</th><th>Dimension</th><th>Used (estimate)</th><th>Limit</th><th>%</th><th>Blocked until</th></tr></thead>
        <tbody>
          {data?.limits.map((l) => (
            <tr key={`${l.model}-${l.dimension}`}>
              <td className="mono">{l.model}</td><td><span className="chip">{l.dimension.toUpperCase()}</span></td><td className="num">{fmtNum(l.used)}</td>
              <td>{l.limit ? `${fmtNum(l.limit)} (${l.limit_source})` : 'unknown'}</td>
              <td>{l.percent === null ? '-' : `${l.percent} %`}</td>
              <td>{l.blocked_until ? `${fmtTime(l.blocked_until)}${l.blocked_estimated ? ' (estimate)' : ''}` : '-'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <form onSubmit={save} className="mt-3 flex flex-wrap items-end gap-2">
        <Field label="Model"><input className="input" required value={f.model} onChange={(e) => setF({ ...f, model: e.target.value })} /></Field>
        <Field label="Dimension">
          <Select label="Dimension" value={f.dimension} onChange={(v) => setF({ ...f, dimension: v })}
            options={['rpm', 'tpm', 'rpd', 'tpd', 'monthly'].map((d) => ({ value: d, label: d === 'monthly' ? 'Monthly' : d.toUpperCase() }))} />
        </Field>
        <Field label="Limit (empty removes)"><input className="input" type="number" min={1} value={f.limit} onChange={(e) => setF({ ...f, limit: e.target.value })} /></Field>
        <button className="btn btn-primary">Set limit</button>
      </form>
    </Card>
  )
}

/** Adds more models to an existing account, picked from the models its key can use right now. */
function ModelForm({ account, taken, onDone }: { account: Account; taken: string[]; onDone: (msg?: string) => void }) {
  const { data, error: loadError } = useLoad<{ models: ProviderModel[] }>(`/accounts/${account.id}/models`)
  const [picked, setPicked] = useState<Record<string, Pick>>({})
  const [error, setError] = useState<string | null>(null)
  async function submit(e: FormEvent) {
    e.preventDefault()
    const list = choices(picked, account.display_name)
    if (!list.length) { setError('Tick at least one model.'); return }
    try {
      let res
      for (const c of list) res = await api('/aliases', 'POST', { account_id: account.id, upstream_model: c.model, display_name: c.display_name, context_limit: c.context_limit, output_limit: c.output_limit })
      onDone(res.opencode_sync.ok ? `${list.length} model(s) added. Restart OpenCode to see them.` : `Added, but sync failed: ${res.opencode_sync.error}`)
    } catch (err) {
      setError((err as Error).message)
    }
  }
  return (
    <Card title={`Add models to ${account.display_name}`} subtitle="Models this key can use now. Same key and quota as the account. Each ticked model is a separate entry in OpenCode." help={HELP.addModel}>
      <form onSubmit={submit} className="space-y-3">
        <ErrorBox error={loadError} />
        {!data && !loadError && <p className="muted">Loading the models of this key...</p>}
        {data && <ModelPicker models={data.models} picked={picked} setPicked={setPicked} prefix={account.display_name} taken={taken} freeOnly={account.tier === 'free'} />}
        <ErrorBox error={error} />
        <div className="flex gap-2">
          <button className="btn btn-primary" disabled={!Object.keys(picked).length}><Icon name="plus" size={14} />Add {Object.keys(picked).length || ''} model{Object.keys(picked).length === 1 ? '' : 's'}</button>
          <button type="button" className="btn" onClick={() => onDone()}>Cancel</button>
        </div>
      </form>
    </Card>
  )
}

export default function Accounts() {
  const { data, error, reload } = useLoad<Account[]>('/accounts', 15000)
  const notice = useLoad<{ text: string }>('/accounts/legal-notice')
  const [editing, setEditing] = useState<Account | 'new' | null>(null)
  const [quotaFor, setQuotaFor] = useState<number | null>(null)
  const [modelFor, setModelFor] = useState<Account | null>(null)
  const aliases = useLoad<Alias[]>('/aliases', 15000)
  const [message, setMessage] = useState<string | null>(null)

  async function run(fn: () => Promise<string>) {
    try {
      setMessage(await fn())
      await Promise.all([reload(), aliases.reload()])
    } catch (e) {
      setMessage(`✕ ${(e as Error).message}`)
    }
  }
  const test = (a: Account) => run(async () => {
    setMessage(`Testing ${a.display_name}...`)
    const r = await api(`/accounts/${a.id}/test`, 'POST')
    return r.ok ? `● ${a.display_name}: ${r.model} answered in ${r.latency_ms} ms` : `✕ ${a.display_name}: ${r.error_class}. ${r.error}`
  })
  const toggle = (a: Account) => run(async () => {
    await api(`/accounts/${a.id}`, 'PATCH', { enabled: !a.enabled })
    return 'Saved. Restart OpenCode to see model changes.'
  })
  const remove = (a: Account) => {
    if (!confirm(`Delete ${a.display_name}? Its models are disabled; usage history is kept.`)) return
    void run(async () => { await api(`/accounts/${a.id}`, 'DELETE'); return 'Account deleted.' })
  }
  const selected = data?.find((a) => a.id === quotaFor)

  return (
    <Page title="Accounts" help={HELP.accounts} subtitle="Gemini, Claude and OpenAI API keys. Each shows up in its own section of OpenCode's /models. Keys are encrypted and only the last 4 characters are ever shown."
      actions={<button className="btn btn-primary" onClick={() => setEditing('new')}><Icon name="plus" size={15} />Add account</button>}>
      <ErrorBox error={error} />
      <Banner message={message} onClose={() => setMessage(null)} />
      {editing && (
        <AccountForm key={editing === 'new' ? 'new' : editing.id} account={editing === 'new' ? null : editing}
          notice={notice.data?.text ?? ''} onDone={(m) => { setEditing(null); if (m) setMessage(m); void reload(); void aliases.reload() }} />
      )}
      {modelFor && (
        <ModelForm key={modelFor.id} account={modelFor} taken={aliases.data?.filter((m) => m.account_id === modelFor.id).map((m) => m.upstream_model) ?? []} onDone={(m) => { setModelFor(null); if (m) setMessage(m); void aliases.reload() }} />
      )}
      <Card>
        <table className="tbl">
          <thead><tr><th>Account</th><th>Provider</th><th>Models in OpenCode</th><th>Key</th><th>Quota scope</th><th>Tier</th><th>Status</th><th>Last error</th><th className="text-right">Operations</th></tr></thead>
          <tbody>
            {data?.map((a) => (
              <tr key={a.id}>
                <td>
                  <div className="flex items-center gap-2.5">
                    <Avatar name={a.display_name} size={32} />
                    <span className="font-medium">{a.display_name}</span>
                  </div>
                </td>
                <td className="whitespace-nowrap">{providerLabel(a.provider)}</td>
                <td>
                  {(() => {
                    const own = aliases.data?.filter((m) => m.account_id === a.id) ?? []
                    return own.length ? own.map((m) => <div key={m.id} className="whitespace-nowrap" title={`${m.section}: ${m.qualified_id}`}>{m.display_name}{!m.enabled && <span className="muted"> (off)</span>}</div>)
                      : aliases.data && <span style={{ color: 'var(--warn)' }}>None: not in OpenCode</span>
                  })()}
                </td>
                <td className="mono">{a.key_hint}</td><td className="mono">{a.quota_scope}</td><td><span className="chip uppercase">{a.tier}</span></td>
                <td><Status value={a.status} /></td>
                <td className="muted max-w-56 truncate" title={a.last_error ?? ''}>{a.last_error_class ?? '-'}</td>
                <td className="whitespace-nowrap text-right">
                  <Operations label={`Operations for ${a.display_name}`} items={[
                    { label: 'Add models', icon: 'plus', onSelect: () => setModelFor(a) },
                    { label: 'Test connection', icon: 'flask', onSelect: () => void test(a) },
                    { label: quotaFor === a.id ? 'Hide quota' : 'Quota', icon: 'gauge', onSelect: () => setQuotaFor(quotaFor === a.id ? null : a.id) },
                    { label: 'Edit', icon: 'edit', onSelect: () => setEditing(a) },
                    { label: a.enabled ? 'Disable' : 'Enable', icon: 'power', onSelect: () => void toggle(a) },
                    { label: 'Delete', icon: 'trash', onSelect: () => remove(a), danger: true },
                  ]} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {data?.length === 0 && <Empty icon="accounts">No accounts yet. Add your first API key.</Empty>}
      </Card>
      {selected && <Quota key={selected.id} account={selected} />}
    </Page>
  )
}
