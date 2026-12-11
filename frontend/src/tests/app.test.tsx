// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App, { hideBoot } from '../App'
import { answer } from './answer'

const account = {
  id: 1, provider: 'gemini', display_name: 'Personal', slug: 'personal', key_hint: '…0001', project_id: 'demo-proj-1',
  quota_scope: 'project:demo-proj-1', tier: 'free', legitimacy_ack: true, legitimacy_ack_at: '2026-12-03T10:00:00',
  legitimacy_ack_reason: 'personal', enabled: true, status: 'limited', last_used_at: null, last_error: null,
  last_error_class: null, recovery_at: '2026-12-04T08:00:00', recovery_estimated: false,
}
const alias = {
  id: 1, alias_id: 'flash', qualified_id: 'free-accounts/flash', account_id: 1, account_name: 'Personal',
  quota_scope: 'project:demo-proj-1', upstream_model: 'gemini-3.5-flash-lite', display_name: 'Gemini Flash',
  context_limit: 1048576, output_limit: 65536, cap_tools: true, cap_vision: false, cap_reasoning: false, enabled: true,
}
const routes: Record<string, unknown> = {
  '/api/auth/me': { username: 'admin' },
  '/api/accounts': [account],
  '/api/accounts/legal-notice': { text: 'Legal notice text', texts: { gemini: 'Legal notice text', openrouter: 'OpenRouter notice text' } },
  '/api/accounts/1/limits': { official_limits_url: 'https://example.test', limits: [
    { model: 'm', dimension: 'rpd', used: 3, limit: null, limit_source: null, percent: null, blocked_until: null, blocked_estimated: false }] },
  '/api/aliases': [alias],
  '/api/usage/errors': [{ id: 1, ts: '2026-12-03T10:00:00', account_id: 1, account_name: 'Personal', model: 'm-flash', alias_id: 'flash',
    error_class: 'rate_limit_minute', http_status: 429, severity: 'warning', dimension: 'tpm', limit: 250000 }],
  '/api/accounts/1/models': { models: [
    { id: 'gemini-3.5-flash-lite', name: 'Gemini 3.5 Flash Lite', context: 1048576, output: 65536, vision: true, reasoning: true, tools: true, known: true, free_tier: true },
    { id: 'gemini-3.5-flash', name: 'Gemini 3.5 Flash', context: 1048576, output: 65536, vision: true, reasoning: true, tools: true, known: true, free_tier: true },
    { id: 'gemini-pro-latest', name: 'Gemini Pro Latest', context: 1048576, output: 65536, vision: true, reasoning: true, tools: true, known: true, free_tier: true }] },
  '/api/stats': { timezone: 'Europe/Madrid', days: ['2026-12-03'], errors_by_class: { daily_limit: 1 },
    limit_history: [{ ts: '2026-12-03T10:00:00', account_id: 1, alias_id: 'flash', model: 'm', error_class: 'daily_limit' }],
    rows: [{ day: '2026-12-03', account_id: 1, alias_id: 'flash', model: 'm', requests: 4, input_tokens: 10, output_tokens: 2, errors: 1, rejected_locally: 0, estimated: 0 }] },
  '/api/notifications/unread-count': { unread: 1 },
  '/api/usage/live': { now: '2026-12-03T10:00:00Z', timezone: 'Europe/Madrid',
    quota_day: { start: '2026-12-03T08:00:00Z', resets_at: '2026-12-04T08:00:00Z' },
    totals: Object.fromEntries(['quota_day', '7d', '30d', 'all'].map((k, i) => [k, { requests: 4 + i, input_tokens: 10, output_tokens: 2, errors: 1 }])),
    accounts: [{ id: 1, display_name: 'Personal', tier: 'free', status: 'available', enabled: true, quota_scope: 'project:demo-proj-1',
      recovery_at: null, recovery_estimated: false, last_used_at: null,
      totals: Object.fromEntries(['quota_day', '7d', '30d', 'all'].map((k, i) => [k, { requests: 4 + i, input_tokens: 10, output_tokens: 2, errors: 1 }])),
      models: [{ model: 'gemini-3.5-flash-lite', aliases: ['flash'], windows: [
        { dimension: 'rpm', window: 'minute', used: 2, limit: null, limit_source: null, percent: null, resets_at: null, blocked_until: null },
        { dimension: 'tpm', window: 'minute', used: 1000, limit: 250000, limit_source: 'provider', percent: 0.4, resets_at: null, blocked_until: null },
        { dimension: 'rpd', window: 'quota_day', used: 4, limit: null, limit_source: null, percent: null, resets_at: '2026-12-04T08:00:00Z', blocked_until: null },
        { dimension: 'tpd', window: 'quota_day', used: 10, limit: null, limit_source: null, percent: null, resets_at: '2026-12-04T08:00:00Z', blocked_until: null }],
        totals: Object.fromEntries(['quota_day', '7d', '30d', 'all'].map((k, i) => [k, { requests: 4 + i, input_tokens: 10, output_tokens: 2, errors: 1 }])) }] }],
    models: [{ model: 'gemini-3.5-flash-lite', accounts: [1], totals: Object.fromEntries(['quota_day', '7d', '30d', 'all'].map((k, i) => [k, { requests: 4 + i, input_tokens: 10, output_tokens: 2, errors: 1 }])) }] },
  '/api/office/claude-limits': null, '/api/office/codex-limits': null,
  '/api/notifications': [{ id: 1, ts: '2026-12-03T10:00:00', kind: 'quota_exhausted', severity: 'error', title: 'Daily limit reached', message: 'm', read: false }],
  '/api/settings': { host: '0.0.0.0', port: 8787, public_base_url: 'http://127.0.0.1:8787', timezone: 'Europe/Madrid',
    opencode_config_path: '/x/opencode.json', opencode_config_filename: 'opencode.json', opencode_format: '',
    effective_format: 'v1', format_source: 'setting', quota_thresholds: [80, 95], muted_kinds: [],
    notification_kinds: ['recovered'], webhook_enabled: false, limit_error_status_long: 403 },
}
let calls: { url: string; method: string; headers: Record<string, string>; body?: unknown }[] = []
let loggedIn = true

beforeEach(() => {
  calls = []
  loggedIn = true
  location.hash = ''
  vi.stubGlobal('fetch', async (url: string, init: any = {}) => {
    calls.push({ url, method: init.method, headers: init.headers, body: init.body })
    const path = url.split('?')[0]
    if (path === '/api/auth/me' && !loggedIn) return Response.json({ detail: { message: 'Not logged in', setup_required: true } }, { status: 401 })
    if (path === '/api/auth/login') { loggedIn = true; return Response.json({ username: 'admin' }) }
    if (path === '/api/accounts/provider-models' && path in routes) return Response.json(routes[path])
    if (path === '/api/accounts/check-models') return Response.json({ results: Object.fromEntries(JSON.parse(init.body as string).models.map((m: string) => [m, m.includes('big') ? 'paid' : 'free'])) })
    if (path === '/api/accounts/provider-models') return Response.json({ owner: 'user_a', pricing_checked: true, models: [
      { id: 'vendor/coder:free', name: 'Coder (free)', context: 262144, output: 32000, vision: false, reasoning: true, tools: true, known: true, free_tier: true, price_in: 0, price_out: 0 },
      { id: 'vendor/coder', name: 'Coder', context: 262144, output: 32000, vision: true, reasoning: false, tools: true, known: true, free_tier: false, price_in: 0.3, price_out: 1.2 }] })
    if (init.method && init.method !== 'GET') return Response.json({ opencode_sync: { ok: true } })
    return path in routes ? Response.json(routes[path]) : Response.json({ detail: 'nf' }, { status: 404 })
  })
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const go = (hash: string) => { location.hash = hash; render(<App />) }

describe('dashboard', () => {
  it('shows login with setup instructions, then the summary', async () => {
    loggedIn = false
    go('summary')
    await screen.findByText(/No dashboard user yet/)
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'some-password-1' } })
    fireEvent.click(screen.getByRole('button', { name: 'Log in' }))
    await screen.findByText('Personal')   // the account's row on the overview
    expect(screen.queryByText(/paid one/)).toBeNull()  // no advice to move to a paid account
  })

  it.each([
    ['summary', 'Personal'], ['accounts', '…0001'], ['models', 'free-accounts/flash'],
    ['usage', 'By account'], ['notifications', 'Daily limit reached'], ['settings', 'Export encrypted backup'], ['guides', 'Google Gemini'],
  ])('renders the %s page', async (page, text) => {
    go(page)
    await waitFor(() => expect(screen.getAllByText(text, { exact: false }).length).toBeGreaterThan(0))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('requires the legal confirmation for free accounts and validates project_id', async () => {
    go('accounts')
    fireEvent.click(await screen.findByRole('button', { name: 'Add account' }))
    expect(await screen.findByText(/Legal notice text/)).toBeTruthy()
    expect((screen.getByRole('checkbox') as HTMLInputElement).required).toBe(true)
    fireEvent.change(screen.getByLabelText(/Google Cloud project_id/), { target: { value: 'Bad Project!' } })
    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('shows no percentage without a known limit', async () => {
    go('accounts')
    fireEvent.click(await screen.findByRole('button', { name: 'Operations for Personal' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Quota' }))
    expect(await screen.findByText('unknown')).toBeTruthy()
    expect(screen.queryByText(/\d %/)).toBeNull()
  })

  it('the overview puts the account used last first and shows the models it used today', async () => {
    const live = routes['/api/usage/live'] as any
    const base = live.accounts[0]
    const used = { ...base.models[0], totals: { ...base.models[0].totals, quota_day: { requests: 2, input_tokens: 1500, output_tokens: 0, errors: 0 } } }
    routes['/api/usage/live'] = { ...live, accounts: [
      { ...base, id: 1, display_name: 'Older', last_used_at: '2026-12-01T10:00:00+00:00' },
      { ...base, id: 2, display_name: 'Never', last_used_at: null },
      { ...base, id: 3, display_name: 'Latest', last_used_at: '2026-12-07T10:00:00+00:00', models: [used] },
    ] }
    go('summary')
    await screen.findByText('Latest')
    const names = screen.getAllByText(/^(Older|Never|Latest)$/).map((e) => e.textContent)
    expect(names).toEqual(['Latest', 'Older', 'Never'])
    expect(screen.queryByText('Used today')).toBeNull()   // the models are on the account's usage page, not in its row
    expect(screen.getByLabelText('Latest: usage and limits').getAttribute('href')).toBe('#usage/3')
    routes['/api/usage/live'] = live
  })

  it('the overview and the settings tabs lead to the guide for free keys', async () => {
    const live = routes['/api/usage/live'] as any
    routes['/api/usage/live'] = { ...live, accounts: [], models: [] }
    go('summary')
    expect((await screen.findByRole('link', { name: 'How to get a free key' })).getAttribute('href')).toBe('#guides')
    cleanup()
    routes['/api/usage/live'] = live
    go('settings')
    expect((await screen.findByRole('link', { name: 'Guides' })).getAttribute('href')).toBe('#guides')   // in the menu
  })

  it('lists one row per account and a summary per model on the usage page', async () => {
    go('usage')
    expect(await screen.findByRole('link', { name: 'View usage of Personal' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'By model' })).toBeTruthy()
    expect(screen.getAllByText('What is this page and what can I do here?').length).toBe(1)
    expect(screen.getAllByText('gemini-3.5-flash-lite').length).toBeGreaterThan(0)
  })

  it('shows who spent what and filters by app', async () => {
    const live = routes['/api/usage/live'] as any
    const one = (requests: number, input_tokens: number) => ({ requests, input_tokens, output_tokens: 0, errors: 0 })
    const clients = { quota_day: { opencode: one(3, 300), 'claude-code': one(1, 100) }, '7d': {}, '30d': {}, all: {} }
    routes['/api/usage/live'] = { ...live, clients, accounts: [{ ...live.accounts[0], clients }] }
    // The general page has one section per app, and the filter keeps only the one it names.
    go('usage')
    expect(await screen.findByRole('region', { name: 'OpenCode' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Claude Code' }))
    expect(screen.queryByRole('region', { name: 'OpenCode' })).toBeNull()
    expect(screen.getByRole('region', { name: 'Claude' })).toBeTruthy()
    cleanup()
    // The split by app of one account stays on its detail.
    go(`usage/${live.accounts[0].id}`)
    expect(await screen.findByRole('cell', { name: '75%' })).toBeTruthy()
    expect(screen.getByRole('cell', { name: '25%' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Claude Code' }))
    expect(screen.queryByRole('cell', { name: '75%' })).toBeNull()
    expect(screen.getByRole('cell', { name: '25%' })).toBeTruthy()   // still its share of everything
    expect(screen.getAllByRole('img', { name: 'Claude Code: 100 tokens' }).length).toBeGreaterThan(0)
    routes['/api/usage/live'] = live
  })

  it('Edit brings the form into view, whatever the list was scrolled to', async () => {
    const seen: string[] = []
    const before = Element.prototype.scrollIntoView
    Element.prototype.scrollIntoView = function (this: Element) { seen.push(this.textContent?.slice(0, 20) ?? '') }
    go('accounts')
    fireEvent.click(await screen.findByRole('button', { name: 'Operations for Personal' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit' }))
    expect(await screen.findByText('Edit Personal')).toBeTruthy()
    expect(seen.some((t) => t.startsWith('Edit Personal'))).toBe(true)
    Element.prototype.scrollIntoView = before
  })

  it('adds accounts and models only from the accounts page', async () => {
    go('models')
    await screen.findByText('free-accounts/flash')
    expect(screen.queryByRole('button', { name: 'Add model' })).toBeNull()
    go('accounts')
    fireEvent.click(await screen.findByRole('button', { name: 'Operations for Personal' }))
    expect(screen.getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['Add or remove models', 'Test connection', 'Quota', 'Edit', 'Disable', 'Delete'])
    fireEvent.click(screen.getByRole('menuitem', { name: 'Add or remove models' }))
    expect(screen.queryByRole('menu')).toBeNull()
    expect(await screen.findByText('Models of Personal')).toBeTruthy()
    // The model the account already has starts ticked; unticking it marks it for removal.
    const existing = await screen.findByRole('checkbox', { name: /Gemini 3.5 Flash Lite/ }) as HTMLInputElement
    expect(existing.checked && !existing.disabled).toBe(true)
    expect(screen.getByText('Kept in OpenCode (1)')).toBeTruthy()
    fireEvent.click(screen.getByRole('checkbox', { name: /Gemini Pro Latest/ }))
    fireEvent.click(screen.getByRole('checkbox', { name: /Gemini 3.5 Flash gemini-3.5-flash / }))
    fireEvent.click(existing)
    expect(screen.getByText('+ Personal - Gemini Pro Latest')).toBeTruthy()
    expect(screen.getByText('To remove (1)')).toBeTruthy()
    expect(screen.getByText('− Gemini Flash')).toBeTruthy()
    expect(screen.queryByRole('textbox', { name: /Name shown/ })).toBeNull()  // the account name is the only name typed
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    // Adding and removing at once: one Save that says both, not a Delete.
    await waitFor(() => expect([...document.querySelectorAll('.modal-confirm .modal-foot button')].map((b) => b.textContent)).toEqual(['Cancel', 'Save']))
    await answer(true, /Save changes\?.*To remove: Gemini Flash\..*cannot be undone\. To add: Personal - /)
    await waitFor(() => expect(calls.filter((c) => c.method === 'POST' && c.url.endsWith('/api/aliases'))).toHaveLength(2))
    expect(calls.some((c) => c.method === 'DELETE' && c.url.endsWith('/api/aliases/1'))).toBe(true)
    const names = calls.filter((c) => c.method === 'POST' && c.url.endsWith('/api/aliases')).map((c) => JSON.parse(c.body as string).display_name)
    expect(names.sort()).toEqual(['Personal - Gemini 3.5 Flash', 'Personal - Gemini Pro Latest'])
    expect(await screen.findByText(/^Done: added Personal - .*removed Gemini Flash/)).toBeTruthy()
    // Saved: the form closes and the list of accounts is what is left on the page.
    expect(screen.queryByText('Models of Personal')).toBeNull()
    expect(screen.getAllByRole('button', { name: 'Operations for Personal' }).length).toBeGreaterThan(0)
    fireEvent.click(screen.getAllByRole('button', { name: 'Operations for Personal' })[0])
    fireEvent.click(screen.getByRole('menuitem', { name: 'Add or remove models' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Sync OpenCode' }))
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/api/opencode/sync'))).toBe(true))
  })

  it('adds OpenRouter accounts with free and paid models listed apart', async () => {
    go('accounts')
    fireEvent.click(await screen.findByRole('button', { name: 'Add account' }))
    fireEvent.click(await screen.findByRole('combobox', { name: 'Provider' }))
    fireEvent.click(screen.getByRole('option', { name: 'OpenRouter (API key)' }))
    expect(await screen.findByText(/OpenRouter notice text/)).toBeTruthy()  // free tier: its own notice
    fireEvent.change(screen.getByLabelText(/^Display name/), { target: { value: 'Team Router' } })
    fireEvent.change(screen.getByLabelText(/^API key/), { target: { value: 'sk-or-test' } })
    fireEvent.click(screen.getByRole('button', { name: 'Load models' }))
    expect(await screen.findByRole('checkbox', { name: /Coder \(free\)/ })).toBeTruthy()
    expect(screen.queryByRole('checkbox', { name: /^Coder vendor\/coder / })).toBeNull()  // free tier: no paid models
    expect((screen.getByLabelText(/^OpenRouter user \(detected\)/) as HTMLInputElement).value).toBe('user_a')
    fireEvent.click(screen.getByRole('combobox', { name: 'Tier' }))
    fireEvent.click(screen.getByRole('option', { name: 'Paid (credits)' }))
    expect(screen.getByText('Free (1)')).toBeTruthy()
    expect(screen.getByText('Paid (1)')).toBeTruthy()
    expect(screen.getByText('$0.3 / $1.2 per 1M')).toBeTruthy()
    fireEvent.click(screen.getByRole('checkbox', { name: /^Coder vendor\/coder / }))
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/api/accounts'))).toBe(true))
    const body = JSON.parse(calls.find((c) => c.method === 'POST' && c.url.endsWith('/api/accounts'))!.body as string)
    expect(body).toMatchObject({ provider: 'openrouter', tier: 'paid', project_id: 'user_a',
      models: [{ model: 'vendor/coder', display_name: 'Team Router - Coder', context_limit: 262144, cap_vision: true, cap_tools: true }] })
  })

  it('a provider that does not say which models are free (Ollama) is said to be so when adding models', async () => {
    go('accounts')
    fireEvent.click(await screen.findByRole('button', { name: 'Add account' }))
    fireEvent.click(await screen.findByRole('combobox', { name: 'Provider' }))
    fireEvent.click(screen.getByRole('option', { name: 'Ollama Cloud (API key)' }))
    fireEvent.change(screen.getByLabelText(/^Display name/), { target: { value: 'Ollama' } })
    fireEvent.change(screen.getByLabelText(/^API key/), { target: { value: 'ollama-test' } })
    routes['/api/accounts/provider-models'] = { models: [{ id: 'glm-5.4', name: 'glm-5.4', context: 1000, output: 100, vision: false, reasoning: false, tools: true, known: true },
      { id: 'big-model', name: 'big-model', context: 1000, output: 100, vision: false, reasoning: false, tools: true, known: true }] }
    try {
      fireEvent.click(screen.getByRole('button', { name: 'Load models' }))
      expect(await screen.findByText(/Ollama Cloud does not say which models its free plan covers/)).toBeTruthy()
      // One tiny request each sorts them out.
      fireEvent.click(screen.getByRole('button', { name: 'Check which are free (2)' }))
      await waitFor(() => expect(screen.getByRole('button', { name: 'Free · 1' })).toBeTruthy())
      expect(screen.getByRole('button', { name: 'Paid · 1' })).toBeTruthy()
      const sent = JSON.parse(calls.find((c) => c.url.endsWith('/api/accounts/check-models'))!.body as string)
      expect({ ...sent, models: [...sent.models].sort() }).toEqual({ provider: 'ollama', api_key: 'ollama-test', models: ['big-model', 'glm-5.4'] })
    } finally { delete routes['/api/accounts/provider-models'] }
  })

  it('a provider that marks its free models (Kilo) lists only those on the free tier, and says where that comes from', async () => {
    go('accounts')
    fireEvent.click(await screen.findByRole('button', { name: 'Add account' }))
    fireEvent.click(await screen.findByRole('combobox', { name: 'Provider' }))
    fireEvent.click(screen.getByRole('option', { name: 'Kilo Gateway (API key)' }))
    fireEvent.change(screen.getByLabelText(/^Display name/), { target: { value: 'Kilo' } })
    fireEvent.change(screen.getByLabelText(/^API key/), { target: { value: 'kilo-test' } })
    fireEvent.click(screen.getByRole('button', { name: 'Load models' }))
    expect(await screen.findByRole('checkbox', { name: /Coder \(free\)/ })).toBeTruthy()
    expect(screen.queryByRole('checkbox', { name: /^Coder vendor\/coder / })).toBeNull()
    expect(screen.getByText(/Free or paid according to Kilo’s own list of free models/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Free · 1' }).getAttribute('aria-pressed')).toBe('true')   // free tier: starts on Free
    fireEvent.click(screen.getByRole('button', { name: 'Paid · 1' }))
    expect(await screen.findByRole('checkbox', { name: /^Coder vendor\/coder / })).toBeTruthy()
  })

  it('shows Claude-Code-style meters only against known limits and switches period', async () => {
    go('usage/1')
    expect(await screen.findByText('Latest messages')).toBeTruthy()
    expect(await screen.findByText('Input tokens per minute')).toBeTruthy()
    const meters = screen.getAllByRole('meter')
    expect(meters.filter((m) => m.getAttribute('aria-valuenow') !== null)).toHaveLength(1)  // only TPM has a limit
    expect(screen.getAllByText('limit unknown').length).toBe(3)
    fireEvent.click(screen.getByRole('button', { name: 'All time' }))
    expect(screen.getByRole('button', { name: 'All time' }).getAttribute('aria-pressed')).toBe('true')
    await waitFor(() => expect(calls.some((c) => c.url.includes('/stats?days=90'))).toBe(true))
  })

  it('sends the CSRF header on writes', async () => {
    go('models')
    fireEvent.click(await screen.findByRole('button', { name: 'Disable' }))
    await waitFor(() => expect(calls.some((c) => c.method === 'PATCH' && c.headers['x-och-csrf'] === '1')).toBe(true))
  })

  it('lists errors by model and filters them by level', async () => {
    go('errors/1')
    expect((await screen.findAllByText('Per-minute limit reached: input tokens per minute (250,000)')).length).toBe(2)
    fireEvent.click(screen.getByRole('button', { name: 'Errors' }))
    expect(screen.getByText('No errors with these filters.')).toBeTruthy()
  })
})

describe('loading screen', () => {
  it('fades out once and is removed', () => {
    vi.useFakeTimers()
    try {
      document.body.insertAdjacentHTML('beforeend', '<div id="boot"></div>')
      hideBoot()
      expect(document.getElementById('boot')!.classList.contains('boot-out')).toBe(true)
      hideBoot()   // a second call changes nothing
      vi.advanceTimersByTime(700)
      expect(document.getElementById('boot')).toBeNull()
      expect(() => hideBoot()).not.toThrow()   // no loading screen (tests, or already gone)
    } finally { vi.useRealTimers() }
  })
})
