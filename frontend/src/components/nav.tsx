/** How the dashboard's pages are grouped: one entry in the menu per group, with tabs for the pages inside it, and a
 *  breadcrumb that always shows where you are. Every page keeps its own address (#models, #installed...), so links and
 *  bookmarks made before the grouping still open the same page. */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { IconName } from './icons'

export type PageKey = 'summary' | 'office' | 'agents' | 'accounts' | 'models' | 'usage' | 'claude' | 'codex' | 'store' | 'installed'
  | 'remote' | 'settings' | 'guides' | 'notifications' | 'errors'

export type Group = { id: string; label: string; icon: IconName; pages: { key: PageKey; tab: string }[] }

export const GROUPS: Group[] = [
  { id: 'summary', label: 'Overview', icon: 'overview', pages: [{ key: 'summary', tab: 'Overview' }] },
  { id: 'office', label: 'Office', icon: 'office', pages: [{ key: 'office', tab: 'Office' }] },
  { id: 'agents', label: 'Agents', icon: 'chat', pages: [{ key: 'agents', tab: 'Agents' }] },
  { id: 'accounts', label: 'Accounts', icon: 'accounts', pages: [{ key: 'accounts', tab: 'Accounts' }, { key: 'models', tab: 'Models' }] },
  { id: 'usage', label: 'Usage', icon: 'usage', pages: [{ key: 'usage', tab: 'Usage' }] },
  { id: 'apps', label: 'Claude & Codex', icon: 'bolt', pages: [{ key: 'claude', tab: 'Claude Code' }, { key: 'codex', tab: 'Codex' }] },
  { id: 'store', label: 'Store', icon: 'store', pages: [{ key: 'store', tab: 'Store' }, { key: 'installed', tab: 'Installed' }] },
  { id: 'logs', label: 'Logs', icon: 'logs', pages: [{ key: 'notifications', tab: 'Events' }, { key: 'errors', tab: 'Failed requests' }] },
  { id: 'guides', label: 'Guides', icon: 'info', pages: [{ key: 'guides', tab: 'Guides' }] },
  { id: 'settings', label: 'Settings', icon: 'settings', pages: [{ key: 'settings', tab: 'General' }, { key: 'remote', tab: 'Remote' }] },
]

export const PAGE_KEYS = GROUPS.flatMap((g) => g.pages.map((p) => p.key))
export const groupOf = (page: PageKey) => GROUPS.find((g) => g.pages.some((p) => p.key === page))!
/** The pages of a group that can be shown: Remote is not offered from outside, where it makes no sense. */
export const visiblePages = (group: Group, remote: boolean) => group.pages.filter((p) => !(remote && p.key === 'remote'))

export type Crumb = { label: string; href?: string }

/** The path to a page: Overview, its group, its tab and, for a page about one thing (an account), that thing. */
export function crumbsFor(page: PageKey, last?: string | null, remote = false): Crumb[] {
  const group = groupOf(page)
  const pages = visiblePages(group, remote)
  const first = pages[0]
  const tab = group.pages.find((p) => p.key === page)!
  const trail: Crumb[] = []
  if (group.id !== 'summary') trail.push({ label: 'Overview', href: '#summary' })
  // The group is the first of its pages; a group of one is just the page.
  trail.push({ label: group.label, href: `#${first.key}` })
  if (pages.length > 1 && tab.tab !== group.label) trail.push({ label: tab.tab, href: `#${page}` })
  if (last) trail.push({ label: last })
  // The last crumb is where you are: no link. The ones before it lead back.
  return trail.map((c, i) => (i === trail.length - 1 ? { label: c.label } : c))
}

type CrumbState = { last: string | null; set: (label: string | null) => void }
const CrumbContext = createContext<CrumbState>({ last: null, set: () => undefined })

export function CrumbProvider({ page, children }: { page: PageKey; children: ReactNode }) {
  const [state, setState] = useState<{ page: PageKey; label: string | null }>({ page, label: null })
  // Stable for a page, so a page that names its crumb does not set it again after every render.
  const set = useCallback((label: string | null) => setState((s) => (s.page === page && s.label === label ? s : { page, label })), [page])
  const value = useMemo<CrumbState>(() => ({ last: state.page === page ? state.label : null, set }), [state, page, set])
  return <CrumbContext.Provider value={value}>{children}</CrumbContext.Provider>
}

/** A page about one thing (an account, an item) names it, and the breadcrumb shows it as the last step. */
export function useCrumb(label: string | null | undefined) {
  const { set } = useContext(CrumbContext)
  useEffect(() => {
    set(label ?? null)
    return () => set(null)
  }, [label, set])
}

export function Breadcrumb({ page, remote = false }: { page: PageKey; remote?: boolean }) {
  const { last } = useContext(CrumbContext)
  const crumbs = crumbsFor(page, last, remote)
  return (
    <nav aria-label="Breadcrumb" className="min-w-0">
      <ol className="muted flex min-w-0 items-center gap-1.5 text-[13px]">
        {crumbs.map((c, i) => {
          const isLast = i === crumbs.length - 1
          // On a phone only the step you are on and the one before it fit.
          const hidden = i < crumbs.length - 2 ? 'hidden sm:flex' : 'flex'
          return (
            <li key={`${i}-${c.label}`} className={`${hidden} min-w-0 items-center gap-1.5`}>
              {i > 0 && <span aria-hidden="true">›</span>}
              {isLast
                ? <span aria-current="page" className="truncate font-medium text-[var(--ink)]">{c.label}</span>
                : <a href={c.href} className="truncate hover:text-[var(--ink)] hover:underline">{c.label}</a>}
            </li>
          )
        })}
      </ol>
    </nav>
  )
}

/** The tabs of a group, above its pages. Nothing for a group of one page. */
export function PageTabs({ page, remote = false }: { page: PageKey; remote?: boolean }) {
  const group = groupOf(page)
  const pages = visiblePages(group, remote)
  if (pages.length < 2) return null
  return (
    <nav aria-label={`${group.label} sections`} className="tabs mb-4 flex flex-wrap gap-1">
      {pages.map((p) => {
        const on = p.key === page
        return <a key={p.key} href={`#${p.key}`} aria-current={on ? 'page' : undefined} className={`log-tab ${on ? 'log-tab-on' : ''}`}>{p.tab}</a>
      })}
    </nav>
  )
}
