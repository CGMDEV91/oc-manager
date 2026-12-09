import { api, ApiError } from './api'
import { ask } from '../components/confirm'

export type Target = 'opencode' | 'claude-code'
export const TARGETS: { value: Target; label: string }[] = [{ value: 'opencode', label: 'OpenCode' }, { value: 'claude-code', label: 'Claude Code' }]
export type Kind = 'agent' | 'skill' | 'mcp'
export const KINDS: { value: Kind; label: string }[] = [{ value: 'agent', label: 'Agents' }, { value: 'skill', label: 'Skills' }, { value: 'mcp', label: 'MCP servers' }]
export const CATEGORIES = {
  development: 'Development', testing: 'Testing and quality', devops: 'DevOps and cloud', data: 'Data and AI', security: 'Security',
  docs: 'Docs and research', design: 'Design', business: 'Business', productivity: 'Productivity', other: 'Other',
} as const
export type Category = keyof typeof CATEGORIES
export type Variable = { name: string; required: boolean }
export type Risk = 'low' | 'review' | 'high'
export type Trust = 'official' | 'verified' | 'community'
export type StoreItem = {
  name: string; title: string; publisher: string; description: string; version: string; trust: Trust; category: Category
  runs: 'local' | 'remote' | ''; needs_key: boolean; needs_input: boolean; updated_at: string | null; installed: string | null; risk: Risk
}
/** A skill or an agent, as listed. Its safety is checked when it is opened, with every file. */
export type LibraryItem = {
  id: string; kind: 'skill' | 'agent'; title: string; publisher: string; description: string; version: string; trust: Trust
  category: Category; files: number; installed: string | null
}
/** One answer of the live search: `next` asks for more. */
export type StoreResults<T = StoreItem> = { items: T[]; next: string | null; featured?: boolean; total?: number }
/** Something the server needs. `secret` ones are environment variables the user sets; the rest are typed here. */
export type Field = {
  id: string; label: string; help: string; placeholder: string; required: boolean; secret: boolean; default: string
  choices: string[]; path: boolean; repeated: boolean; env?: string
}
export type Preview = StoreItem & {
  reasons: string[]; repository: string | null; command: string | null; url: string | null; fields: Field[]; problems: string[]
  installable: boolean; opencode: string | null; claude: string | null; published: string
}
export type TextFile = { path: string; content: string | null; size: number }
export type Review = { risk: Risk; reasons: string[]; env: string[]; placeholders: string[]; notes: string[]; files: TextFile[] }
export type LibraryPreview = Review & Omit<LibraryItem, 'files' | 'category'> & {
  repository: string; license: string; installable: boolean; blocked: string | null
}
export type Values = Record<string, string>
export type Installed = {
  id: number; kind: Kind; name: string; key: string; title: string; version: string; targets: Target[]; enabled: boolean; risk: Risk
  runs: 'local' | 'remote' | ''; installed_at: string; variables: Variable[]; values: Values
  /** Loaded on its own (as before bundles), and the own bundles it is in. */
  general?: boolean; listed?: boolean; bundles?: string[]
}
export type InstalledList = { installed: Installed[]; sync_error: string | null }

/** Agent descriptions often carry long usage examples for the model; people get the part before them. The files keep all. */
export const summary = (description: string) => description.split(/\s*(?:Examples?:|<example>)/)[0] || description

export const RISK = { low: 'Low risk', review: 'Review first', high: 'High risk' } as const
export const TRUST = { official: 'Official', verified: 'Verified domain', community: 'Community' } as const

/** Sends an install or a save. A high risk one only goes through after the user confirms its reasons. */
export async function confirmed(path: string, method: string, body: object): Promise<InstalledList | null> {
  try {
    return await api<InstalledList>(path, method, body)
  } catch (e) {
    const reasons = e instanceof ApiError && e.status === 409 ? (e.detail as { reasons?: string[] })?.reasons : undefined
    if (!reasons) throw e
    if (!(await ask({ title: 'High risk: install it anyway?', message: reasons.join('\n'), confirm: 'Install anyway', danger: true }))) return null
    return api<InstalledList>(path, method, { ...body, accept_risk: true })
  }
}

export const install = (body: { name: string; version: string; targets: Target[]; values: Values }) => confirmed('/store/mcp/install', 'POST', body)
