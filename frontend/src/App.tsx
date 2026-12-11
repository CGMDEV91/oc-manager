import { useCallback, useEffect, useState } from 'react'
import { Icon, Logo, type IconName } from './components/icons'
import { PageGuard } from './components/PageGuard'
import { useLoad } from './hooks/useLoad'
import Accounts from './pages/Accounts'
import Agents from './pages/Agents'
import Errors from './pages/Errors'
import ClaudeCode from './pages/ClaudeCode'
import Codex from './pages/Codex'
import Installed from './pages/Installed'
import Login from './pages/Login'
import Models from './pages/Models'
import Notifications from './pages/Notifications'
import { InstallAppButton } from './components/installApp'
import Office from './pages/Office'
import Remote from './pages/Remote'
import Settings from './pages/Settings'
import Store from './pages/Store'
import Summary from './pages/Summary'
import Guides from './pages/Guides'
import Usage from './pages/Usage'
import { RemoteConnection } from './components/RemoteConnection'
import { Breadcrumb, CrumbProvider, GROUPS, groupOf, PageTabs, visiblePages, type PageKey } from './components/nav'
import { api, ApiError, setUnauthorizedHandler } from './services/api'

const PAGES = {
  summary: { label: 'Overview', icon: 'overview', component: Summary },
  office: { label: 'Office', icon: 'office', component: Office },
  agents: { label: 'Chat', icon: 'chat', component: Agents },
  accounts: { label: 'Accounts', icon: 'accounts', component: Accounts },
  models: { label: 'Models', icon: 'models', component: Models },
  usage: { label: 'Usage', icon: 'usage', component: Usage },
  claude: { label: 'Claude Code', icon: 'bolt', component: ClaudeCode },
  codex: { label: 'Codex', icon: 'bolt', component: Codex },
  store: { label: 'Store', icon: 'store', component: Store },
  installed: { label: 'Installed', icon: 'download', component: Installed },
  remote: { label: 'Remote', icon: 'shield', component: Remote },
  settings: { label: 'Settings', icon: 'settings', component: Settings },
  guides: { label: 'Guides', icon: 'info', component: Guides },
  // Logs: the app's events (notifications) and the failed requests, two tabs of one page at the end of the menu.
  notifications: { label: 'Logs', icon: 'logs', component: Notifications },
  errors: { label: 'Logs', icon: 'logs', component: Errors, hidden: true },
} satisfies Record<string, { label: string; icon: IconName; component: () => JSX.Element; hidden?: boolean }>
// The pages are grouped in components/nav.tsx; this table has their components (and a label for old links).
const _check: Record<PageKey, unknown> = PAGES
void _check
const pageFromHash = (): PageKey => {
  const key = location.hash.slice(1).split('/')[0]
  return key in PAGES ? (key as PageKey) : 'summary'
}

type Theme = 'dark' | 'light'
// Preferences are cosmetic: if storage is unavailable, fall back to defaults.
const pref = {
  get: (k: string) => { try { return globalThis.localStorage?.getItem(k) ?? null } catch { return null } },
  set: (k: string, v: string) => { try { globalThis.localStorage?.setItem(k, v) } catch { /* ignore */ } },
}
function useTheme(): [Theme, () => void] {
  const [theme, setTheme] = useState<Theme>(() => (new URLSearchParams(location.search).get('theme') as Theme) || (pref.get('och-theme') as Theme) || 'dark')
  useEffect(() => {
    document.documentElement.dataset.theme = theme
    pref.set('och-theme', theme)
  }, [theme])
  return [theme, () => setTheme(theme === 'dark' ? 'light' : 'dark')]
}

export function Backdrop() {
  return (
    <div className="backdrop" aria-hidden="true">
      <div className="blob blob-1" /><div className="blob blob-2" /><div className="blob blob-3" />
    </div>
  )
}

function Sidebar({ page, collapsed, onToggle, unread, user, onLogout, onNavigate, remote }: {
  page: PageKey; collapsed: boolean; onToggle: () => void; unread: number; user: string; onLogout: () => void; onNavigate: () => void; remote: boolean
}) {
  return (
    <aside className={`card flex h-full flex-col rounded-[20px] p-3 transition-[width] duration-300 ${collapsed ? 'w-[72px]' : 'w-[244px]'}`}>
      <a href="#summary" onClick={onNavigate} title="Overview" aria-label="OpenCode Harbor, go to Overview"
        className="flex shrink-0 items-center gap-3 rounded-xl px-1.5 pb-4 pt-1 no-underline" style={{ color: 'inherit' }}>
        <Logo />
        {!collapsed && (
          <div className="text-[14px] font-semibold leading-tight">OpenCode Harbor</div>
        )}
      </a>
      {/* Only the menu scrolls on short screens; the padding keeps room for the active marker. */}
      <div className="-mx-3 min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-3">
        {!collapsed && <div className="eyebrow px-2 pb-2">Workspace</div>}
        <nav className="flex flex-col gap-1" aria-label="Main">
          {GROUPS.map((g) => {
            const pages = visiblePages(g, remote)
            if (!pages.length) return null
            const here = g.id === groupOf(page).id
            return (
              <a key={g.id} href={`#${pages[0].key}`} onClick={onNavigate} aria-current={here ? 'page' : undefined}
                className="nav-item" title={collapsed ? g.label : undefined}>
                <Icon name={g.icon} className="flex-none" />
                {!collapsed && <span className="min-w-0 flex-1 whitespace-nowrap">{g.label}</span>}
                {g.id === 'logs' && unread > 0 && (
                  <span className={`num rounded-full px-1.5 text-[11px] font-semibold ${collapsed ? 'absolute right-1 top-1' : ''}`}
                    style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}>{unread > 99 ? '99+' : unread}</span>
                )}
              </a>
            )
          })}
        </nav>
      </div>
      <div className="shrink-0 space-y-2 pt-4">
        {!collapsed && (
          <div className="rounded-xl border border-[var(--border)] p-3 text-xs [@media(max-height:760px)]:hidden" style={{ background: 'linear-gradient(135deg, color-mix(in srgb, var(--accent) 14%, transparent), transparent)' }}>
            <div className="mb-1 flex items-center gap-1.5 font-semibold"><Icon name="shield" size={14} /> You stay in control</div>
            <div className="muted">Your models never switch accounts. Only OpenCode Harbor Autoswitch does, when you turn it on and pick it, and never onto a paid account.</div>
          </div>
        )}
        <div className={`flex items-center gap-2 rounded-xl p-1.5 ${collapsed ? 'flex-col' : ''}`}>
          <div className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-xs font-bold uppercase"
            style={{ background: 'linear-gradient(135deg, var(--accent), var(--accent-2))', color: 'var(--accent-ink)' }}>{user.slice(0, 2)}</div>
          {!collapsed && <div className="min-w-0 flex-1 truncate text-[13px] font-medium">{user}</div>}
          <button className="icon-btn h-8 w-8" onClick={onLogout} title="Log out" aria-label={`Log out (${user})`}><Icon name="logout" size={16} /></button>
        </div>
        <button className="icon-btn hidden h-8 w-full lg:grid" onClick={onToggle} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}>
          <Icon name={collapsed ? 'expand' : 'collapse'} size={16} />
        </button>
      </div>
    </aside>
  )
}

/** Fades out the loading screen of index.html, once: the app has something to show (the panel or the login). */
export function hideBoot(doc: Document = document) {
  const el = doc.getElementById('boot')
  if (!el || el.classList.contains('boot-out')) return
  el.classList.add('boot-out')
  setTimeout(() => el.remove(), 600)
}

export default function App() {
  const [user, setUser] = useState<string | null | undefined>(undefined) // undefined = checking
  const [setupRequired, setSetupRequired] = useState(false)
  const [page, setPage] = useState<PageKey>(pageFromHash)
  const [theme, toggleTheme] = useTheme()
  const [collapsed, setCollapsed] = useState(() => pref.get('och-sidebar') === 'collapsed')
  const [drawer, setDrawer] = useState(false)
  const [remote, setRemote] = useState(false)   // opened through the website, from outside the computer

  const check = useCallback(async () => {
    try {
      const me = await api<{ username: string; remote?: boolean }>('/auth/me')
      setRemote(Boolean(me.remote))
      setUser(me.username)
    } catch (e) {
      const detail = (e as ApiError & { detail?: any }).detail
      setSetupRequired(Boolean(detail?.setup_required))
      setRemote(Boolean(detail?.remote))
      setUser(null)
    }
  }, [])

  useEffect(() => {
    setUnauthorizedHandler(() => setUser(null))
    void check()
    const onHash = () => { setPage(pageFromHash()); setDrawer(false) }
    addEventListener('hashchange', onHash)
    return () => removeEventListener('hashchange', onHash)
  }, [check])
  useEffect(() => { pref.set('och-sidebar', collapsed ? 'collapsed' : 'open') }, [collapsed])
  useEffect(() => { if (user !== undefined) hideBoot() }, [user])

  if (user === undefined) return <><Backdrop /><div className="relative grid min-h-screen place-items-center"><Logo size={44} /></div></>
  if (user === null) return <><Backdrop />{remote && <RemoteConnection />}<Login setupRequired={setupRequired} remote={remote} onLogin={check} /></>

  const logout = async () => {
    if (!remote) { await api('/auth/logout', 'POST'); setUser(null); return }
    // From outside, signing out also leaves the tunnel: back to the website, which says so.
    await api('/auth/logout', 'POST').catch(() => undefined)
    location.assign('/__ocm/logout')
  }
  return (
    <>
      {remote && <RemoteConnection />}
      <Shell {...{ page: remote && page === 'remote' ? 'summary' : page, user, theme, toggleTheme, collapsed, setCollapsed, drawer, setDrawer, logout, remote }} />
    </>
  )
}

function Shell({ page, user, theme, toggleTheme, collapsed, setCollapsed, drawer, setDrawer, logout, remote }: {
  page: PageKey; user: string; theme: Theme; toggleTheme: () => void; collapsed: boolean; setCollapsed: (v: boolean) => void
  drawer: boolean; setDrawer: (v: boolean) => void; logout: () => void; remote: boolean
}) {
  const unread = useLoad<{ unread: number }>('/notifications/unread-count', 20000).data?.unread ?? 0
  const Current = PAGES[page].component
  const sidebar = (mobile: boolean) => (
    <Sidebar page={page} collapsed={!mobile && collapsed} onToggle={() => setCollapsed(!collapsed)} unread={unread}
      user={user} onLogout={logout} onNavigate={() => setDrawer(false)} remote={remote} />
  )
  return (
    <>
      <Backdrop />
      <CrumbProvider page={page}>
      <div className="relative z-[1] flex min-h-screen gap-5 p-3 lg:p-4">
        <div className="sticky top-4 hidden h-[calc(100vh-2rem)] lg:block">{sidebar(false)}</div>
        {drawer && (
          <div className="fixed inset-0 z-30 lg:hidden" onClick={() => setDrawer(false)}>
            <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" />
            <div className="anim-in absolute inset-y-3 left-3" onClick={(e) => e.stopPropagation()}>{sidebar(true)}</div>
          </div>
        )}
        <main className="min-w-0 flex-1">
          <header className="mb-6 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <button className="icon-btn lg:hidden" onClick={() => setDrawer(true)} aria-label="Open menu"><Icon name="menu" /></button>
              <Breadcrumb page={page} remote={remote} />
            </div>
            <div className="flex items-center gap-2">
              <span className="pill hidden sm:inline-flex"><span className="dot-live" /> {remote ? 'Remote connection' : 'Live on 127.0.0.1'}</span>
              <InstallAppButton />
              <a href="#notifications" className="icon-btn relative" aria-label={`Notifications (${unread} unread)`}>
                <Icon name="bell" size={17} />
                {unread > 0 && <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full border-2 border-[var(--bg)]" style={{ background: 'var(--accent)' }} />}
              </a>
              <button className="icon-btn" onClick={toggleTheme} aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}>
                <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={17} />
              </button>
            </div>
          </header>
          {/* The chat uses all the room there is; the other pages keep a readable width. */}
          <div key={page} className={page === 'agents' ? '' : 'mx-auto max-w-[1280px]'}><PageTabs page={page} remote={remote} /><PageGuard><Current /></PageGuard></div>
        </main>
      </div>
      </CrumbProvider>
    </>
  )
}
