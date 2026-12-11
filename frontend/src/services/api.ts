// All requests go to the same origin (/api is proxied to the backend). The session lives in an
// HttpOnly cookie; the x-och-csrf header is required for every write.

export class ApiError extends Error {
  constructor(public status: number, message: string, public detail?: unknown) {
    super(message)
  }
}

let onUnauthorized: () => void = () => {}
export const setUnauthorizedHandler = (fn: () => void) => {
  onUnauthorized = fn
}

function describe(detail: any): string {
  if (typeof detail === 'string') return detail
  if (Array.isArray(detail)) return detail.map((d) => `${d.loc?.slice(1).join('.')}: ${d.msg}`).join('; ')
  return detail?.message ?? 'Request failed'
}

/** How a request went, as far as the way to the computer goes: answered, the website says the computer is not connected
 *  (`offline`), or nothing came back at all (`network`: this device has no connection, or the website is unreachable). */
export type Link = 'ok' | 'offline' | 'network'

// Through remote access, the website marks its own answers: the computer is unreachable, or the session is over.
let onConnection: (link: Link) => void = () => {}
export const setConnectionHandler = (fn: (link: Link) => void) => {
  onConnection = fn
}

/** The website's mark on an answer. It is x-ocm-relay; x-och-relay too, in case the website is renamed one day. */
export const relayMark = (headers?: Headers) => headers?.get('x-ocm-relay') ?? headers?.get('x-och-relay') ?? null

/** Where the API is: /api on this computer, /dashboard/api through the website. */
export const apiUrl = (path: string) => `${(globalThis.location?.pathname ?? '/').replace(/[^/]*$/, '') || '/'}api${path}`

export async function request(path: string, method = 'GET', body?: unknown): Promise<Response> {
  const res = await fetch(apiUrl(path), {
    method,
    credentials: 'include',
    headers: { 'x-och-csrf': '1', ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  }).catch((e: unknown) => {
    onConnection('network')
    throw e
  })
  const relay = relayMark(res.headers)
  if (relay === 'ended') {
    location.assign('/?remote=ended')   // the website's home page says why
    throw new ApiError(res.status, 'The remote session has ended')
  }
  onConnection(relay === 'offline' ? 'offline' : 'ok')
  if (!res.ok) {
    const data = await res.json().catch(() => null)
    if (res.status === 401 && !path.startsWith('/auth/')) onUnauthorized()
    throw new ApiError(res.status, describe(data?.detail ?? res.statusText), data?.detail)
  }
  return res
}

export async function api<T = any>(path: string, method = 'GET', body?: unknown): Promise<T> {
  return (await request(path, method, body)).json() as Promise<T>
}

export type Account = {
  id: number; provider: string; display_name: string; slug: string; key_hint: string; project_id: string | null
  quota_scope: string; tier: 'free' | 'paid'; legitimacy_ack: boolean; legitimacy_ack_at: string | null
  legitimacy_ack_reason: string | null; enabled: boolean; status: string; last_used_at: string | null
  last_error: string | null; last_error_class: string | null; recovery_at: string | null; recovery_estimated: boolean
}
export type Alias = {
  id: number; alias_id: string; qualified_id: string; section: string; account_id: number; account_name: string; quota_scope: string
  upstream_model: string; display_name: string; context_limit: number; output_limit: number
  cap_tools: boolean; cap_vision: boolean; cap_reasoning: boolean; enabled: boolean
  opencode?: 'ready' | 'disabled' | 'key_rejected'; claude_code?: 'ready' | 'disabled' | 'key_rejected' | 'off' | 'unsupported'
}
/** A model a key can use, as listed by the provider and completed from the models.dev catalogue. */
export type ProviderModel = {
  id: string; name: string; context: number | null; output: number | null
  vision: boolean; reasoning: boolean; tools: boolean; known: boolean
  /** Gemini and OpenRouter. null = the provider does not say. */
  free_tier?: boolean | null
  /** OpenRouter: USD per 1M input/output tokens, as the provider lists them. */
  price_in?: number | null
  price_out?: number | null
  /** Refused by the provider for this account in the last 30 days (only for existing accounts). */
  refused?: boolean
  /** Refused with 402 ("add credits or subscribe"): not in this account's plan. */
  needs_plan?: boolean
  /** Where free_tier comes from: listed, plan, used, checked or refused (server: free_detect.py). */
  free_why?: string | null
}
export const PROVIDERS = [
  { id: 'gemini', label: 'Gemini (Google AI Studio)', section: 'OCH - Gemini', keyUrl: 'https://aistudio.google.com/apikey' },
  { id: 'anthropic', label: 'Claude (Anthropic API key)', section: 'Claude', keyUrl: 'https://console.anthropic.com/settings/keys' },
  { id: 'openai', label: 'OpenAI / Codex (API key)', section: 'OCH - OpenAI (Codex)', keyUrl: 'https://platform.openai.com/api-keys' },
  { id: 'openrouter', label: 'OpenRouter (API key)', section: 'OCH - OpenRouter / OCH - OpenRouter Free', keyUrl: 'https://openrouter.ai/settings/keys' },
  { id: 'groq', label: 'Groq (API key)', section: 'Groq', keyUrl: 'https://console.groq.com/keys' },
  { id: 'cerebras', label: 'Cerebras (API key)', section: 'Cerebras', keyUrl: 'https://cloud.cerebras.ai/platform' },
  { id: 'mistral', label: 'Mistral (API key)', section: 'Mistral', keyUrl: 'https://console.mistral.ai/api-keys' },
  { id: 'nvidia', label: 'NVIDIA NIM (API key)', section: 'NVIDIA NIM', keyUrl: 'https://build.nvidia.com/settings/api-keys' },
  { id: 'cohere', label: 'Cohere (trial key)', section: 'Cohere', keyUrl: 'https://dashboard.cohere.com/api-keys' },
  { id: 'zai', label: 'Z.ai (API key)', section: 'Z.ai', keyUrl: 'https://z.ai/manage-apikey/apikey-list' },
  { id: 'huggingface', label: 'Hugging Face (token)', section: 'Hugging Face', keyUrl: 'https://huggingface.co/settings/tokens' },
  { id: 'ollama', label: 'Ollama Cloud (API key)', section: 'Ollama Cloud', keyUrl: 'https://ollama.com/settings/keys' },
  { id: 'llm7', label: 'LLM7 (token)', section: 'LLM7', keyUrl: 'https://token.llm7.io' },
  { id: 'kilo', label: 'Kilo Gateway (API key)', section: 'Kilo Gateway', keyUrl: 'https://app.kilo.ai' },
  { id: 'pollinations', label: 'Pollinations (API key)', section: 'Pollinations', keyUrl: 'https://enter.pollinations.ai' },
  { id: 'vercel', label: 'Vercel AI Gateway (API key)', section: 'Vercel AI Gateway', keyUrl: 'https://vercel.com/~/ai-gateway/api-keys' },
  { id: 'cloudflare', label: 'Cloudflare Workers AI (API token)', section: 'Cloudflare Workers AI', keyUrl: 'https://dash.cloudflare.com/profile/api-tokens' },
] as const
/** Providers with an OpenAI-compatible API and a free tier (providers/compat.py on the server). */
export const COMPAT_PROVIDERS: string[] = ['groq', 'cerebras', 'mistral', 'nvidia', 'cohere', 'zai', 'huggingface', 'ollama', 'llm7', 'kilo', 'pollinations', 'cloudflare', 'vercel']
export type ProviderId = (typeof PROVIDERS)[number]['id']
export const providerLabel = (id: string) => PROVIDERS.find((p) => p.id === id)?.label ?? id

export type Limit = {
  model: string; dimension: string; used: number; limit: number | null; limit_source: string | null
  percent: number | null; blocked_until: string | null; blocked_estimated: boolean; resets_at: string | null
  limits_url: string | null; configured_limit: number | null
}
export type Notice = { id: number; ts: string; kind: string; severity: string; account_id: number | null; title: string; message: string; read: boolean }
export type ErrorEvent = {
  id: number; ts: string; account_id: number; account_name: string; model: string; alias_id: string
  error_class: string; http_status: number; severity: 'warning' | 'error'; dimension: string | null; limit: number | null
}
export type StatRow = {
  day: string; account_id: number; alias_id: string; model: string; requests: number; input_tokens: number
  output_tokens: number; errors: number; rejected_locally: number; estimated: number; client?: string
}
/** Tokens of models outside this app (own Claude subscription, OpenCode's own providers), by local day, app and model. */
export type ExternalRow = { day: string; client: string; provider: string; model: string; turns: number; input_tokens: number; output_tokens: number; cached_tokens: number }
export type Stats = {
  timezone: string; days: string[]; rows: StatRow[]; errors_by_class: Record<string, number>
  limit_history: { ts: string; account_id: number; alias_id: string; model: string; error_class: string }[]
  external?: ExternalRow[]
}
export type Totals = { requests: number; input_tokens: number; output_tokens: number; errors: number }
export type Period = 'quota_day' | '7d' | '30d' | 'all'
/** Totals by the app that sent the requests (opencode, claude-code, other, unrecorded). */
export type ClientSplit = Record<Period, Record<string, Totals>>
export type LiveWindow = {
  dimension: 'rpm' | 'tpm' | 'rpd' | 'tpd'; window: 'minute' | 'quota_day'; used: number; limit: number | null
  limit_source: string | null; percent: number | null; resets_at: string | null; blocked_until: string | null
}
export type LiveAccount = {
  id: number; display_name: string; provider: string; tier: 'free' | 'paid'; status: string; enabled: boolean; quota_scope: string
  recovery_at: string | null; recovery_estimated: boolean; last_used_at: string | null
  models: { model: string; aliases: string[]; windows: LiveWindow[]; provider_left?: ProviderLeft[]; totals: Record<Period, Totals>; clients?: ClientSplit }[]; totals: Record<Period, Totals>; clients?: ClientSplit
  last_limit?: { ts: string; model: string; error_class: string; dimension: LiveWindow['dimension'] | null; limit: number | null } | null
}
export type LiveModel = { model: string; accounts: number[]; totals: Record<Period, Totals>; clients?: ClientSplit }
export type Live = {
  now: string; timezone: string; quota_day: { start: string; resets_at: string }
  accounts: LiveAccount[]; models: LiveModel[]; totals: Record<Period, Totals>; clients?: ClientSplit
}

/** What the provider said is left of a limit on its last answer (x-ratelimit-remaining headers). */
export type ProviderLeft = { dimension: 'rpm' | 'tpm' | 'rpd' | 'tpd'; limit: number | null; remaining: number; resets_at: number | null }

/** Downloads a file the API sends (also through Remote): the browser saves it under its own name. */
export async function saveFile(path: string, fallback = 'file'): Promise<void> {
  const res = await request(path)
  const named = /filename\*=UTF-8''([^;]+)/.exec(res.headers.get('content-disposition') ?? '')?.[1]
  saveBlob(await res.blob(), named ? decodeURIComponent(named) : fallback)
}

/** Hands the browser a blob or data: URL to save. */
export function saveBlob(data: Blob | string, name: string): void {
  const url = typeof data === 'string' ? data : URL.createObjectURL(data)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  if (typeof data !== 'string') setTimeout(() => URL.revokeObjectURL(url), 30000)
}
