import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { HELP } from '../components/help'
import { Icon } from '../components/icons'
import { Operations } from '../components/operations'
import { Select } from '../components/select'
import { Banner, Card, Empty, ErrorBox, Field, fmtNum, fmtTime, Page, Status } from '../components/ui'
import { Avatar } from '../components/quota'
import { useLoad } from '../hooks/useLoad'
import { api, COMPAT_PROVIDERS, PROVIDERS, providerLabel, type Account, type Alias, type Limit, type ProviderId, type ProviderModel } from '../services/api'
import { ask } from '../components/confirm'

const PROJECT_RE = /^(projects\/)?([a-z][a-z0-9-]{4,28}[a-z0-9]|\d{6,20})$/

type Pick = { label: string; context: string; output: string; vision: boolean; reasoning: boolean; tools: boolean }

/** The only name the user types is the account's. Each model is shown in OpenCode as "<account> - <model>". */
export const modelName = (account: string, model: string) => (account.trim() ? `${account.trim()} - ${model}` : model)

const money = (v: number) => (v >= 1 ? v.toFixed(2) : v.toPrecision(2)).replace(/\.?0+$/, '')

/** Checklist of the models a key can use. Models already in OpenCode start ticked: unticking one (when the caller
 *  allows it) marks it for removal. Each new tick becomes its own entry in OpenCode. */
function ModelPicker({ models, picked, setPicked, prefix, existing = [], freeOnly = false, removing, setRemoving, provider, onCheck }: {
  models: ProviderModel[]; picked: Record<string, Pick>; setPicked: (p: Record<string, Pick>) => void; prefix: string
  existing?: Alias[]; freeOnly?: boolean; removing?: number[]; setRemoving?: (ids: number[]) => void; provider: string
  /** Sends one tiny request to each model and says which ones answer (providers that do not list their free models). */
  onCheck?: (ids: string[]) => Promise<Record<string, string>>
}) {
  const [filter, setFilter] = useState('')
  const [found, setFound] = useState<Record<string, string>>({})   // results of "Check which are free"
  const [checking, setChecking] = useState(false)
  const [checkError, setCheckError] = useState<string | null>(null)
  const active = (id: string) => existing.find((a) => a.upstream_model === id && a.enabled)
  const removed = (id: string) => !active(id) && existing.some((a) => a.upstream_model === id)
  // Free or paid, as the server worked it out (free_why says from where), updated by a check done here.
  const free = (m: ProviderModel): boolean | null => (found[m.id] === 'free' ? true : found[m.id] === 'paid' ? false : typeof m.free_tier === 'boolean' ? m.free_tier : null)
  const why = (m: ProviderModel) => (found[m.id] === 'free' || found[m.id] === 'paid' ? 'checked' : m.free_why)
  // A model refused for another reason than the plan stays out of the list (unless it is in use).
  const usable = (m: ProviderModel) => !m.refused || m.needs_plan || found[m.id] === 'paid'
  const listed = models.filter(usable)
  const count = { all: listed.length, free: listed.filter((m) => free(m) === true).length, paid: listed.filter((m) => free(m) === false).length,
    unknown: listed.filter((m) => free(m) === null).length }
  const [kind, setKind] = useState<'all' | 'free' | 'paid' | 'unknown'>(freeOnly && count.free > 0 ? 'free' : 'all')
  useEffect(() => { setKind(freeOnly && count.free > 0 ? 'free' : 'all') }, [freeOnly])   // eslint-disable-line react-hooks/exhaustive-deps
  const matches = (m: ProviderModel) => kind === 'all' || (kind === 'free' ? free(m) === true : kind === 'paid' ? free(m) === false : free(m) === null)
  const hidden = models.filter((m) => !usable(m) && !active(m.id)).length
  const shown = models.filter((m) => ((usable(m) && matches(m)) || active(m.id)) && `${m.id} ${m.name}`.toLowerCase().includes(filter.toLowerCase()))
  const known = count.free + count.paid > 0
  const groups: [string, ProviderModel[]][] = known
    ? [['Free', shown.filter((m) => free(m) === true)], ['Paid', shown.filter((m) => free(m) === false)], ['Not confirmed', shown.filter((m) => free(m) === null)]]
    : [['', shown]]
  const source = FREE_SOURCE[provider] ?? 'the provider’s own data'
  const section = PROVIDERS.find((p) => p.id === provider)?.section ?? provider
  const unknownIds = listed.filter((m) => free(m) === null && !found[m.id]).map((m) => m.id)
  async function check() {
    if (!onCheck) return
    setChecking(true)
    setCheckError(null)
    try { setFound({ ...found, ...(await onCheck(unknownIds.slice(0, 40))) }) } catch (e) { setCheckError((e as Error).message) } finally { setChecking(false) }
  }
  const toggle = (m: ProviderModel) => {
    const inUse = active(m.id)
    if (inUse) {
      if (!setRemoving || !removing) return
      setRemoving(removing.includes(inUse.id) ? removing.filter((x) => x !== inUse.id) : [...removing, inUse.id])
      return
    }
    const next = { ...picked }
    if (next[m.id]) delete next[m.id]
    else next[m.id] = { label: m.name, context: m.context ? String(m.context) : '', output: m.output ? String(m.output) : '',
      vision: m.vision, reasoning: m.reasoning, tools: m.tools }
    setPicked(next)
  }
  const edit = (id: string, k: 'context' | 'output', v: string) => setPicked({ ...picked, [id]: { ...picked[id], [k]: v } })
  const row = (m: ProviderModel) => {
    const p = picked[m.id]
    const inUse = active(m.id)
    const dropping = !!inUse && !!removing?.includes(inUse.id)
    const on = !!p || (!!inUse && !dropping)
    const tint = dropping ? 'var(--bad)' : 'var(--accent)'
    return (
      <div key={m.id} className="min-w-0 rounded-lg p-2" style={on || dropping ? { background: `color-mix(in srgb, ${tint} 8%, transparent)` } : undefined}>
        <label className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <input type="checkbox" checked={on} disabled={!!inUse && !setRemoving} onChange={() => toggle(m)} />
          <span className="min-w-0 break-words font-medium">{m.name}</span><span className="mono muted min-w-0 [overflow-wrap:anywhere] text-xs">{m.id}</span>
          {free(m) === true && <span className="chip" style={{ color: 'var(--good)' }} title={WHY[why(m) ?? ''] ?? ''}>free</span>}
          {free(m) === false && <span className="chip" style={{ color: 'var(--warn)' }} title={WHY[why(m) ?? ''] ?? ''}>{why(m) === 'refused' ? 'needs a paid plan' : 'paid'}</span>}
          {free(m) !== true && m.price_in != null && <span className="chip" title="USD per 1M tokens, input / output">${money(m.price_in)} / ${money(m.price_out ?? 0)} per 1M</span>}
          {m.context && <span className="chip">{fmtNum(m.context)} ctx</span>}
          {m.vision && <span className="chip">images</span>}
          {m.reasoning && <span className="chip">reasoning</span>}
          {m.known && !m.tools && <span className="chip" style={{ color: 'var(--warn)' }} title="OpenCode's agents need tool calls">no tools</span>}
          {inUse && m.refused && !m.needs_plan && <span className="chip" style={{ color: 'var(--bad)' }}>refused by the provider</span>}
          {found[m.id] === 'limited' && <span className="chip" title="Rate limited while checking: try again later">not checked (limit)</span>}
          {inUse && !dropping && <span className="chip" style={{ color: 'var(--good)' }}>in OpenCode</span>}
          {dropping && <span className="chip" style={{ color: 'var(--bad)' }}>to remove</span>}
          {removed(m.id) && !p && <span className="chip">disabled</span>}
        </label>
        {on && (
          <div className="muted mt-1 break-words pl-6 text-xs">Shown in OpenCode as <b className="text-[var(--ink)]">{inUse ? inUse.display_name : modelName(prefix, m.name)}</b></div>
        )}
        {p && (!m.context || !m.output) && (
          <div className="mt-2 grid gap-2 pl-6 sm:grid-cols-2 md:grid-cols-3">
            <Field label="Context limit" hint="Optional: the provider does not say. Empty uses 128,000"><input className="input" type="number" min={1} placeholder="128000" value={p.context} onChange={(e) => edit(m.id, 'context', e.target.value)} /></Field>
            <Field label="Output limit" hint="Optional. Empty uses 8,192"><input className="input" type="number" min={1} placeholder="8192" value={p.output} onChange={(e) => edit(m.id, 'output', e.target.value)} /></Field>
          </div>
        )}
      </div>
    )
  }
  return (
    <div className="min-w-0 space-y-2">
      {known
        ? <p className="muted text-xs">Free or paid according to {source}{count.unknown > 0 ? `; ${count.unknown} not confirmed` : ''}. A model answered for a free account, or checked here, counts as free; one refused with “add credits or subscribe” as paid.</p>
        : <p className="text-xs" style={{ color: 'var(--warn)' }}>{section} does not say which models its free plan covers, so they are not confirmed yet. Check them below, or a model that answers (or is refused with “add credits or subscribe”) is sorted by itself.</p>}
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Show models">
        {([['all', 'All'], ['free', 'Free'], ['paid', 'Paid'], ['unknown', 'Not confirmed']] as const).map(([k, label]) => (
          <button key={k} type="button" className={`btn btn-sm ${kind === k ? 'btn-primary' : ''}`} aria-pressed={kind === k} onClick={() => setKind(k)}
            disabled={k !== 'all' && count[k] === 0}>{label} · {count[k]}</button>
        ))}
        {onCheck && unknownIds.length > 0 && (
          <button type="button" className="btn btn-sm" disabled={checking} onClick={() => void check()}
            title="Sends one tiny request (1 token) to each model not confirmed yet, up to 40: it uses a few requests of this key's free limits.">
            <Icon name="refresh" size={13} />{checking ? 'Checking…' : `Check which are free (${Math.min(40, unknownIds.length)})`}</button>
        )}
      </div>
      {checkError && <p role="alert" className="text-xs" style={{ color: 'var(--bad)' }}>{checkError}</p>}
      {hidden > 0 && <p className="muted text-xs">{hidden} model{hidden === 1 ? '' : 's'} refused by the provider for this account in the last 30 days {hidden === 1 ? 'is' : 'are'} not listed.</p>}
      {models.length > 8 && <input className="input" placeholder="Filter models" value={filter} onChange={(e) => setFilter(e.target.value)} />}
      <div className="max-h-96 space-y-1 overflow-auto rounded-xl border p-2" style={{ borderColor: 'var(--border)' }}>
        {groups.filter(([, list]) => list.length || !known).map(([title, list]) => (
          <div key={title || 'all'} className="space-y-1">
            {title && <div className="eyebrow sticky top-0 z-[1] px-2 py-1" style={{ background: 'var(--surface-solid)' }}>{title} ({list.length})</div>}
            {list.map(row)}
          </div>
        ))}
        {shown.length === 0 && <p className="muted p-2">No models match.</p>}
      </div>
    </div>
  )
}

/** What OpenCode will list for this account: the models it has now and the ones about to be added. */
function ModelSummary({ existing, adding, removing = [] }: { existing: string[]; adding: string[]; removing?: string[] }) {
  const keep = existing.filter((n) => !removing.includes(n))
  return (
    <div className={`grid gap-3 rounded-xl border p-3 text-sm ${removing.length ? 'md:grid-cols-3' : 'md:grid-cols-2'}`} style={{ borderColor: 'var(--border)' }}>
      <div className="min-w-0 break-words">
        <div className="eyebrow mb-1">Kept in OpenCode ({keep.length})</div>
        {keep.length ? keep.map((n) => <div key={n}>{n}</div>) : <div className="muted">None</div>}
      </div>
      <div className="min-w-0 break-words">
        <div className="eyebrow mb-1">To add ({adding.length})</div>
        {adding.length ? adding.map((n) => <div key={n} style={{ color: 'var(--accent)' }}>+ {n}</div>) : <div className="muted">Tick the models you want</div>}
      </div>
      {removing.length > 0 && (
        <div className="min-w-0 break-words">
          <div className="eyebrow mb-1">To remove ({removing.length})</div>
          {removing.map((n) => <div key={n} style={{ color: 'var(--bad)' }}>− {n}</div>)}
          <div className="muted mt-1 text-xs">Their usage, errors and limits are deleted too.</div>
        </div>
      )}
    </div>
  )
}

const choices = (picked: Record<string, Pick>, prefix: string) => Object.entries(picked).map(([model, p]) => ({
  model, display_name: modelName(prefix, p.label),
  context_limit: p.context ? Number(p.context) : undefined, output_limit: p.output ? Number(p.output) : undefined,
  cap_vision: p.vision, cap_reasoning: p.reasoning, cap_tools: p.tools,
}))

const REMOVE_WARNING = 'are removed from OpenCode and their usage history, errors and limits are deleted. This cannot be undone.'
const TIER_PROVIDERS: string[] = ['gemini', 'openrouter', ...COMPAT_PROVIDERS]
/** Providers whose own data says which models are free (the others' free plans cover models by rate limit, not by price). */
export const FREE_LISTED: string[] = ['gemini', 'openrouter', 'kilo', 'pollinations', 'zai']
/** Where a model's free or paid mark comes from (server: free_detect.py). */
const WHY: Record<string, string> = { listed: 'Said by the provider itself', plan: 'The provider’s free plan includes every model, with limits',
  used: 'It answered for a free account of this provider in the last 30 days', checked: 'Checked here with one tiny request',
  refused: 'Refused with “add credits or subscribe”' }
const FREE_SOURCE: Record<string, string> = {
  groq: 'Groq’s free plan (every model, with rate limits)', cerebras: 'Cerebras’ free tier (every model, with rate limits)',
  nvidia: 'NVIDIA’s API catalog (every model, with free credits)', cloudflare: 'Cloudflare’s daily free allocation (every model)',
  cohere: 'Cohere’s trial keys (every model, with rate limits)', vercel: 'Vercel’s models page (free tier credit)', openrouter: 'OpenRouter’s price list', gemini: 'Google’s pricing page (read within the last hour)',
  kilo: 'Kilo’s own list of free models', pollinations: 'Pollinations’ own list (models marked paid only are left out)', zai: 'Z.ai’s price list (the GLM Flash models are free)' }

function AccountForm({ account, aliases, notices, onDone, onAddModels }: {
  account: Account | null; aliases: Alias[]; notices: Record<string, string>; onDone: (msg?: string) => void; onAddModels: () => void
}) {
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
  const openrouter = f.provider === 'openrouter'
  const compat = COMPAT_PROVIDERS.includes(f.provider)
  const cloudflare = f.provider === 'cloudflare'
  // Workers AI needs the Cloudflare account id in every URL: it travels with the token as "<account id>:<token>".
  const key = cloudflare && f.api_key ? `${f.project_id.trim()}:${f.api_key}` : f.api_key
  const hasTier = TIER_PROVIDERS.includes(f.provider)
  const provider = PROVIDERS.find((p) => p.id === f.provider)!
  const badProject = gemini && f.project_id !== '' && !PROJECT_RE.test(f.project_id.trim())
  const needsAck = hasTier && f.tier === 'free'
  const notice = notices[f.provider] ?? ''

  function changeProvider(v: ProviderId) {
    setF({ ...f, provider: v, tier: TIER_PROVIDERS.includes(v) ? f.tier : 'paid', project_id: v === 'openrouter' ? '' : f.project_id })
    setModels(null)
    setPicked({})
  }

  async function loadModels() {
    setLoading(true)
    setError(null)
    try {
      const res = await api('/accounts/provider-models', 'POST', { provider: f.provider, api_key: key })
      setModels(res.models)
      if (f.provider === 'openrouter') setF((cur) => ({ ...cur, project_id: res.owner ?? '' }))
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
    else body.api_key = key
    if (!hasTier) { delete body.tier; delete body.legitimacy_ack; delete body.legitimacy_reason }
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
        <Field label="Display name" hint="Name of this account, e.g. “Google Gemini Custom”. Each model appears in OpenCode as “Google Gemini Custom - Gemini 4 Hydrogen”.">
          <input className="input" required value={f.display_name} onChange={(e) => set('display_name', e.target.value)} />
        </Field>
        <Field label="API key" hint={account ? `Current: ${account.key_hint}. Leave empty to keep it.` : <>Stored encrypted. Only the last 4 characters are shown. Create one at <a className="link" href={provider.keyUrl} target="_blank" rel="noreferrer">{new URL(provider.keyUrl).host}</a>.</>}>
          <input className="input" type="password" autoComplete="off" required={!account} value={f.api_key}
            onChange={(e) => { set('api_key', e.target.value); setModels(null); setPicked({}) }} />
        </Field>
        {openrouter ? (
          <>
            <Field label="OpenRouter user (detected)" hint="Read from OpenRouter when the models load. Limits belong to the user, not to the key: two keys of one user are the same quota and cannot be added twice.">
              <input className="input mono" readOnly value={f.project_id || (account ? '' : 'Load the models to detect it')} />
            </Field>
            <Field label="Tier" hint="Free lists only the free models (20 requests/min, 50 a day, or 1000 with 10 credits bought). Paid lists free and paid ones, billed per token.">
              <Select label="Tier" value={f.tier} onChange={(v) => set('tier', v)}
                options={[{ value: 'free', label: 'Free' }, { value: 'paid', label: 'Paid (credits)' }]} />
            </Field>
          </>
        ) : compat ? (
          <>
          {cloudflare && (
            <Field label="Cloudflare account ID" hint="On the Workers AI page of dash.cloudflare.com, or in the URL after dash.cloudflare.com/. Not secret.">
              <input className="input mono" required value={f.project_id} onChange={(e) => { set('project_id', e.target.value); setModels(null); setPicked({}) }} />
            </Field>
          )}
          <Field label="Tier" hint={`Free uses ${provider.label.replace(/ \([^)]*\)$/, '')}'s free tier, for your own use and within its terms. ${FREE_LISTED.includes(f.provider) ? 'The list then shows only the models the provider marks as free.' : 'Which models are free is on its page: use Test to see if one is refused.'} Paid is billed by the provider.`}>
            <Select label="Tier" value={f.tier} onChange={(v) => set('tier', v)}
              options={[{ value: 'free', label: 'Free' }, { value: 'paid', label: 'Paid' }]} />
          </Field>
          </>
        ) : gemini ? (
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
              <button type="button" className="btn btn-sm" disabled={!f.api_key || (cloudflare && !f.project_id.trim()) || loading} onClick={() => void loadModels()}>
                <Icon name="refresh" size={13} />{loading ? 'Loading...' : models ? 'Reload models' : 'Load models'}
              </button>
              <span className="muted text-xs">{models ? `${Object.keys(picked).length} selected. Each one is a separate model in OpenCode with the same key and quota.` : 'Enter the API key first: the list comes from the provider with that key.'}</span>
            </div>
            {models && <ModelPicker models={models} picked={picked} setPicked={setPicked} prefix={f.display_name} freeOnly={hasTier && f.tier === 'free'} provider={f.provider}
              onCheck={compat ? async (ids) => (await api('/accounts/check-models', 'POST', { provider: f.provider, api_key: key, models: ids })).results : undefined} />}
            {models && <ModelSummary existing={[]} adding={choices(picked, f.display_name).map((c) => c.display_name)} />}
          </div>
        )}
        {account && (
          <div className="flex min-w-0 flex-wrap items-center gap-3 md:col-span-2">
            <span className="font-medium">Models in OpenCode</span>
            <span className="muted min-w-0 break-words">{aliases.filter((a) => a.enabled).map((a) => a.display_name).join(', ') || 'None'}</span>
            <button type="button" className="btn btn-sm" onClick={onAddModels}><Icon name="plus" size={13} />Add or remove models</button>
          </div>
        )}
        {needsAck && (
          <div className="space-y-3 rounded-xl border p-4 md:col-span-2" style={{ borderColor: 'color-mix(in srgb, var(--warn) 45%, transparent)', background: 'color-mix(in srgb, var(--warn) 7%, transparent)' }}>
            <p className="flex min-w-0 gap-2 break-words"><Icon name="alert" size={16} style={{ color: 'var(--warn)', flex: 'none', marginTop: 2 }} /> {notice}</p>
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

/** A form opened from a row of the list: the page brings it into view, wherever the list was scrolled to. */
function Here({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => { box.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }) }, [])
  return <div ref={box} style={{ scrollMarginTop: '1rem' }}>{children}</div>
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

/** Adds more models to an existing account. The ones it already has stay ticked; a summary shows what changes. */
function ModelForm({ account, aliases, onChanged, onClose, onSaved }: {
  account: Account; aliases: Alias[]; onChanged: () => Promise<unknown>; onClose: () => void
  /** The models were saved: the page closes this form, shows the message and goes back to the list of accounts. */
  onSaved: (message: string) => void
}) {
  const { data, error: loadError, reload } = useLoad<{ models: ProviderModel[] }>(`/accounts/${account.id}/models`)
  const [picked, setPicked] = useState<Record<string, Pick>>({})
  const [removing, setRemoving] = useState<number[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<string | null>(null)
  const list = choices(picked, account.display_name)
  const dropping = aliases.filter((a) => removing.includes(a.id))
  const changes = list.length + dropping.length

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!changes) { setError('Tick a model to add it or untick one to remove it.'); return }
    const names = (xs: string[]) => xs.join(', ')
    if (dropping.length && list.length) {
      // Adding and removing at once: one Save, saying both.
      if (!(await ask({ title: 'Save changes?', confirm: 'Save',
        message: `To remove: ${names(dropping.map((a) => a.display_name))}. They leave OpenCode and their usage history, errors and limits are deleted; this cannot be undone. To add: ${names(list.map((c) => c.display_name))}.` }))) return
    } else if (dropping.length && !(await ask({ title: `Remove ${dropping.length === 1 ? 'this model' : `${dropping.length} models`}?`, message: `${names(dropping.map((a) => a.display_name))} ${REMOVE_WARNING}`, confirm: 'Remove', danger: true }))) return
    setBusy(true)
    setError(null)
    try {
      let res
      for (const a of dropping) res = await api(`/aliases/${a.id}`, 'DELETE')
      for (const c of list) {
        const old = aliases.find((a) => a.upstream_model === c.model)  // removed earlier: bring it back
        res = old
          ? await api(`/aliases/${old.id}`, 'PATCH', { enabled: true, display_name: c.display_name })
          : await api('/aliases', 'POST', { account_id: account.id, upstream_model: c.model, display_name: c.display_name, context_limit: c.context_limit, output_limit: c.output_limit })
      }
      setPicked({})
      setRemoving([])
      await onChanged()
      const done = [list.length && `added ${list.map((c) => c.display_name).join(', ')}`,
        dropping.length && `removed ${dropping.map((a) => a.display_name).join(', ')}`].filter(Boolean).join('; ')
      onSaved(res.opencode_sync.ok
        ? `Done: ${done}. The OpenCode config is updated: restart OpenCode (quit the desktop app completely) to see the change in /models.`
        : `✕ Saved (${done}), but the OpenCode config could not be written: ${res.opencode_sync.error}`)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function sync() {
    setError(null)
    try {
      const r = await api('/opencode/sync', 'POST')
      setResult(r.ok ? `OpenCode config rewritten with ${r.models.length} model(s). Restart OpenCode to load it.` : `✕ ${r.error}`)
    } catch (err) {
      setError((err as Error).message)
    }
  }

  return (
    <Card title={`Models of ${account.display_name}`} subtitle="Tick to add, untick to remove. Same key and quota as the account. Each ticked model is a separate entry in OpenCode." help={HELP.addModel}>
      <form onSubmit={submit} className="space-y-3">
        <ErrorBox error={loadError} />
        {!data && !loadError && <p className="muted">Loading the models of this key...</p>}
        {data && <ModelPicker models={data.models} picked={picked} setPicked={(p) => { setPicked(p); setResult(null) }} prefix={account.display_name} existing={aliases} freeOnly={account.tier === 'free' && TIER_PROVIDERS.includes(account.provider)}
          onCheck={COMPAT_PROVIDERS.includes(account.provider) ? async (ids) => (await api('/accounts/check-models', 'POST', { account_id: account.id, models: ids })).results : undefined}
          removing={removing} setRemoving={(ids) => { setRemoving(ids); setResult(null) }} provider={account.provider} />}
        <ModelSummary existing={aliases.filter((a) => a.enabled).map((a) => a.display_name)} adding={list.map((c) => c.display_name)} removing={dropping.map((a) => a.display_name)} />
        <ErrorBox error={error} />
        <Banner message={result} onClose={() => setResult(null)} />
        <div className="flex flex-wrap gap-2">
          <button className="btn btn-primary" disabled={!changes || busy}><Icon name="check" size={14} />{busy ? 'Saving...' : 'Save changes'}</button>
          <button type="button" className="btn" onClick={() => void sync()}><Icon name="refresh" size={14} />Sync OpenCode</button>
          <button type="button" className="btn" onClick={() => void reload()}>Reload list</button>
          <button type="button" className="btn" onClick={onClose}>{result ? 'Done' : 'Cancel'}</button>
        </div>
      </form>
    </Card>
  )
}

export default function Accounts() {
  const { data, error, reload } = useLoad<Account[]>('/accounts', 15000)
  const notice = useLoad<{ text: string; texts?: Record<string, string> }>('/accounts/legal-notice')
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
  const remove = async (a: Account) => {
    if (!(await ask({ title: `Delete ${a.display_name}?`, message: 'Its models are removed from OpenCode and its usage history, errors and limits are deleted too. This cannot be undone.', confirm: 'Delete', danger: true }))) return
    void run(async () => { await api(`/accounts/${a.id}`, 'DELETE'); return 'Account deleted.' })
  }
  const selected = data?.find((a) => a.id === quotaFor)

  return (
    <Page title="Accounts" help={HELP.accounts} subtitle="Gemini, Claude, OpenAI, OpenRouter and free-tier providers such as Groq, Cerebras, Mistral, NVIDIA, Cohere, Z.ai, Hugging Face, Ollama Cloud and Cloudflare. Each shows up in its own section of OpenCode's /models. Keys are encrypted and only the last 4 characters are ever shown."
      actions={<button className="btn btn-primary" onClick={() => setEditing('new')}><Icon name="plus" size={15} />Add account</button>}>
      <ErrorBox error={error} />
      {message && <Here key={message}><Banner message={message} onClose={() => setMessage(null)} /></Here>}
      {editing && (
        <Here key={editing === 'new' ? 'new' : editing.id}><AccountForm key={editing === 'new' ? 'new' : editing.id} account={editing === 'new' ? null : editing}
          aliases={editing === 'new' ? [] : aliases.data?.filter((m) => m.account_id === editing.id) ?? []}
          onAddModels={() => { if (editing !== 'new') { setModelFor(editing); setEditing(null) } }}
          notices={notice.data?.texts ?? { gemini: notice.data?.text ?? '' }} onDone={(m) => { setEditing(null); if (m) setMessage(m); void reload(); void aliases.reload() }} /></Here>
      )}
      {modelFor && (
        <Here key={modelFor.id}><ModelForm key={modelFor.id} account={modelFor} aliases={aliases.data?.filter((m) => m.account_id === modelFor.id) ?? []}
          onChanged={() => Promise.all([aliases.reload(), reload()])} onClose={() => setModelFor(null)}
          onSaved={(m) => { setModelFor(null); setMessage(m) }} /></Here>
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
                    return own.length ? own.map((m) => <div key={m.id} className="break-words" title={`${m.section}: ${m.qualified_id}`}>{m.display_name}{!m.enabled && <span className="muted"> (off)</span>}</div>)
                      : aliases.data && <span style={{ color: 'var(--warn)' }}>None: not in OpenCode</span>
                  })()}
                </td>
                <td className="mono">{a.key_hint}</td><td className="mono">{a.quota_scope}</td><td><span className="chip uppercase">{a.tier}</span></td>
                <td><Status value={a.status} /></td>
                <td className="muted max-w-56 truncate" title={a.last_error ?? ''}>{a.last_error_class ?? '-'}</td>
                <td className="whitespace-nowrap text-right">
                  <Operations label={`Operations for ${a.display_name}`} items={[
                    { label: 'Add or remove models', icon: 'plus', onSelect: () => { setEditing(null); setModelFor(a) } },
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
      {selected && <Here key={selected.id}><Quota key={selected.id} account={selected} /></Here>}
    </Page>
  )
}
