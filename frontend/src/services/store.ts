import { api, ApiError } from './api'

export type Target = 'opencode' | 'claude-code'
export const TARGETS: { value: Target; label: string }[] = [{ value: 'opencode', label: 'OpenCode' }, { value: 'claude-code', label: 'Claude Code' }]
export type Variable = { name: string; required: boolean }
export type StoreItem = {
  name: string; title: string; publisher: string; description: string; version: string; trust: 'official' | 'verified' | 'community'
  runs: 'local' | 'remote' | ''; needs_key: boolean; updated_at: string; installed: string | null; risk: 'low' | 'review' | 'high'
}
export type StoreDetail = StoreItem & { reasons: string[]; repository: string | null; command: string | null; url: string | null; variables: Variable[] }
/** One answer of the live search: `next` asks the registry for more. */
export type StoreResults = { items: StoreItem[]; next: string | null; featured: boolean }
export type Installed = {
  id: number; name: string; key: string; title: string; version: string; targets: Target[]; enabled: boolean; risk: StoreItem['risk']
  runs: 'local' | 'remote'; installed_at: string; variables: Variable[]
}
export type InstalledList = { installed: Installed[]; sync_error: string | null }

export const RISK = { low: 'Low risk', review: 'Review first', high: 'High risk' } as const
export const TRUST = { official: 'Official', verified: 'Verified domain', community: 'Community' } as const

/** Installs or updates. A high risk server is only installed after the user confirms its reasons. */
export async function install(name: string, version: string, targets: Target[]): Promise<InstalledList | null> {
  try {
    return await api<InstalledList>('/store/mcp/install', 'POST', { name, version, targets })
  } catch (e) {
    if (!(e instanceof ApiError) || e.status !== 409) throw e
    const reasons = (e.detail as { reasons?: string[] })?.reasons ?? []
    if (!confirm(`High risk server:\n\n${reasons.join('\n')}\n\nInstall it anyway?`)) return null
    return api<InstalledList>('/store/mcp/install', 'POST', { name, version, targets, accept_risk: true })
  }
}
