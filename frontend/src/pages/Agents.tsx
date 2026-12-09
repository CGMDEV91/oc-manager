import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { HELP } from '../components/help'
import { Icon } from '../components/icons'
import { Select, type Option } from '../components/select'
import { Banner, Card, Empty, ErrorBox, Page } from '../components/ui'
import { useLoad } from '../hooks/useLoad'
import { applyEvent, emptyChat, toolLabel, type ChatState, type Message, type OpenCodeEvent, type Part, type Permission } from '../services/agentChat'
import { api, apiUrl } from '../services/api'

export type Runner = { id: string; machine: string; client: string; versions: Record<string, string | null>; since: number; server: boolean }
export type AgentSettings = { remote: boolean; allowed_dirs: string[]; from_remote: boolean; runners: Runner[] }
type Session = { id: string; title: string; directory: string; updated: number; status: string }
type Agent = { name: string; description: string; mode: string }
type Models = { default: Record<string, string>; providers: { id: string; name: string; models: { id: string; name: string }[] }[] }

const MACHINE: Record<string, string> = { wsl: 'WSL', linux: 'Linux', windows: 'Windows', mac: 'macOS' }
const ago = (ms: number) => {
  const s = Math.max(0, (Date.now() - ms) / 1000)
  return s < 60 ? 'now' : s < 3600 ? `${Math.floor(s / 60)} min` : s < 86400 ? `${Math.floor(s / 3600)} h` : `${Math.floor(s / 86400)} d`
}
const short = (dir: string) => dir.split(/[\\/]/).filter(Boolean).slice(-2).join('/')

/** The live events of every runner, while the page is open. */
function useAgentStream(onEvent: (runner: string, ev: OpenCodeEvent) => void, onRunners: (r: Runner[]) => void, onReload: () => void, enabled: boolean) {
  const handlers = useRef({ onEvent, onRunners, onReload })
  handlers.current = { onEvent, onRunners, onReload }
  useEffect(() => {
    if (!enabled || typeof EventSource === 'undefined') return
    const source = new EventSource(apiUrl('/agents/stream'), { withCredentials: true })
    source.addEventListener('event', (e) => {
      try { const d = JSON.parse((e as MessageEvent).data); handlers.current.onEvent(d.runner, d.event) } catch { /* ignored */ }
    })
    source.addEventListener('runners', (e) => {
      try { handlers.current.onRunners(JSON.parse((e as MessageEvent).data).runners) } catch { /* ignored */ }
    })
    source.addEventListener('reload', () => handlers.current.onReload())
    return () => source.close()
  }, [enabled])
}

export function FoldersCard({ settings, onSaved }: { settings: AgentSettings; onSaved: () => void }) {
  const [text, setText] = useState(settings.allowed_dirs.join('\n'))
  const [message, setMessage] = useState<string | null>(null)
  useEffect(() => setText(settings.allowed_dirs.join('\n')), [settings.allowed_dirs])
  async function save(body: Partial<AgentSettings>, done: string) {
    try {
      await api('/agents/settings', 'PUT', body)
      setMessage(done)
      onSaved()
    } catch (e) {
      setMessage(`✕ ${(e as Error).message}`)
    }
  }
  const [open, setOpen] = useState(settings.allowed_dirs.length === 0)
  const summary = `${settings.allowed_dirs.length} allowed folder${settings.allowed_dirs.length === 1 ? '' : 's'} · Remote ${settings.remote ? 'on' : 'off'}`
  if (!open) {
    return (
      <Card title="Access" subtitle={summary}
        action={<button className="btn btn-sm" onClick={() => setOpen(true)}><Icon name="edit" size={12} />Change</button>}>
        <Banner message={message} onClose={() => setMessage(null)} />
      </Card>
    )
  }
  return (
    <Card title="Access" subtitle="Only on this computer. The chat can only open the folders listed here, and their subfolders."
      action={settings.allowed_dirs.length > 0 && <button className="btn btn-sm" onClick={() => setOpen(false)}>Done</button>}>
      <Banner message={message} onClose={() => setMessage(null)} />
      <label className="block text-sm" htmlFor="allowed-dirs">Allowed folders, one per line</label>
      <textarea id="allowed-dirs" className="input mono mt-1 min-h-[84px] w-full" value={text} placeholder="/home/me/code"
        onChange={(e) => setText(e.target.value)} />
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button className="btn btn-primary" onClick={() => void save({ allowed_dirs: text.split('\n').map((l) => l.trim()).filter(Boolean) }, 'Folders saved.')}>
          <Icon name="check" size={14} />Save folders
        </button>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={settings.remote}
            onChange={(e) => void save({ remote: e.target.checked }, e.target.checked
              ? 'The chat now works through Remote too. Every permission is still asked in the chat.'
              : 'The chat no longer works through Remote.')} />
          Also through Remote
        </label>
      </div>
    </Card>
  )
}

function PartView({ part }: { part: Part }) {
  if (part.type === 'text' && !part.synthetic) return <div className="whitespace-pre-wrap break-words text-sm">{part.text}</div>
  if (part.type === 'reasoning' && part.text) {
    return <details className="muted text-xs"><summary className="cursor-pointer">Thinking</summary><div className="whitespace-pre-wrap">{part.text}</div></details>
  }
  if (part.type === 'tool') {
    const status = part.state?.status ?? 'pending'
    const icon = status === 'completed' ? 'check' : status === 'error' ? 'alert' : 'refresh'
    return (
      <details className="rounded-lg border px-2 py-1 text-xs" style={{ borderColor: 'var(--border)' }}>
        <summary className="flex cursor-pointer items-center gap-1.5">
          <Icon name={icon} size={12} style={{ color: status === 'error' ? 'var(--bad)' : status === 'completed' ? 'var(--good)' : 'var(--warn)' }} />
          <span className="mono truncate">{toolLabel(part)}</span><span className="muted">{status}</span>
        </summary>
        {part.state?.input != null && <pre className="mono mt-1 max-h-48 overflow-auto whitespace-pre-wrap">{JSON.stringify(part.state.input, null, 2).slice(0, 4000)}</pre>}
        {(part.state?.output || part.state?.error) && <pre className="mono mt-1 max-h-64 overflow-auto whitespace-pre-wrap">{String(part.state.output ?? part.state.error).slice(0, 8000)}</pre>}
      </details>
    )
  }
  if (part.type === 'file') return <span className="chip">{part.filename ?? 'file'}</span>
  return null
}

function MessageView({ message }: { message: Message }) {
  const user = message.info.role === 'user'
  const parts = message.parts.filter((p) => !['step-start', 'step-finish', 'snapshot', 'patch'].includes(p.type))
  if (!parts.length && !message.info.error) return null
  return (
    <div className={`flex ${user ? 'justify-end' : 'justify-start'}`}>
      <div className="max-w-[92%] space-y-1.5 rounded-xl px-3 py-2"
        style={{ background: user ? 'color-mix(in srgb, var(--accent) 14%, transparent)' : 'var(--surface-2)', border: '1px solid var(--border)' }}>
        {!user && message.info.agent && <div className="muted text-[11px]">{message.info.agent}{message.info.modelID ? ` · ${message.info.modelID}` : ''}</div>}
        {parts.map((p) => <PartView key={p.id} part={p} />)}
        {message.info.error && message.info.error.name !== 'MessageAbortedError' && (
          <div className="text-xs" style={{ color: 'var(--bad)' }}>{message.info.error.data?.message ?? message.info.error.name}</div>
        )}
      </div>
    </div>
  )
}

export function PermissionCard({ permission, remote, onReply }: { permission: Permission; remote: boolean; onReply: (reply: 'once' | 'always' | 'reject') => void }) {
  const patterns = permission.patterns?.filter(Boolean) ?? []
  return (
    <div role="alertdialog" aria-label="Permission request" className="card space-y-2" style={{ borderColor: 'color-mix(in srgb, var(--warn) 55%, transparent)' }}>
      <div className="flex items-center gap-2 text-sm"><Icon name="lock" size={14} style={{ color: 'var(--warn)' }} />
        The agent asks to use <b>{permission.permission}</b></div>
      {patterns.length > 0 && <pre className="mono max-h-32 overflow-auto whitespace-pre-wrap">{patterns.join('\n')}</pre>}
      <div className="flex flex-wrap gap-2">
        <button className="btn btn-primary btn-sm" onClick={() => onReply('once')}>Allow once</button>
        {!remote && <button className="btn btn-sm" onClick={() => onReply('always')}>Always allow</button>}
        <button className="btn btn-danger btn-sm" onClick={() => onReply('reject')}>Reject</button>
      </div>
    </div>
  )
}

export default function Agents() {
  const { data: settings, error, reload } = useLoad<AgentSettings>('/agents/settings', 15000)
  const [runners, setRunners] = useState<Runner[] | null>(null)
  const [runner, setRunner] = useState('')
  const [dir, setDir] = useState('')
  const [projects, setProjects] = useState<string[]>([])
  const [sessions, setSessions] = useState<Session[]>([])
  const [chat, setChat] = useState<ChatState>(emptyChat())
  const [agents, setAgents] = useState<Agent[]>([])
  const [models, setModels] = useState<Models | null>(null)
  const [agent, setAgent] = useState('')
  const [model, setModel] = useState('')
  const [text, setText] = useState('')
  const [message, setMessage] = useState<string | null>(null)
  const bottom = useRef<HTMLDivElement>(null)

  const blocked = !!settings && settings.from_remote && !settings.remote
  const list = runners ?? settings?.runners ?? []
  useEffect(() => { if (!list.some((r) => r.id === runner)) setRunner(list[0]?.id ?? '') }, [list, runner])
  const current = list.find((r) => r.id === runner)
  const base = `/agents/${runner}`
  const fail = (e: unknown) => setMessage(`✕ ${(e as Error).message}`)

  const folders = useMemo(() => [...new Set([...(settings?.allowed_dirs ?? []), ...projects])], [settings?.allowed_dirs, projects])
  useEffect(() => { if (!folders.includes(dir)) setDir(folders[0] ?? '') }, [folders, dir])

  useEffect(() => {
    if (!runner || !current?.server) return
    api<{ worktree: string }[]>(`${base}/projects`).then((p) => setProjects(p.map((x) => x.worktree)), () => setProjects([]))
  }, [runner, base, current?.server])

  const loadSessions = useCallback(async () => {
    if (!runner || !dir || !current?.server) { setSessions([]); return }
    try { setSessions(await api<Session[]>(`${base}/sessions?directory=${encodeURIComponent(dir)}`)) } catch (e) { fail(e) }
  }, [runner, dir, base, current?.server])
  useEffect(() => { void loadSessions() }, [loadSessions])

  useEffect(() => {
    if (!runner || !dir || !current?.server) return
    const q = `?directory=${encodeURIComponent(dir)}`
    api<Agent[]>(`${base}/agents${q}`).then((a) => { setAgents(a); setAgent((x) => x || a[0]?.name || '') }, () => setAgents([]))
    api<Models>(`${base}/models${q}`).then(setModels, () => setModels(null))
  }, [runner, dir, base, current?.server])

  const openSession = useCallback(async (id: string | null) => {
    setChat(emptyChat(id))
    if (!id) return
    try {
      const q = `?directory=${encodeURIComponent(dir)}`
      const [messages, pending] = await Promise.all([api<Message[]>(`${base}/sessions/${id}/messages${q}`), api<Permission[]>(`${base}/permissions${q}`)])
      const s = sessions.find((x) => x.id === id)
      setChat((c) => (c.session === id ? { ...c, messages, busy: s?.status === 'busy', permissions: pending.filter((p) => p.sessionID === id) } : c))
    } catch (e) { fail(e) }
  }, [base, dir, sessions])

  const refreshTimer = useRef<ReturnType<typeof setTimeout>>()
  useAgentStream((from, ev) => {
    if (from !== runner) return
    setChat((c) => applyEvent(c, ev))
    if (ev.type.startsWith('session.')) {   // titles, new sessions and busy marks in the list, at most twice a second
      clearTimeout(refreshTimer.current)
      refreshTimer.current = setTimeout(() => void loadSessions(), 500)
    }
  }, setRunners, () => void openSession(chat.session), !!settings && !blocked)

  useEffect(() => { bottom.current?.scrollIntoView?.({ block: 'end' }) }, [chat.messages.length, chat.permissions.length])

  async function newSession() {
    try {
      const s = await api<{ id: string }>(`${base}/sessions`, 'POST', { directory: dir })
      await loadSessions()
      await openSession(s.id)
    } catch (e) { fail(e) }
  }

  async function send() {
    const body = text.trim()
    if (!body || !runner || !dir) return
    try {
      let id = chat.session
      if (!id) {
        id = (await api<{ id: string }>(`${base}/sessions`, 'POST', { directory: dir })).id
        await openSession(id)
      }
      const [provider, ...rest] = model.split('/')
      setText('')
      setChat((c) => ({ ...c, busy: true, error: null }))
      await api(`${base}/sessions/${id}/prompt`, 'POST', { directory: dir, text: body, agent: agent || undefined,
        ...(model ? { provider, model: rest.join('/') } : {}) })
      void loadSessions()
    } catch (e) { setChat((c) => ({ ...c, busy: false })); fail(e) }
  }

  const restart = () => {
    if (!window.confirm('Restart OpenCode on this computer? Turns that are running in this chat stop.')) return
    api(`${base}/reload`, 'POST').then(() => setMessage('OpenCode is restarting. It reads your accounts, models and Store again.'), fail)
  }
  const stop = () => chat.session && api(`${base}/sessions/${chat.session}/abort`, 'POST', { directory: dir }).catch(fail)
  const reply = (p: Permission, r: 'once' | 'always' | 'reject') => api(`${base}/permissions/${p.id}`, 'POST', { directory: dir, reply: r })
    .then(() => setChat((c) => ({ ...c, permissions: c.permissions.filter((x) => x.id !== p.id) })), fail)
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void send() } }

  const modelOptions: Option[] = [{ value: '', label: 'Model of the agent' },
    ...(models?.providers ?? []).flatMap((p) => p.models.map((m) => ({ value: `${p.id}/${m.id}`, label: `${p.name} · ${m.name}` })))]
  const agentOptions: Option[] = agents.map((a) => ({ value: a.name, label: a.name }))

  return (
    <Page title="Agents" badge="experimental" help={HELP.agents}
      subtitle="Chat with OpenCode on this computer: pick up a session or start one, from here or through Remote.">
      <ErrorBox error={error} />
      <Banner message={message} onClose={() => setMessage(null)} />
      {blocked && (
        <Card title="Off through Remote">
          <p className="text-sm">The chat works only on the computer itself until you tick <b>Also through Remote</b> in this page, there.</p>
        </Card>
      )}
      {settings && !settings.from_remote && <FoldersCard settings={settings} onSaved={() => void reload()} />}
      {settings && !blocked && list.length === 0 && (
        <Card><Empty icon="power">No runner connected. On this computer run <code>och runner start</code> (<code>och start</code> starts it too).</Empty></Card>
      )}
      {settings && !blocked && list.length > 0 && settings.allowed_dirs.length === 0 && (
        <Card><Empty icon="lock">Add at least one allowed folder{settings.from_remote ? ' on the computer itself' : ' above'}.</Empty></Card>
      )}
      {settings && !blocked && current && folders.length > 0 && (
        <div className="grid gap-4 lg:grid-cols-[300px_minmax(0,1fr)]">
          <Card title="Sessions" action={<div className="flex gap-1">
            <button className="btn btn-sm" title="Restart this computer's OpenCode server so it reads new accounts, models or Store items"
              aria-label="Restart OpenCode" onClick={() => void restart()} disabled={!current.server}><Icon name="refresh" size={12} /></button>
            <button className="btn btn-sm" onClick={() => void newSession()} disabled={!current.server}><Icon name="plus" size={12} />New</button>
          </div>}>
            <div className="space-y-2">
              {list.length > 1 && <Select label="Computer" value={runner} onChange={setRunner}
                options={list.map((r) => ({ value: r.id, label: `${MACHINE[r.machine] ?? r.machine} · OpenCode ${r.versions.opencode ?? ''}` }))} />}
              <Select label="Folder" value={dir} onChange={(d) => { setDir(d); setChat(emptyChat()) }} options={folders.map((f) => ({ value: f, label: short(f) }))} />
              {!current.server && <p className="muted text-xs">OpenCode is starting on {MACHINE[current.machine] ?? current.machine}…</p>}
              <ul className="max-h-[52vh] space-y-1 overflow-y-auto" aria-label="Sessions">
                {sessions.map((s) => (
                  <li key={s.id}>
                    <button className={`w-full rounded-lg px-2 py-1.5 text-left text-sm ${s.id === chat.session ? 'btn-primary' : 'hover:bg-[var(--surface-2)]'}`}
                      onClick={() => void openSession(s.id)}>
                      <div className="truncate">{s.title || 'Untitled'}</div>
                      <div className={`flex items-center gap-1 text-[11px] ${s.id === chat.session ? 'opacity-80' : 'muted'}`}>{s.status === 'busy' && <span className="dot-live" />}{ago(s.updated)}</div>
                    </button>
                  </li>
                ))}
                {current.server && sessions.length === 0 && <li className="muted text-xs">No sessions in this folder yet.</li>}
              </ul>
            </div>
          </Card>
          <Card title={sessions.find((s) => s.id === chat.session)?.title ?? (chat.session ? 'Session' : 'New session')}
            subtitle={<span className="mono">{dir}</span>}>
            <div className="flex min-h-[40vh] flex-col gap-3">
              <div className="max-h-[58vh] flex-1 space-y-3 overflow-y-auto pr-1" aria-live="polite">
                {chat.messages.map((m) => <MessageView key={m.info.id} message={m} />)}
                {chat.permissions.map((p) => <PermissionCard key={p.id} permission={p} remote={settings.from_remote} onReply={(r) => void reply(p, r)} />)}
                {chat.error && <div role="alert" className="text-sm" style={{ color: 'var(--bad)' }}>{chat.error}</div>}
                {chat.busy && <div className="muted flex items-center gap-2 text-xs"><span className="dot-live" />Working…</div>}
                {!chat.messages.length && !chat.busy && <p className="muted text-sm">Write below to {chat.session ? 'continue this session' : 'start a new session in this folder'}.</p>}
                <div ref={bottom} />
              </div>
              <div className="flex flex-wrap gap-2">
                {agentOptions.length > 0 && <div className="min-w-[140px]"><Select label="Agent" value={agent} onChange={setAgent} options={agentOptions} /></div>}
                <div className="min-w-[220px] flex-1"><Select label="Model" value={model} onChange={setModel} options={modelOptions} /></div>
              </div>
              <textarea className="input min-h-[84px] w-full" aria-label="Message" placeholder="Ask the agent… (Ctrl+Enter to send)"
                value={text} onChange={(e) => setText(e.target.value)} onKeyDown={onKey} disabled={!current.server} />
              <div className="flex justify-end gap-2">
                {chat.busy && <button className="btn btn-danger" onClick={() => void stop()}><Icon name="x" size={14} />Stop</button>}
                <button className="btn btn-primary" disabled={!text.trim() || !current.server} onClick={() => void send()}><Icon name="forward" size={14} />Send</button>
              </div>
            </div>
          </Card>
        </div>
      )}
    </Page>
  )
}
