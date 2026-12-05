import { api, ApiError } from './api'

export type Target = 'opencode' | 'claude-code'
export const TARGETS: { value: Target; label: string }[] = [{ value: 'opencode', label: 'OpenCode' }, { value: 'claude-code', label: 'Claude Code' }]
export type Variable = { name: string; required: boolean }
export type StoreItem = {
  name: string; title: string; publisher: string; description: string; version: string; trust: 'official' | 'verified' | 'community'
  runs: 'local' | 'remote' | ''; needs_key: boolean; needs_input: boolean; updated_at: string | null; installed: string | null; risk: 'low' | 'review' | 'high'
}
/** One answer of the live search: `next` asks the registry for more. */
export type StoreResults = { items: StoreItem[]; next: string | null; featured: boolean }
/** Something the server needs. `secret` ones are environment variables the user sets; the rest are typed here. */
export type Field = {
  id: string; label: string; help: string; placeholder: string; required: boolean; secret: boolean; default: string
  choices: string[]; path: boolean; repeated: boolean; env?: string
}
export type Preview = StoreItem & {
  reasons: string[]; repository: string | null; command: string | null; url: string | null; fields: Field[]; problems: string[]
  installable: boolean; opencode: string | null; claude: string | null; published: string
}
export type Values = Record<string, string>
export type Installed = {
  id: number; name: string; key: string; title: string; version: string; targets: Target[]; enabled: boolean; risk: StoreItem['risk']
  runs: 'local' | 'remote'; installed_at: string; variables: Variable[]; values: Values
}
export type InstalledList = { installed: Installed[]; sync_error: string | null }

export const RISK = { low: 'Low risk', review: 'Review first', high: 'High risk' } as const
export const TRUST = { official: 'Official', verified: 'Verified domain', community: 'Community' } as const

/** Installs or updates. A high risk server is only installed after the user confirms its reasons. */
export async function install(body: { name: string; version: string; targets: Target[]; values: Values }): Promise<InstalledList | null> {
  try {
    return await api<InstalledList>('/store/mcp/install', 'POST', body)
  } catch (e) {
    if (!(e instanceof ApiError) || e.status !== 409) throw e
    const reasons = (e.detail as { reasons?: string[] })?.reasons ?? []
    if (!confirm(`High risk server:\n\n${reasons.join('\n')}\n\nInstall it anyway?`)) return null
    return api<InstalledList>('/store/mcp/install', 'POST', { ...body, accept_risk: true })
  }
}
