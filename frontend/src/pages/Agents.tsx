import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { HELP } from '../components/help'
import { Icon } from '../components/icons'
import { ChatFiles, FilePreview, TurnView, turnsOf, type FileRef } from '../components/chatThread'
import { Modal } from '../components/modal'
import { Picker, type PickGroup } from '../components/picker'
import { Select } from '../components/select'
import { Banner, ErrorBox } from '../components/ui'
import { useDictation } from '../hooks/useDictation'
import { useLoad } from '../hooks/useLoad'
import {
  applyEvent, builtins, errorText, chooseEffort, effortChoices, effortLabel, effortsOf, emptyChat, lastEffort, lastModel, matchCommands, mergeMessages, MODE_HINT, MODE_LABEL,
  modesFor, parseInput, placeholderTitle, recall, remember, rememberEffort, titleFrom,
  type ChatState, type Client, type Command, type Message, type ModelEntry, type Mode, type OpenCodeEvent, type Permission,
} from '../services/agentChat'
import { api, apiUrl, request, saveBlob, saveFile } from '../services/api'
import { ask } from '../components/confirm'

export type Runner = { id: string; machine: string; client: string; versions: Record<string, string | null>; since: number; server: boolean; chats?: string | null }
export type AgentSettings = { remote: boolean; remote_bypass: boolean; allowed_dirs: string[]; from_remote: boolean; runners: Runner[]; hidden_providers?: string[] }
type Session = { id: string; title: string; directory: string; updated: number; status: string; client?: Client; mode?: Mode }
type Agent = { name: string; description: string; mode: string }
type Models = { default: Record<string, string>; providers: { id: string; name: string; models: ModelEntry[] }[] }

/** OpenCode names a session "New session - <date and time>" until it has a real name: show it without the date. */
const nameOf = (s: { title: string }) => (placeholderTitle(s.title) ? 'New session' : s.title)
const MACHINE: Record<string, string> = { wsl: 'WSL', linux: 'Linux', windows: 'Windows', mac: 'macOS' }
const CLIENT_LABEL: Record<Client, string> = { opencode: 'OpenCode', claude: 'Claude Code' }
const short = (dir: string) => dir.split(/[\\/]/).filter(Boolean).slice(-2).join('/')
const enc = encodeURIComponent
const MODE_SHORT: Record<Mode, string> = { ask: 'Ask', acceptEdits: 'Accept edits', plan: 'Plan', bypass: 'Bypass' }
const AUTOSWITCH_PROVIDER = 'fam-autoswitch'
const EFFORT_HINT: Record<string, string> = { '': "The model's own setting", minimal: 'Fastest, almost no thinking', low: 'Quick answers',
  medium: 'Balanced', high: 'Thinks longer', xhigh: 'Thinks much longer', max: 'Deepest thinking, slowest' }

/** "Account - Model" names show the model first and the account under it. */
function splitName(name: string): { label: string; hint?: string } {
  const i = name.indexOf(' - ')
  return i > 0 ? { label: name.slice(i + 3), hint: name.slice(0, i) } : { label: name }
}

/** What the person's own Claude means in the picker: no proxy, their claude.ai login, as in the terminal. */
const OWN_PLAN_HINT = 'Your claude.ai login and plan, as when you run claude in a terminal'

export const isOurs = (p: { id: string; name: string }) => p.id === AUTOSWITCH_PROVIDER || p.name.startsWith('OCH - ') || p.id === 'claude'

/** This app's models first, one group per provider, Autoswitch on top when it is on; then the person's own providers,
 *  except those left out of the chat ("Choose providers" under the model list). */
export function modelGroups(models: Models | null, client: Client, hidden: string[] = []): PickGroup[] {
  const providers = (models?.providers ?? []).filter((p) => isOurs(p) || !hidden.includes(p.id))
  const ours = isOurs
  const rank = (p: Models['providers'][number]) => (p.id === AUTOSWITCH_PROVIDER ? 0 : p.id === 'claude' ? 1 : ours(p) ? 2 : 3)
  const sorted = [...providers].sort((a, b) => rank(a) - rank(b) || (rank(a) === 2 ? a.name.localeCompare(b.name) : 0))
  const groups: PickGroup[] = sorted.map((p) => ({
    label: p.name,
    items: p.models.map((m) => ({ value: client === 'claude' ? m.id : `${p.id}/${m.id}`,
      ...(p.id === 'claude' ? { label: m.name, hint: m.id ? 'Your Claude plan' : OWN_PLAN_HINT } : p.id === AUTOSWITCH_PROVIDER ? { label: m.name } : splitName(m.name)) })),
  }))
  if (client === 'claude' && !groups.length) groups.push({ label: 'Your Claude account', items: [{ value: '', label: 'Claude with your own plan', hint: OWN_PLAN_HINT }] })
  return groups
}
const firstModel = (groups: PickGroup[]) => groups.find((g) => g.items.length)?.items[0]?.value ?? ''
/** The model kept when the list comes (again): the same one while it is listed. A model of the person's own Claude plan
 *  that is gone (or the old "default" entry) becomes the first one of their plan, not another account's. */
export function keepModel(models: Models | null, client: Client, keep: string | undefined, hidden: string[] = []): string {
  const groups = modelGroups(models, client, hidden)
  if (keep !== undefined && groups.some((g) => g.items.some((i) => i.value === keep))) return keep
  if (client === 'claude' && keep !== undefined && (keep === '' || keep.startsWith('own:'))) {
    const own = models?.providers.find((p) => p.id === 'claude')?.models[0]
    if (own) return own.id
  }
  return firstModel(groups)
}

/** Wide screens show the list and the chat side by side; phones show one at a time, the chat on the whole screen. */
function useWide() {
  const query = '(min-width: 1024px)'
  const [wide, setWide] = useState(() => (typeof matchMedia === 'function' ? matchMedia(query).matches : true))
  useEffect(() => {
    if (typeof matchMedia !== 'function') return
    const m = matchMedia(query)
    const on = () => setWide(m.matches)
    m.addEventListener?.('change', on)
    return () => m.removeEventListener?.('change', on)
  }, [])
  return wide
}

/** A runner reloading its models (new accounts, models or Store items): the chat waits for them. */
export type ModelsEvent = { runner: string; client: Client; state: 'reloading' | 'ready' }

/** The live events of every runner, while the page is open. After the stream reconnects (events may have been lost on
 *  the way) `onReload` asks for the open session again. */
function useAgentStream(onEvent: (runner: string, ev: OpenCodeEvent) => void, onRunners: (r: Runner[]) => void, onReload: () => void,
  onModels: (e: ModelsEvent) => void, enabled: boolean) {
  const handlers = useRef({ onEvent, onRunners, onReload, onModels })
  handlers.current = { onEvent, onRunners, onReload, onModels }
  useEffect(() => {
    if (!enabled || typeof EventSource === 'undefined') return
    const source = new EventSource(apiUrl('/agents/stream'), { withCredentials: true })
    let lost = false
    source.onerror = () => { lost = true }
    source.onopen = () => { if (lost) { lost = false; handlers.current.onReload() } }
    source.addEventListener('models', (e) => {
      try { handlers.current.onModels(JSON.parse((e as MessageEvent).data)) } catch { /* ignored */ }
    })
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

// ------------------------------------------------------------------ access (only on the computer)
export function AccessForm({ settings, onSaved }: { settings: AgentSettings; onSaved: () => void }) {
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
  return (
    <div className="space-y-3">
      <Banner message={message} onClose={() => setMessage(null)} />
      <div>
        <label className="block text-sm font-medium" htmlFor="allowed-dirs">Allowed folders, one per line</label>
        <p className="muted text-xs">The chat only opens these folders and the ones inside them.</p>
        <textarea id="allowed-dirs" className="input mono mt-1 min-h-[96px] w-full" value={text} placeholder="/home/me/code"
          onChange={(e) => setText(e.target.value)} />
        <button className="btn btn-primary mt-2" onClick={() => void save({ allowed_dirs: text.split('\n').map((l) => l.trim()).filter(Boolean) }, 'Folders saved.')}>
          <Icon name="check" size={14} />Save folders
        </button>
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" checked={settings.remote}
          onChange={(e) => void save({ remote: e.target.checked }, e.target.checked ? 'The chat now works through Remote too.' : 'The chat no longer works through Remote.')} />
        <span><b>Also through Remote</b><br /><span className="muted text-xs">Use this chat from the website. Every permission is still yours to answer, one at a time.</span></span>
      </label>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" checked={settings.remote_bypass} disabled={!settings.remote}
          onChange={(e) => void save({ remote_bypass: e.target.checked }, e.target.checked ? 'Bypass permissions can now be chosen through Remote.' : 'Bypass permissions is only offered on this computer now.')} />
        <span><b>Allow “Bypass permissions” through Remote</b><br /><span className="muted text-xs">The agent then edits files and runs commands without asking. Leave it off unless you trust every session you open from outside.</span></span>
      </label>
    </div>
  )
}

// ------------------------------------------------------------------ the thread (components/chatThread.tsx)
export function PermissionCard({ permission, remote, onReply }: { permission: Permission; remote: boolean; onReply: (reply: 'once' | 'always' | 'reject') => void }) {
  const patterns = permission.patterns?.filter(Boolean) ?? []
  return (
    <div role="alertdialog" aria-label="Permission request" className="chat-permission">
      <div className="flex items-center gap-2 text-sm"><Icon name="lock" size={14} style={{ color: 'var(--warn)' }} />
        The agent asks to use <b>{permission.permission}</b></div>
      {patterns.length > 0 && <pre className="mono">{patterns.join('\n')}</pre>}
      <div className="flex flex-wrap gap-2">
        <button className="btn btn-primary btn-sm" onClick={() => onReply('once')}>Allow once</button>
        {!remote && <button className="btn btn-sm" onClick={() => onReply('always')}>Always allow</button>}
        <button className="btn btn-danger btn-sm" onClick={() => onReply('reject')}>Reject</button>
      </div>
    </div>
  )
}

/** A file going with the next message, read in the browser (base64). A long paste keeps its text to be looked at again. */
export type Attached = { name: string; mime: string; size: number; data: string; text?: string; lines?: number }
export const MAX_ATTACHED = 6 * 1024 * 1024
/** A paste this long would bury the message box: it goes with the message as a text file instead. */
export const longPaste = (text: string) => text.length > 4000 || text.split('\n').length > 60
const lineCount = (text: string) => text.replace(/\n$/, '').split('\n').length
/** A long paste as a text file of the message (UTF-8, base64 like the other files). */
export function pastedFile(text: string, n: number): Attached {
  const bytes = new TextEncoder().encode(text)
  let raw = ''
  for (let i = 0; i < bytes.length; i += 0x8000) raw += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return { name: `pasted-${n}.txt`, mime: 'text/plain', size: bytes.length, data: btoa(raw), text, lines: lineCount(text) }
}
const sizeText = (n: number) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`)
/** A picture the browser cannot open would make the model's turn fail without a word: it is refused here instead. */
async function checkImage(f: File) {
  if (!f.type.startsWith('image/') || f.type === 'image/svg+xml' || typeof createImageBitmap !== 'function') return
  try { (await createImageBitmap(f)).close() } catch { throw new Error(`${f.name || 'The picture'} could not be opened as an image.`) }
}
const readFile = async (f: File) => { await checkImage(f); return readRaw(f) }
const readRaw = (f: File) => new Promise<Attached>((resolve, reject) => {
  const reader = new FileReader()
  reader.onload = () => resolve({ name: f.name || 'pasted-image.png', mime: f.type || 'application/octet-stream', size: f.size, data: String(reader.result).replace(/^data:[^,]*,/, '') })
  reader.onerror = () => reject(new Error(`Could not read ${f.name}.`))
  reader.readAsDataURL(f)
})

/** The message box: Enter sends, Shift+Enter starts a new line. It grows with the text up to a limit. Typing "/" lists
 *  the commands of the folder (OpenCode's or Claude Code's, skills too); "!" runs a shell command in OpenCode. */
export function Composer({ value, onChange, onSend, onStop, busy, disabled, commands = [], children, note, attached = [], onAttach, onDetach, onPasteText }: {
  value: string; onChange: (v: string) => void; onSend: () => void; onStop: () => void; busy: boolean; disabled: boolean
  commands?: Command[]; children?: ReactNode
  /** A small line under the pickers, e.g. which account answered. */
  note?: ReactNode
  /** Files going with the next message: added with the clip button, by pasting or by dropping them on the box. */
  attached?: Attached[]; onAttach?: (files: File[]) => void; onDetach?: (index: number) => void
  /** A long text pasted: it becomes a file of the message instead of filling the box. */
  onPasteText?: (text: string) => void
}) {
  const [viewing, setViewing] = useState<number | null>(null)
  const closeView = useCallback(() => setViewing(null), [])
  const box = useRef<HTMLTextAreaElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)
  const ready = (value.trim() || attached.length) && !disabled
  const [active, setActive] = useState(0)
  const [closed, setClosed] = useState('')
  const matches = value === closed ? [] : matchCommands(value, commands)
  useEffect(() => setActive(0), [value])
  useEffect(() => { document.querySelector('.cmd-item[data-active="true"]')?.scrollIntoView?.({ block: 'nearest' }) }, [active])
  const pick = (c: Command) => { onChange(`/${c.name} `); box.current?.focus() }
  const dictation = useDictation(value, onChange)
  /** Sending ends the dictation: nothing heard later is written into the next message. */
  const send = () => { dictation.cancel(); onSend() }
  useEffect(() => {
    const el = box.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 240)}px`
  }, [value])
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (matches.length) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        setActive((active + (e.key === 'ArrowDown' ? 1 : matches.length - 1)) % matches.length)
        return
      }
      if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') { e.preventDefault(); pick(matches[active]); return }
      if (e.key === 'Escape') { e.preventDefault(); setClosed(value); return }
    }
    if (e.key === 'Escape' && dictation.listening) { e.preventDefault(); dictation.stop(); return }
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      if (ready) send()
    }
  }
  return (
    <div className={`chat-composer ${over ? 'chat-drop' : ''}`}
      onKeyDown={(e) => { if (e.key === 'Escape' && dictation.listening && !e.defaultPrevented) { e.preventDefault(); dictation.stop() } }}
      onDragOver={onAttach ? (e) => { if (e.dataTransfer?.types?.includes('Files')) { e.preventDefault(); setOver(true) } } : undefined}
      onDragLeave={() => setOver(false)}
      onDrop={onAttach ? (e) => { e.preventDefault(); setOver(false); if (e.dataTransfer.files.length) onAttach([...e.dataTransfer.files]) } : undefined}>
      {matches.length > 0 && (
        <div className="cmd-menu" role="listbox" aria-label="Commands">
          {matches.map((c, i) => (
            <button key={`${c.source}-${c.name}`} type="button" role="option" aria-selected={i === active} data-active={i === active}
              className="cmd-item" onMouseEnter={() => setActive(i)} onMouseDown={(e) => { e.preventDefault(); pick(c) }}>
              <span className="mono cmd-name">/{c.name}</span>
              <span className="cmd-desc truncate">{c.description}</span>
              {c.source !== 'command' && <span className="cmd-tag">{c.source === 'builtin' ? 'chat' : 'skill'}</span>}
            </button>
          ))}
        </div>
      )}
      {attached.length > 0 && (
        <ul className="chat-attached" aria-label="Attached files">
          {attached.map((f, i) => (
            <li key={`${f.name}-${i}`} className="chat-attach">
              {f.text !== undefined ? (
                <button type="button" className="chat-attach-open" aria-label="View pasted text" title={f.name} onClick={() => setViewing(i)}>
                  <Icon name="file" size={14} /><span className="truncate">Pasted text · {f.lines} line{f.lines === 1 ? '' : 's'}</span>
                </button>
              ) : (
                <>
                  {f.mime.startsWith('image/') ? <img src={`data:${f.mime};base64,${f.data}`} alt="" /> : <Icon name="file" size={14} />}
                  <span className="truncate">{f.name}</span>
                  <span className="muted">{sizeText(f.size)}</span>
                </>
              )}
              <button type="button" aria-label={`Remove ${f.name}`} onClick={() => onDetach?.(i)}><Icon name="x" size={12} /></button>
            </li>
          ))}
        </ul>
      )}
      <textarea ref={box} rows={1} aria-label="Message" placeholder="Ask anything..." title="Enter sends, Shift+Enter adds a line"
        value={value} onChange={(e) => { dictation.clearError(); onChange(e.target.value) }} onKeyDown={onKey} disabled={disabled}
        onPaste={onAttach || onPasteText ? (e) => {
          const files = [...(e.clipboardData?.files ?? [])]
          if (files.length && onAttach) { e.preventDefault(); onAttach(files); return }
          const pasted = e.clipboardData?.getData?.('text/plain') ?? ''
          if (onPasteText && longPaste(pasted)) { e.preventDefault(); onPasteText(pasted) }
        } : undefined} />
      <div className="chat-tools">
        {onAttach && (
          <>
            <button type="button" className="chat-clip" aria-label="Attach photos or files" title="Attach photos or files (or paste, or drop them here)"
              disabled={disabled} onClick={() => picker.current?.click()}><Icon name="clip" size={16} /></button>
            <input ref={picker} type="file" multiple hidden aria-hidden="true" tabIndex={-1}
              onChange={(e) => { if (e.target.files?.length) onAttach([...e.target.files]); e.target.value = '' }} />
          </>
        )}
        <div className="chat-picks">{children}</div>
        {dictation.supported && (
          <button type="button" className="chat-mic" aria-pressed={dictation.listening} disabled={disabled && !dictation.listening}
            aria-label={dictation.listening ? 'Stop dictation' : 'Dictate'} title={dictation.listening ? 'Stop dictation (Esc)' : 'Dictate with your voice'}
            onClick={dictation.toggle}><Icon name="mic" size={16} /></button>
        )}
        {busy
          ? <button type="button" className="chat-send chat-stop" aria-label="Stop" title="Stop" onClick={onStop}><Icon name="stop" size={14} fill="currentColor" strokeWidth={0} /></button>
          : <button type="button" className="chat-send" aria-label="Send" title="Send (Enter)" disabled={!ready} onClick={send}><Icon name="arrowUp" size={18} strokeWidth={2.2} /></button>}
      </div>
      {dictation.error && <p role="alert" className="chat-mic-error">{dictation.error}</p>}
      {note && <div className="chat-note">{note}</div>}
      {viewing !== null && attached[viewing]?.text !== undefined && (
        <Modal label="Pasted text" title="Pasted text" subtitle={`${attached[viewing].name} · ${attached[viewing].lines} lines`} onClose={closeView}
          footer={<button type="button" className="btn btn-danger" onClick={() => { onDetach?.(viewing); setViewing(null) }}><Icon name="trash" size={14} />Remove</button>}>
          <pre className="md-pre chat-preview-text">{attached[viewing].text}</pre>
        </Modal>
      )}
    </div>
  )
}

/** On a phone the open chat covers the whole screen, above the dashboard. */
function FullScreen({ on, children }: { on: boolean; children: ReactNode }) {
  useEffect(() => {
    if (!on) return
    const before = document.documentElement.style.overflow
    document.documentElement.style.overflow = 'hidden'
    return () => { document.documentElement.style.overflow = before }
  }, [on])
  return on ? createPortal(<div className="chat-fullscreen">{children}</div>, document.body) : <>{children}</>
}

/** Whether a folder is one of the allowed ones or inside one (the same test the runner and the server make). */
export function allowedFolder(folder: string, allowed: string[]): boolean {
  const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '')
  const windows = /^[a-z]:/i.test(folder)
  const f = windows ? norm(folder).toLowerCase() : norm(folder)
  return allowed.some((a) => { const d = windows ? norm(a).toLowerCase() : norm(a); return f === d || f.startsWith(`${d}/`) })
}

/** Where a new project session starts: a folder of the list, or another one (added to the allowed folders when it is outside them). */
function FolderForm({ folders, allowed, local, onPick }: { folders: string[]; allowed: string[]; local: boolean
  onPick: (folder: string, allow: boolean) => Promise<void> }) {
  const [path, setPath] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const other = path.trim().replace(/[\\/]+$/, '')
  const outside = !!other && !allowedFolder(other, allowed)
  const go = (folder: string, allow: boolean) => onPick(folder, allow).catch((e) => setProblem((e as Error).message))
  return (
    <div className="space-y-3">
      <ul className="folder-pick" aria-label="Choose a project">
        {folders.map((f) => (
          <li key={f}><button type="button" onClick={() => void go(f, false)}>
            <Icon name="folder" size={14} style={{ flex: 'none', opacity: 0.7 }} />
            <span className="min-w-0 flex-1"><span className="block truncate font-medium">{f.split(/[\\/]/).filter(Boolean).pop()}</span>
              <span className="muted mono block truncate text-xs">{f}</span></span>
          </button></li>
        ))}
      </ul>
      <form className="space-y-1.5" onSubmit={(e) => { e.preventDefault(); if (other && (!outside || local)) void go(other, outside) }}>
        <label className="text-sm font-medium" htmlFor="other-folder">Another folder</label>
        <div className="flex gap-2">
          <input id="other-folder" className="input mono flex-1" placeholder="/home/me/code/new-project" value={path} onChange={(e) => setPath(e.target.value)} />
          <button className="btn btn-primary" disabled={!other || (outside && !local)}>Start</button>
        </div>
        {outside && <p className="muted text-xs">{local ? 'It is outside your allowed folders: starting here adds it to them.' : 'It is outside your allowed folders, which can only be changed on the computer itself.'}</p>}
      </form>
      {problem && <p role="alert" className="text-xs" style={{ color: 'var(--bad)' }}>{problem}</p>}
    </div>
  )
}

/** Which of the person's own OpenCode providers the model list shows. A display choice: their config is not changed. */
function ProvidersForm({ providers, hidden, onSaved }: { providers: Models['providers']; hidden: string[]; onSaved: () => void }) {
  const [off, setOff] = useState<string[]>(hidden)
  const [problem, setProblem] = useState<string | null>(null)
  const save = () => api('/agents/hidden-providers', 'PUT', { providers: off }).then(onSaved, (e) => setProblem((e as Error).message))
  return (
    <div className="space-y-3">
      <p className="muted text-sm">This app's models are always listed. Untick a provider you do not want to pick in the chat; OpenCode itself keeps it.</p>
      <ul className="space-y-1.5">
        {providers.map((p) => (
          <li key={p.id}>
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <input type="checkbox" checked={!off.includes(p.id)} onChange={(e) => setOff((all) => (e.target.checked ? all.filter((x) => x !== p.id) : [...all, p.id]))} />
              <span className="font-medium">{p.name}</span>
              <span className="muted text-xs">{p.models.length} model{p.models.length === 1 ? '' : 's'} · {p.models.slice(0, 3).map((m) => m.name).join(', ')}{p.models.length > 3 ? '…' : ''}</span>
            </label>
          </li>
        ))}
      </ul>
      {problem && <p role="alert" className="text-xs" style={{ color: 'var(--bad)' }}>{problem}</p>}
      <div className="flex justify-end"><button className="btn btn-primary" onClick={() => void save()}>Save</button></div>
    </div>
  )
}

/** The sessions of one folder: open one, delete one. */
function SessionList({ items, active, label, onOpen, onDelete, empty, busy }: {
  items: Session[]; active: string | null; label: string; onOpen: (id: string) => void; onDelete: (s: Session) => void; empty: string | null
  busy: (s: Session) => boolean
}) {
  return (
    <ul className="chat-sessions" aria-label={label}>
      {items.map((s) => (
        <li key={s.id} className={s.id === active ? 'on' : ''}>
          <button className="chat-session" aria-current={s.id === active || undefined} onClick={() => onOpen(s.id)}>
            {busy(s) && <span className="dot-live" aria-label="working" />}
            <span className="truncate">{nameOf(s)}</span>
          </button>
          <button className="chat-delete" aria-label={`Delete ${nameOf(s)}`} title="Delete" onClick={() => onDelete(s)}><Icon name="trash" size={13} /></button>
        </li>
      ))}
      {items.length === 0 && empty && <li className="muted px-2 text-xs">{empty}</li>}
    </ul>
  )
}

// ------------------------------------------------------------------ the page
/** A session id of this client: OpenCode's start with ses_, Claude Code's are UUIDs. One of the other client (a list or
 *  an answer that arrived after switching) is never sent: the server would refuse it ("Bad session id"). */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const fitsClient = (id: string | null | undefined, client: Client) => Boolean(id) && (client === 'claude' ? UUID.test(id!) : id!.startsWith('ses_'))

/** The error of the session is already under the last reply: not said twice. */
function shownInThread(messages: Message[], error: string) {
  const last = messages[messages.length - 1]
  return Boolean(last?.info.error && errorText(last.info.error) === error)
}

export default function Agents() {
  const { data: settings, error, reload } = useLoad<AgentSettings>('/agents/settings', 15000)
  const wide = useWide()
  const memory = useMemo(recall, [])
  const [runners, setRunners] = useState<Runner[] | null>(null)
  const [runner, setRunner] = useState('')
  const [client, setClient] = useState<Client>(memory.client ?? 'opencode')
  const clientRef = useRef(client)
  clientRef.current = client
  const [dir, setDir] = useState(memory.dir?.[memory.client ?? 'opencode'] ?? '')
  const [commands, setCommands] = useState<Command[]>([])
  const [projects, setProjects] = useState<string[] | null>(null)   // null: not listed yet
  const [view, setView] = useState<'chats' | 'projects'>(memory.view ?? 'projects')
  const [expanded, setExpanded] = useState<string[]>(memory.expanded ?? [])
  const unfold = (f: string, on = true) => setExpanded((all) => (on ? [...new Set([...all, f])] : all.filter((x) => x !== f)))
  const hiddenRef = useRef<string[]>([])
  hiddenRef.current = settings?.hidden_providers ?? []
  const fresh = useRef(false)          // a new conversation: it starts on the first model of the list
  const pending = useRef<string | null>(null)   // a session of another folder, opened once that folder is loaded
  const [byDir, setByDir] = useState<Record<string, Session[]>>({})
  const [chat, setChat] = useState<ChatState>(emptyChat())
  const [open, setOpen] = useState(false)          // a chat is shown (phones: on the whole screen)
  const [agents, setAgents] = useState<Agent[]>([])
  const [models, setModels] = useState<Models | null>(null)
  const [agent, setAgent] = useState('')
  const [model, setModel] = useState('')
  const [mode, setMode] = useState<Mode>('ask')
  const [effort, setEffort] = useState('')
  const [usedEffort, setUsedEffort] = useState<{ session: string; effort?: string } | null>(null)   // what OpenCode says a session used last
  const [text, setText] = useState('')
  const [message, setMessage] = useState<string | null>(null)
  const [dialog, setDialog] = useState<'access' | 'help' | 'providers' | 'folder' | null>(null)
  const [attached, setAttached] = useState<Attached[]>([])
  const [added, setAdded] = useState<string[]>([])   // folders picked for a new session, listed before their first message
  const [folded, setFolded] = useState(() => localStorage.getItem('och-chat-folded') === '1')
  const fold = (v: boolean) => { setFolded(v); localStorage.setItem('och-chat-folded', v ? '1' : '0') }
  const scroller = useRef<HTMLDivElement>(null)
  const stick = useRef(true)            // the thread follows new output only while the person is at its end
  const landed = useRef<string | null>(null)   // the session the thread has been placed for (bottom or where it was left)
  const positions = useRef(new Map<string, number>())   // where each session was left in this visit (-1: at the end)
  const [away, setAway] = useState(false)
  const [live, setLive] = useState<Record<string, boolean>>({})   // busy or not, as the events say (fresher than the lists)
  const dirOf = useRef<Record<string, string>>({})   // the folder of each session seen
  const [modelsLoading, setModelsLoading] = useState(false)
  const loadingTimer = useRef<ReturnType<typeof setTimeout>>()
  const [preview, setPreview] = useState<FileRef | null>(null)
  const closePreview = useCallback(() => setPreview(null), [])
  const pastes = useRef(0)
  const titled = useRef(new Set<string>())
  const restored = useRef(new Set<string>())

  const blocked = !!settings && settings.from_remote && !settings.remote
  const list = runners ?? settings?.runners ?? []
  useEffect(() => { if (!list.some((r) => r.id === runner)) setRunner(list[0]?.id ?? '') }, [list, runner])
  const current = list.find((r) => r.id === runner)
  const hasClaude = Boolean(current?.versions.claude)
  useEffect(() => { if (client === 'claude' && current && !hasClaude) setClient('opencode') }, [client, current, hasClaude])
  const ready = !!current && (client === 'claude' || current.server)
  const base = `/agents/${runner}`
  const fail = (e: unknown) => setMessage(`✕ ${(e as Error).message}`)
  const where = useCallback((extra = '') => `?directory=${enc(dir)}&client=${client}${extra}`, [dir, client])

  const chatsDir = current?.chats ?? ''
  // The settings are asked again every 15 s: compared by value, so the lists are not asked again each time.
  const allowedKey = (settings?.allowed_dirs ?? []).join('\n')
  const allowedDirs = useMemo(() => (allowedKey ? allowedKey.split('\n') : []), [allowedKey])
  const folders = useMemo(() => [...new Set([...allowedDirs, ...(projects ?? []), ...added])].filter((f) => f !== chatsDir),
    [allowedDirs, projects, chatsDir, added])
  const bypassOk = !settings?.from_remote || !!settings?.remote_bypass
  /** A mode that may be chosen here, or ask (bypass through Remote without its switch, plan in OpenCode). */
  const allowedMode = useCallback((m: Mode | undefined, c: Client = client): Mode => (m && modesFor(c, bypassOk).includes(m) ? m : 'ask'),
    [client, bypassOk])
  /** Every new session starts in Ask; a mode chosen for a session lasts until logging out or the app restarts. */
  const startMode = useCallback((_c: Client = client): Mode => 'ask', [client])   // eslint-disable-line @typescript-eslint/no-unused-vars
  /** No session open: nothing of the one before (its mode above all) goes on to the next new session. */
  const clearChat = (c: Client = client) => { setChat(emptyChat()); setMode(startMode(c)) }
  const sessions = byDir[dir] ?? []
  const setSessions = (change: (all: Session[]) => Session[]) => setByDir((m) => ({ ...m, [dir]: change(m[dir] ?? []) }))
  // General conversations use the runner's own folder; projects use one of the allowed folders.
  useEffect(() => {
    if (view === 'chats') { if (chatsDir && dir !== chatsDir) setDir(chatsDir); return }
    // The runner's projects come a moment later: the remembered folder may be one of them, so it is not dropped before.
    if (!current || (current.server && projects === null) || !folders.length || folders.includes(dir)) return
    const saved = recall().dir?.[client]
    setDir(saved && folders.includes(saved) ? saved : folders[0])
  }, [folders, dir, client, view, chatsDir, current, projects])
  const seeded = useRef(memory.expanded !== undefined)
  useEffect(() => {   // nothing remembered yet: the folder in use starts unfolded
    if (seeded.current || view !== 'projects' || !dir || !folders.includes(dir)) return
    seeded.current = true
    unfold(dir)
  }, [view, dir, folders])
  useEffect(() => { remember((m) => ({ ...m, view, expanded })) }, [view, expanded])

  // What the page remembers in this browser, so leaving the chat and coming back finds it as it was.
  useEffect(() => { if (dir && dir !== chatsDir) remember((m) => ({ ...m, client, dir: { ...m.dir, [client]: dir } })) }, [client, dir, chatsDir])
  useEffect(() => {
    if (!dir) return
    const key = `${client}|${dir}`
    remember((m) => ({ ...m, open, session: chat.session ? { ...m.session, [key]: chat.session } : m.session }))
  }, [chat.session, open, client, dir])
  useEffect(() => { if (models) remember((m) => ({ ...m, model: { ...m.model, [client]: model } })) }, [model, client, models])
  useEffect(() => { if (agents.length) remember((m) => ({ ...m, agent: { ...m.agent, [client]: agent } })) }, [agent, client, agents])
  const switchClient = (c: Client) => {
    if (c === client) return
    setClient(c)
    setByDir({})   // the other client's sessions are not shown, nor opened, while this one's load
    clearChat(c)
    setOpen(false)
    const saved = recall().dir?.[c]
    if (view === 'projects' && saved && folders.includes(saved)) setDir(saved)
  }
  const switchView = (v: 'chats' | 'projects') => {
    if (v === view) return
    setView(v)
    clearChat()
    setOpen(false)
    if (v === 'projects') { const saved = recall().dir?.[client]; setDir(saved && folders.includes(saved) ? saved : folders[0] ?? '') }
  }

  useEffect(() => {
    setProjects(null)
    if (!runner || !current?.server) return
    api<{ worktree: string }[]>(`${base}/projects`).then((p) => setProjects(p.map((x) => x.worktree)), () => setProjects([]))
  }, [runner, base, current?.server])

  // The open folder's sessions, and in the projects view those of every unfolded project too.
  const shown = useMemo(() => [...new Set([dir, ...(view === 'projects' ? expanded.filter((f) => folders.includes(f)) : [])])].filter(Boolean),
    [dir, view, expanded, folders])
  /** Every list shown, or only those of some folders (an event said something changed there). */
  const loadSessions = useCallback(async (only?: string[]) => {
    if (!runner || !ready) { setByDir({}); return }
    const dirs = only ? shown.filter((d) => only.includes(d)) : shown
    if (!dirs.length) return
    try {
      const lists = await Promise.all(dirs.map((d) => api<Session[]>(`${base}/sessions?directory=${enc(d)}&client=${client}`)))
      if (clientRef.current !== client) return   // switched meanwhile: these are the other client's
      lists.forEach((l, i) => { if (Array.isArray(l)) for (const x of l) dirOf.current[x.id] = dirs[i] })
      const fresh = Object.fromEntries(dirs.map((d, i) => [d, Array.isArray(lists[i]) ? lists[i] : []]))
      setByDir((m) => (only ? { ...m, ...fresh } : fresh))
    } catch (e) { fail(e) }
  }, [runner, base, ready, shown, client])
  const loadRef = useRef(loadSessions)
  loadRef.current = loadSessions
  useEffect(() => { void loadSessions() }, [loadSessions])

  useEffect(() => {
    if (!runner || !dir || !ready) return
    setAgent('')
    setModel('')
    setModels(null)
    const saved = recall()
    api<Agent[]>(`${base}/agents${where()}`).then((a) => {
      setAgents(a)
      const keep = saved.agent?.[client]
      setAgent(keep !== undefined && (keep === '' ? client === 'claude' : a.some((x) => x.name === keep)) ? keep : client === 'opencode' ? a[0]?.name ?? '' : '')
    }, () => setAgents([]))
    api<Models>(`${base}/models${where()}`).then((m) => {
      setModels(m)
      setModel(fresh.current ? firstModel(modelGroups(m, client, hiddenRef.current)) : keepModel(m, client, saved.model?.[client], hiddenRef.current))
    }, () => setModels(null))
    api<Command[]>(`${base}/commands${where()}`).then((c) => setCommands(Array.isArray(c) ? c : []), () => setCommands([]))
  }, [runner, dir, base, ready, client, where])

  // Back to this tab (accounts or models changed elsewhere): the model list is asked again, the choice kept.
  useEffect(() => {
    const again = () => {
      if (document.visibilityState !== 'visible' || !runner || !dir || !ready) return
      api<Models>(`${base}/models${where()}`).then(setModels, () => {})
    }
    document.addEventListener('visibilitychange', again)
    window.addEventListener('focus', again)
    return () => { document.removeEventListener('visibilitychange', again); window.removeEventListener('focus', again) }
  }, [runner, dir, base, ready, where])

  const modeRef = useRef<{ session: string | null; mode: Mode }>({ session: null, mode: 'ask' })
  modeRef.current = { session: chat.session, mode }
  const openSession = useCallback(async (id: string | null, show = true) => {
    if (id && !fitsClient(id, client)) return
    if (id) fresh.current = false
    landed.current = null
    setChat(emptyChat(id))
    setOpen(show)
    const s = sessions.find((x) => x.id === id)
    // The session's own mode (the runner keeps it); the same session opened again keeps the one in use.
    setMode(allowedMode(s?.mode ?? (id && id === modeRef.current.session ? modeRef.current.mode : 'ask')))
    if (!id) return
    try {
      // The requests waiting never hide the conversation: if OpenCode cannot list them, the messages still show.
      const [messages, pending] = await Promise.all([api<Message[]>(`${base}/sessions/${id}/messages${where()}`),
        api<Permission[]>(`${base}/permissions${where()}`).catch(() => null)])
      setChat((c) => (c.session === id ? { ...c, messages, busy: s?.status === 'busy',
        permissions: Array.isArray(pending) ? pending.filter((p) => p.sessionID === id) : [] } : c))
      setUsedEffort({ session: id, effort: lastEffort(messages) })
      const used = client === 'opencode' ? lastModel(messages) : null   // the session goes on with the model it used last
      if (used && modelGroups(models, client, hiddenRef.current).some((g) => g.items.some((i) => i.value === used))) setModel(used)
    } catch (e) { fail(e) }
  }, [base, where, sessions, client, models, allowedMode])

  // Coming back to the chat: the session that was open in this folder opens again.
  useEffect(() => {
    const key = `${client}|${dir}`
    if (!dir || !sessions.length || restored.current.has(key)) return
    restored.current.add(key)
    const saved = recall()
    const id = saved.session?.[key]
    if (id && !chat.session && sessions.some((s) => s.id === id)) void openSession(id, wide || !!saved.open)
  }, [sessions, client, dir, chat.session, openSession, wide])

  // A session picked in another project's group: open it once that folder is the open one and its list is in.
  useEffect(() => {
    const id = pending.current
    if (id && sessions.some((s) => s.id === id)) { pending.current = null; void openSession(id) }
  }, [sessions, openSession])

  /** Opens a session of any folder of the list (the projects view shows several). */
  const openIn = (folder: string, id: string) => {
    if (folder === dir) { void openSession(id); return }
    restored.current.add(`${client}|${folder}`)
    pending.current = id
    clearChat()
    setDir(folder)
  }

  /** The open session asked again without blanking it (the stream reconnected, or the runner says to): it is replaced
   *  when the answer comes. */
  const again = useRef<string | null>(null)   // asked again while busy: once more when that turn ends
  const idles = useRef<Record<string, number>>({})   // turns ended per session, as the events said
  const modeChanges = useRef(0)                        // modes chosen by the person in this visit
  const refreshOpen = useCallback(async () => {
    setLive({})
    const id = chat.session
    if (!id || !dir || !fitsClient(id, client)) { void loadSessions(); return }
    const idled = idles.current[id] ?? 0
    const changed = modeChanges.current
    try {
      const [messages, pending, listed] = await Promise.all([api<Message[]>(`${base}/sessions/${id}/messages${where()}`),
        api<Permission[]>(`${base}/permissions${where()}`).catch(() => null), api<Session[]>(`${base}/sessions${where()}`)])
      // Whatever happened while the answer was on its way wins over it: a turn that ended, a mode just chosen.
      const ended = (idles.current[id] ?? 0) !== idled
      const chosen = modeChanges.current !== changed
      const fixed = (l: Session[]) => l.map((x) => (x.id !== id ? x : {
        ...x, ...(ended ? { status: 'idle' } : {}), ...(chosen ? { mode: modeRef.current.mode } : {}) }))
      if (Array.isArray(listed)) setByDir((m) => ({ ...m, [dir]: fixed(listed) }))
      if (ended) setLive((m) => ({ ...m, [id]: false }))
      const s = Array.isArray(listed) ? listed.find((x) => x.id === id) : undefined
      setChat((c) => {
        if (c.session !== id) return c
        // A refetch alone never makes the chat busy (the busy event does), and a turn ended meanwhile stays ended.
        const busy = !ended && c.busy && (s ? s.status === 'busy' : true)
        // Mid-reply the answer may be behind what streamed meanwhile: the newer of each message is kept.
        const next = !Array.isArray(messages) ? c.messages : busy || c.busy ? mergeMessages(messages, c.messages) : messages
        again.current = busy ? id : null
        return { ...c, messages: next, busy, permissions: Array.isArray(pending) ? pending.filter((p) => p.sessionID === id) : c.permissions }
      })
      if (s?.mode && !chosen && modeRef.current.session === id) setMode(allowedMode(s.mode))   // only if that session is still the open one
    } catch (e) { fail(e) }
  }, [chat.session, dir, base, where, loadSessions, allowedMode, client])

  const startLoading = () => {
    setModelsLoading(true)
    clearTimeout(loadingTimer.current)
    loadingTimer.current = setTimeout(() => setModelsLoading(false), 60000)   // never stuck if "ready" is lost
  }
  const stopLoading = () => { clearTimeout(loadingTimer.current); setModelsLoading(false) }
  useEffect(() => () => clearTimeout(loadingTimer.current), [])
  /** The models again once the runner has them: the choice kept while it is still listed. */
  const refetchModels = () => {
    if (!runner || !dir || !ready) { stopLoading(); return }
    api<Models>(`${base}/models${where()}`).then((m) => { setModels(m); setModel((cur) => keepModel(m, client, cur, hiddenRef.current)) }, () => {})
      .finally(stopLoading)
  }
  // OpenCode restarting (after having been up): the chat waits for it the same way.
  const serverSeen = useRef<Record<string, boolean>>({})
  useEffect(() => {
    if (!current || client !== 'opencode') return
    if (current.server) { if (serverSeen.current[current.id]) stopLoading(); serverSeen.current[current.id] = true }
    else if (serverSeen.current[current.id]) startLoading()
  }, [current?.id, current?.server, client])   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => stopLoading(), [runner, client])   // eslint-disable-line react-hooks/exhaustive-deps

  const refreshTimer = useRef<ReturnType<typeof setTimeout>>()
  const queued = useRef(new Set<string>())
  useEffect(() => () => clearTimeout(refreshTimer.current), [])
  useAgentStream((from, ev) => {
    if (from !== runner) return
    setChat((c) => applyEvent(c, ev))
    if (!ev.type.startsWith('session.')) return
    const p = ev.properties ?? {}
    const id: string | undefined = p.sessionID ?? p.info?.id
    if (id && typeof p.info?.directory === 'string') dirOf.current[id] = p.info.directory
    if (id && (ev.type === 'session.idle' || ev.type === 'session.error')) idles.current[id] = (idles.current[id] ?? 0) + 1
    if (ev.type === 'session.idle' && id && again.current === id) { again.current = null; void refreshOpen() }
    if (id && (ev.type === 'session.status' || ev.type === 'session.idle' || ev.type === 'session.error')) {
      const on = ev.type === 'session.status' && (p.status?.type === 'busy' || p.status?.type === 'retry')
      setLive((m) => (m[id] === on ? m : { ...m, [id]: on }))
    }
    if (ev.type === 'session.status' || ev.type === 'session.diff') return   // the busy mark comes from the event itself
    // Titles and new sessions: only the folder concerned, at most every 1.5 s.
    const folder = (id && dirOf.current[id]) || dir
    queued.current.add(shown.includes(folder) ? folder : dir)
    clearTimeout(refreshTimer.current)
    refreshTimer.current = setTimeout(() => { const only = [...queued.current]; queued.current.clear(); void loadRef.current(only) }, 1500)
  }, setRunners, () => void refreshOpen(), (e) => {
    if (e.runner !== runner || e.client !== client) return
    if (e.state === 'reloading') startLoading()
    else refetchModels()
  }, !!settings && !blocked)

  // Free scroll: new output is followed only while the person is at the end (within 80 px); otherwise a button jumps there.
  // A session lands at its end, or where it was left earlier in this visit.
  const onScroll = () => {
    const el = scroller.current
    if (!el) return
    const end = el.scrollHeight - el.scrollTop - el.clientHeight < 80
    stick.current = end
    setAway(!end)
    if (chat.session && landed.current === chat.session) positions.current.set(chat.session, end ? -1 : el.scrollTop)
  }
  const jump = () => {
    const el = scroller.current
    if (!el) return
    el.scrollTop = el.scrollHeight
    stick.current = true
    setAway(false)
  }
  useLayoutEffect(() => {
    const el = scroller.current
    if (!el) return
    const id = chat.session
    if (landed.current !== id) {
      if (!chat.messages.length) { stick.current = true; setAway(false); return }   // still loading
      landed.current = id
      const saved = id ? positions.current.get(id) : undefined
      if (saved !== undefined && saved >= 0) { el.scrollTop = saved; stick.current = false; setAway(true); return }
      stick.current = true
      setAway(false)
    }
    if (stick.current) el.scrollTop = el.scrollHeight
  }, [chat.session, chat.messages, chat.permissions.length, chat.busy, open, wide])
  const turns = useMemo(() => turnsOf(chat.messages), [chat.messages])
  const isBusy = (s: Session) => (s.id in live ? live[s.id] : s.status === 'busy')

  // The effort levels of the model chosen: the session's own level, else the one used last with this model, else its default.
  const efforts = useMemo(() => effortsOf(models, client, model), [models, client, model])
  const effortKey = efforts.join(',')
  const sessionUsed = usedEffort && usedEffort.session === chat.session ? usedEffort.effort : undefined
  useLayoutEffect(() => {   // before the chip is drawn: never a flash of "Default"
    const saved = recall()
    setEffort(chooseEffort(efforts, chat.session ? saved.sessionEffort?.[chat.session] : undefined, sessionUsed, saved.effort?.[`${client}|${model}`]))
  }, [client, model, effortKey, chat.session, sessionUsed])   // eslint-disable-line react-hooks/exhaustive-deps

  // Autoswitch picks the account and model per request: after each turn, which one answered (Settings > Autoswitch).
  const [via, setVia] = useState<string | null>(null)
  const autoswitch = model.startsWith(`${AUTOSWITCH_PROVIDER}/`) || model === 'och-autoswitch'
  useEffect(() => {
    if (!autoswitch || chat.busy) { if (!autoswitch) setVia(null); return }
    let gone = false
    api<{ label: string }[]>(`/autoswitch/recent?client=${client === 'claude' ? 'claude-code' : 'opencode'}`)
      .then((r) => { if (!gone && Array.isArray(r) && r.length) setVia(r[r.length - 1].label) })
      .catch(() => {})
    return () => { gone = true }
  }, [autoswitch, chat.busy, chat.session, client])

  /** Names a session after what its first message asks, unless the app already named it. */
  async function nameSession(id: string, first: string) {
    const s = sessions.find((x) => x.id === id)
    if (titled.current.has(id) || (s && !placeholderTitle(s.title))) return
    const title = titleFrom(first)
    if (placeholderTitle(title) || title === 'New session') return   // "hola" says nothing: the next message names it
    titled.current.add(id)
    setSessions((all) => all.map((x) => (x.id === id ? { ...x, title } : x)))
    await api(`${base}/sessions/${id}`, 'PATCH', { directory: dir, client, title }).catch(() => undefined)
  }

  /** A new conversation always starts on the first model of the list (Autoswitch when it is on). */
  function newSession(folder = dir) {
    fresh.current = true
    if (folder !== dir) { restored.current.add(`${client}|${folder}`); setDir(folder); unfold(folder) }
    setChat(emptyChat(null))
    setMode(startMode())
    setText('')
    setOpen(true)
    setModel(firstModel(modelGroups(models, client, hiddenRef.current)))
  }

  const known = useMemo(() => [...builtins(client), ...commands.filter((c) => !builtins(client).some((b) => b.name === c.name))], [client, commands])

  async function attach(files: File[]) {
    try { add(await Promise.all(files.map(readFile))) } catch (e) { fail(e) }
  }
  /** Files for the next message (also a long paste), within the limits of one message. */
  function add(read: Attached[]) {
    setAttached((all) => {
      const next = [...all, ...read].slice(0, 8)
      if (next.reduce((n, f) => n + f.size, 0) > MAX_ATTACHED) { fail(new Error('The files of one message can be 6 MB in all.')); return all }
      if (all.length + read.length > 8) fail(new Error('Up to 8 files per message.'))
      return next
    })
  }

  /** Downloads a file of the open folder (or one attached in the chat) to this device. */
  const download = useCallback((path: string) => {
    if (!runner || !dir) return
    void saveFile(`${base}/file?directory=${enc(dir)}&path=${enc(path)}`, path.split(/[\\/]/).pop() || 'file').catch(fail)
  }, [runner, dir, base])   // eslint-disable-line react-hooks/exhaustive-deps
  /** A file of the open folder for the preview, sent as a harmless type (`inline=1`). */
  const loadFile = useCallback((path: string) => request(`${base}/file?directory=${enc(dir)}&path=${enc(path)}&inline=1`).then((r) => r.blob()), [base, dir])
  const downloadShown = () => {
    if (!preview) return
    if (preview.data) saveBlob(preview.data, preview.name)
    else if (preview.path) download(preview.path)
  }

  async function send() {
    const body = text.trim()
    const files = attached
    if ((!body && !files.length) || !runner || !dir || modelsLoading) return
    stick.current = true   // what is sent, and the reply, come into view
    setAway(false)
    const input: ReturnType<typeof parseInput> = files.length ? { kind: 'text' } : parseInput(body, known, client)
    if (input.kind === 'command' && input.command.source === 'builtin' && input.command.name === 'new') { newSession(); return }
    try {
      let id = chat.session
      if (input.kind === 'command' && input.command.source === 'builtin' && !id) throw new Error(`/${input.command.name} needs an open session.`)
      const level = efforts.length && effort ? { effort } : {}
      if (!id) {
        id = (await api<{ id: string }>(`${base}/sessions`, 'POST', { directory: dir, client })).id
        if (efforts.length) rememberEffort(client, model, effort, id)   // the new session keeps the level it started with
        setChat(emptyChat(id))
      }
      const [provider, ...rest] = model.split('/')
      const pick = client === 'claude' ? { model: model || undefined } : model ? { provider, model: rest.join('/') } : {}
      const turn = { directory: dir, client, agent: agent || undefined, ...pick, ...level }
      setText('')
      if (input.kind === 'shell') {
        setChat((c) => ({ ...c, busy: true, error: null }))
        await api(`${base}/sessions/${id}/shell`, 'POST', { ...turn, text: input.command })
      } else if (input.kind === 'command' && input.command.source === 'builtin') {
        const name = input.command.name
        if (name === 'compact') {
          setChat((c) => ({ ...c, busy: true, error: null }))
          await api(`${base}/sessions/${id}/compact`, 'POST', { directory: dir, client, ...pick, ...level })
        } else {
          await api(`${base}/sessions/${id}/undo`, 'POST', { directory: dir, client, redo: name === 'redo' })
          await openSession(id)
        }
      } else if (input.kind === 'command') {
        setChat((c) => ({ ...c, busy: true, error: null }))
        await api(`${base}/sessions/${id}/command`, 'POST', { ...turn, mode, command: input.command.name, arguments: input.args })
        await nameSession(id, input.args || input.command.description || input.command.name)
      } else {
        setChat((c) => ({ ...c, busy: true, error: null }))
        setAttached([])
        await api(`${base}/sessions/${id}/prompt`, 'POST', { ...turn, text: body, mode, ...(files.length ? { files: files.map(({ name, mime, data }) => ({ name, mime, data })) } : {}) })
        await nameSession(id, body || files[0].name)   // only while the session still has a placeholder name
      }
      void loadSessions()
    } catch (e) { setChat((c) => ({ ...c, busy: false })); fail(e) }
  }

  async function changeMode(next: Mode) {
    modeChanges.current += 1
    setMode(next)
    if (!chat.session) return
    const id = chat.session
    setByDir((all) => Object.fromEntries(Object.entries(all).map(([d, l]) => [d, l.map((x) => (x.id === id ? { ...x, mode: next } : x))])))
    try { await api(`${base}/sessions/${chat.session}`, 'PATCH', { directory: dir, client, mode: next }) } catch (e) { fail(e) }
  }

  async function remove(s: Session) {
    const what = client === 'claude' ? 'It leaves this list. Claude Code keeps its own copy.' : 'It is deleted from OpenCode too, with all its messages.'
    if (!(await ask({ title: `Delete “${nameOf(s)}”?`, message: what, confirm: 'Delete', danger: true }))) return
    try {
      await api(`${base}/sessions/${s.id}?directory=${enc(s.directory || dir)}&client=${client}`, 'DELETE')
      if (chat.session === s.id) { clearChat(); setOpen(false) }
      remember((m) => { const session = { ...m.session }; if (session[`${client}|${dir}`] === s.id) delete session[`${client}|${dir}`]; return { ...m, session } })
      await loadSessions()
    } catch (e) { fail(e) }
  }

  const restart = async () => {
    const name = CLIENT_LABEL[client]
    if (!(await ask({ title: `Restart ${name}?`, message: 'It reads your accounts, models and Store again. Turns that are running in this chat stop.', confirm: 'Restart' }))) return
    api(`${base}/reload`, 'POST', { client }).then(() => {
      setMessage(`${name} is restarting. It reads your accounts, models and Store again.`)
      // Its turns stop: nothing of this app shows as working any more (the lists say it again once they are in).
      setChat((c) => ({ ...c, busy: false, permissions: client === 'claude' ? [] : c.permissions }))
      setLive((m) => ({ ...m, ...Object.fromEntries(Object.values(byDir).flat().map((x) => [x.id, false])) }))
      void loadSessions()
    }, fail)
  }
  const stop = () => chat.session && api(`${base}/sessions/${chat.session}/abort`, 'POST', { directory: dir, client }).catch(fail)
  const reply = (p: Permission, r: 'once' | 'always' | 'reject') => api(`${base}/permissions/${p.id}`, 'POST', { directory: dir, client, reply: r })
    .then(() => setChat((c) => ({ ...c, permissions: c.permissions.filter((x) => x.id !== p.id) })), fail)

  const modelOptions = modelGroups(models, client, hiddenRef.current)
  const effortOptions: PickGroup[] = [{ label: '', items: effortChoices(efforts).map((e) => ({ value: e, label: effortLabel(e), hint: EFFORT_HINT[e] })) }]
  const changeEffort = (next: string) => { setEffort(next); rememberEffort(client, model, next, chat.session) }
  const agentOptions: PickGroup[] = [{ label: '', items: [...(client === 'claude' ? [{ value: '', label: 'Default agent' }] : []),
    ...agents.map((a) => ({ value: a.name, label: a.name, hint: a.description ? a.description.split(/[.\n]/)[0].slice(0, 80) : undefined }))] }]
  const modeOptions: PickGroup[] = [{ label: '', items: modesFor(client, bypassOk).map((m) => ({ value: m, label: MODE_LABEL[m], hint: MODE_HINT[m] })) }]
  const modelShown = modelOptions.flatMap((g) => g.items).find((i) => i.value === model)
  const hiddenKey = (settings?.hidden_providers ?? []).join('|')
  useEffect(() => {   // a provider just left out of the list: its model is not kept chosen
    if (models && model && !modelShown) setModel(firstModel(modelOptions))
  }, [hiddenKey])   // eslint-disable-line react-hooks/exhaustive-deps
  const open1 = sessions.find((s) => s.id === chat.session)
  const title = open1 ? nameOf(open1) : 'New session'

  // -------------------------------------------------- what is drawn
  if (!settings) return <div className="chat-page"><ErrorBox error={error} /></div>
  const notice = (icon: 'power' | 'lock', body: ReactNode) => (
    <div className="chat-empty card"><span className="icon-btn h-10 w-10"><Icon name={icon} /></span><div>{body}</div></div>
  )

  const sidebar = (
    <aside className="chat-side card" aria-label="Sessions">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-lg font-semibold">Chat</h1>
        <div className="flex gap-1">
          {wide && <button className="icon-btn h-8 w-8" aria-label="Hide sessions" title="Hide sessions" onClick={() => fold(true)}><Icon name="sidebar" size={15} /></button>}
          {!settings.from_remote && <button className="icon-btn h-8 w-8" aria-label="Access settings" title="Access" onClick={() => setDialog('access')}><Icon name="settings" size={15} /></button>}
          <button className="icon-btn h-8 w-8" aria-label="Help" title="Help" onClick={() => setDialog('help')}><Icon name="info" size={15} /></button>
        </div>
      </div>
      {hasClaude && (
        <div className="chat-switch" role="tablist" aria-label="App">
          {(['opencode', 'claude'] as Client[]).map((c) => (
            <button key={c} role="tab" aria-selected={client === c} className={client === c ? 'on' : ''}
              onClick={() => switchClient(c)}>{CLIENT_LABEL[c]}</button>
          ))}
        </div>
      )}
      {list.length > 1 && <Select label="Computer" value={runner} onChange={setRunner}
        options={list.map((r) => ({ value: r.id, label: `${MACHINE[r.machine] ?? r.machine}` }))} />}
      <div className="flex items-center justify-between gap-2">
      <div className="chat-views" role="tablist" aria-label="Conversations">
        <button role="tab" aria-selected={view === 'chats'} aria-label="Chats" title="General conversations, not about a project"
          className={view === 'chats' ? 'on' : ''} onClick={() => switchView('chats')}><Icon name="chat" size={15} /></button>
        <button role="tab" aria-selected={view === 'projects'} aria-label="Projects" title="Sessions of your projects, by folder"
          className={view === 'projects' ? 'on' : ''} onClick={() => switchView('projects')}><Icon name="code" size={15} /></button>
      </div>
        <button className="btn btn-primary btn-sm" onClick={() => (view === 'projects' ? setDialog('folder') : newSession())} disabled={!ready || !dir}
          aria-label={view === 'chats' ? 'New chat' : 'New session'} title={view === 'chats' ? 'New chat' : 'New session'}>
          <Icon name="plus" size={13} />New</button>
      </div>
      {current && client === 'opencode' && !current.server && <p className="muted text-xs">OpenCode is starting on {MACHINE[current.machine] ?? current.machine}…</p>}
      {view === 'chats' ? (
        <>
          {current && !chatsDir && <p className="muted text-xs">Update the runner for general chats: <code>och runner stop</code>, then <code>och runner start</code>.</p>}
          <SessionList items={sessions} active={chat.session} label="Session list" onOpen={(id) => void openSession(id)} onDelete={(x) => void remove(x)} busy={isBusy}
            empty={ready && chatsDir ? 'No chats yet. Ask anything: it is not about a project.' : null} />
        </>
      ) : (
        <ul className="chat-projects" aria-label="Projects">
          {folders.map((f) => {
            const unfolded = expanded.includes(f)
            const name = short(f).split(/[\\/]/).filter(Boolean).pop() || f
            const working = (byDir[f] ?? []).some(isBusy) || Object.entries(live).some(([id, on]) => on && dirOf.current[id] === f)
            return (
              <li key={f} className={f === dir ? 'here' : ''}>
                <div className="chat-project">
                  <button className="chat-project-name" aria-expanded={unfolded} title={f} onClick={() => unfold(f, !unfolded)}>
                    <Icon name={unfolded ? 'down' : 'right'} size={12} />
                    <Icon name="folder" size={13} style={{ opacity: 0.7, flex: 'none' }} />
                    <span className="truncate">{name}</span>
                    {working && <span className="dot-live" aria-label="working" />}
                  </button>
                  <button className="chat-project-new" aria-label={`New session in ${name}`} title="New session" disabled={!ready} onClick={() => newSession(f)}><Icon name="plus" size={13} /></button>
                </div>
                {unfolded && (
                  <SessionList items={byDir[f] ?? []} active={chat.session} label={f === dir ? 'Session list' : `Sessions of ${name}`}
                    onOpen={(id) => openIn(f, id)} onDelete={(x) => void remove(x)} busy={isBusy} empty={ready && byDir[f] ? 'No sessions yet.' : null} />
                )}
              </li>
            )
          })}
          {!folders.length && <li className="muted px-2 text-xs">No project folders yet: add one in Access (the gear).</li>}
        </ul>
      )}
      {current && (client === 'opencode' || hasClaude) && (
        <button className="btn btn-ghost btn-sm justify-start" onClick={() => void restart()} disabled={client === 'opencode' && !current.server}
          title={`Restart this computer's ${CLIENT_LABEL[client]} so it reads new accounts, models or Store items`}><Icon name="refresh" size={12} />Restart {CLIENT_LABEL[client]}</button>
      )}
    </aside>
  )

  const thread = (
    <ChatFiles.Provider value={runner && dir ? setPreview : null}>
    <section className="chat-main card" aria-label="Chat">
      <header className="chat-head">
        {!wide && <button className="icon-btn h-9 w-9" aria-label="Back to sessions" onClick={() => setOpen(false)}><Icon name="back" size={16} /></button>}
        {wide && folded && <button className="icon-btn h-9 w-9" aria-label="Show sessions" title="Show sessions" onClick={() => fold(false)}><Icon name="sidebar" size={16} /></button>}
        <div className="min-w-0 flex-1">
          <div className="truncate font-semibold">{title}</div>
          <div className="muted mono truncate text-[11px]">{CLIENT_LABEL[client]} · {view === 'chats' ? 'General chat' : short(dir)}</div>
        </div>
      </header>
      <div className="chat-scroll-wrap">
      <div className="chat-scroll" ref={scroller} onScroll={onScroll} aria-live="polite">
        <div className="chat-column">
          {turns.map((t, i) => <TurnView key={t.key} turn={t} live={chat.busy && !t.user && i === turns.length - 1} />)}
          {chat.permissions.map((p) => <PermissionCard key={p.id} permission={p} remote={settings.from_remote} onReply={(r) => void reply(p, r)} />)}
          {chat.error && !shownInThread(chat.messages, chat.error) && <div role="alert" className="text-sm" style={{ color: 'var(--bad)' }}>{chat.error}</div>}
          {chat.busy && <div className="muted flex items-center gap-2 text-xs"><span className="dot-live" />Working…</div>}
          {!chat.messages.length && !chat.busy && (
            <div className="chat-hello">
              <Icon name="chat" size={28} />
              <p>{chat.session ? 'Continue this session.' : view === 'chats' ? `Start a new ${CLIENT_LABEL[client]} chat. Ask anything.` : `Start a new ${CLIENT_LABEL[client]} session in ${short(dir) || 'this folder'}.`}</p>
            </div>
          )}
        </div>
      </div>
      {away && (
        <button type="button" className="chat-jump" onClick={jump}><Icon name="down" size={14} />Jump to latest</button>
      )}
      </div>
      <div className="chat-column chat-bottom" aria-busy={modelsLoading}>
        <Composer value={text} onChange={setText} onSend={() => void send()} onStop={() => void stop()} busy={chat.busy} disabled={!ready || !dir || modelsLoading} commands={known}
          attached={attached} onAttach={(f) => void attach(f)} onDetach={(i) => setAttached((all) => all.filter((_, n) => n !== i))}
          onPasteText={(t) => add([pastedFile(t, ++pastes.current)])}
          note={autoswitch && via ? <span title="The account and model Autoswitch used for the last answer">Answered via {via}</span> : undefined}>
          {view === 'projects' && <Picker label="Agent" icon="agent" value={agent} onChange={setAgent} groups={agentOptions} />}
          <Picker label="Model" icon="models" value={model} onChange={setModel} groups={modelOptions} search
            footer={models?.providers.some((p) => !isOurs(p)) ? { label: 'Choose providers…', onClick: () => setDialog('providers') } : undefined}
            display={modelShown?.label ?? 'Model'} />
          {efforts.length > 0 && <Picker label="Effort" icon="gauge" value={effort} onChange={changeEffort} groups={effortOptions} display={effortLabel(effort, true)} />}
          <Picker label="Permissions" icon="shield" value={mode} onChange={(m) => void changeMode(m as Mode)} groups={modeOptions}
            display={MODE_SHORT[mode]} danger={mode === 'bypass'} />
        </Composer>
        {/* Over the message box only: the thread, permission cards, Stop and the back button stay usable. */}
        {modelsLoading && (
          <div className="chat-overlay" role="status"><Icon name="refresh" size={16} className="spin" /><span>Loading models…</span></div>
        )}
      </div>
    </section>
    {preview && <FilePreview file={preview} load={loadFile} onDownload={downloadShown} onClose={closePreview} />}
    </ChatFiles.Provider>
  )

  return (
    <div className="chat-page">
      <ErrorBox error={error} />
      <Banner message={message} onClose={() => setMessage(null)} />
      {blocked && notice('lock', <>The chat works only on the computer itself until you tick <b>Also through Remote</b> in its access settings, there.</>)}
      {!blocked && list.length === 0 && notice('power', <>No runner connected. On this computer run <code>och runner start</code> (<code>och start</code> starts it too).</>)}
      {!blocked && list.length > 0 && settings.allowed_dirs.length === 0 && (
        settings.from_remote
          ? notice('lock', 'Add at least one allowed folder on the computer itself.')
          : <div className="card mx-auto w-full max-w-xl"><h2 className="card-title mb-3">Which folders may the chat open?</h2><AccessForm settings={settings} onSaved={() => void reload()} /></div>
      )}
      {!blocked && current && folders.length > 0 && (
        <div className={`chat-layout ${wide && folded ? 'chat-folded' : ''}`}>
          {((wide && !folded) || (!wide && !open)) && sidebar}
          {(wide || open) && <FullScreen on={!wide && open}>{thread}</FullScreen>}
        </div>
      )}
      {dialog === 'access' && (
        <Modal label="Chat access" title="Chat access" subtitle="Only on this computer" onClose={() => setDialog(null)}>
          <AccessForm settings={settings} onSaved={() => void reload()} />
        </Modal>
      )}
      {dialog === 'folder' && (
        <Modal label="New session" title="New session" subtitle="Choose the project folder" onClose={() => setDialog(null)}>
          <FolderForm folders={folders} allowed={settings.allowed_dirs} local={!settings.from_remote}
            onPick={async (folder, allow) => {
              if (allow) { await api('/agents/settings', 'PUT', { allowed_dirs: [...settings.allowed_dirs, folder] }); await reload() }
              if (!folders.includes(folder)) setAdded((a) => [...a, folder])
              setDialog(null)
              newSession(folder)
            }} />
        </Modal>
      )}
      {dialog === 'providers' && models && (
        <Modal label="Providers in the chat" title="Providers in the chat" subtitle="Your own OpenCode providers" onClose={() => setDialog(null)}>
          <ProvidersForm providers={models.providers.filter((p) => !isOurs(p))} hidden={settings.hidden_providers ?? []}
            onSaved={() => { void reload(); setDialog(null) }} />
        </Modal>
      )}
      {dialog === 'help' && (
        <Modal label="Chat help" title="How the chat works" subtitle="OpenCode and Claude Code on this computer" onClose={() => setDialog(null)}>
          <div className="help-body">{HELP.agents}</div>
        </Modal>
      )}
    </div>
  )
}
