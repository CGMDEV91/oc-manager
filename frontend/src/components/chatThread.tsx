/** The chat thread (pages/Agents.tsx): user bubbles, the agent's turns with their actions grouped into one row like
 *  Claude Code's, copy buttons, file chips and the file preview window. Turns are memoized, so while a reply streams only
 *  the turn that changed is drawn again. */
import { createContext, memo, useContext, useEffect, useState } from 'react'
import { toolLabel, type Message, type Part } from '../services/agentChat'
import { saveBlob } from '../services/api'
import { Icon } from './icons'
import { CodeBlock, CopyButton, Markdown } from './markdown'
import { langOf } from './chatHighlight'
import { Modal } from './modal'

/** A file shown in the chat: one of the open folder (path) or one sent inside a message (data: URL). */
export type FileRef = { name: string; path?: string; data?: string; mime?: string }
/** Set by the chat page: opens the preview of a file. */
export const ChatFiles = createContext<((file: FileRef) => void) | null>(null)

const HIDDEN = new Set(['step-start', 'step-finish', 'snapshot', 'patch'])
const baseName = (path: string) => path.split(/[\\/]/).pop() || path

const WRITES = new Set(['write', 'edit', 'patch', 'multiedit', 'Write', 'Edit', 'MultiEdit', 'NotebookEdit'])
/** The file a tool wrote, when it says so. */
export const writtenFile = (part: Part): string | null => {
  const input = (part.state?.input ?? {}) as Record<string, unknown>
  const f = input.filePath ?? input.file_path ?? input.notebook_path
  return part.tool && WRITES.has(part.tool) && typeof f === 'string' && f ? f : null
}

// ------------------------------------------------------------------ what is drawn, as pure data (tested)
/** One person's message, or every agent message in a row (one step each) as a single reply. */
export type Turn = { key: string; user: boolean; messages: Message[] }
/** A message the person did not write: OpenCode's "compact here" marker, or its "Continue if you have next steps" nudge. */
const unwritten = (m: Message) => m.info.role === 'user'
  && !m.parts.some((p) => (p.type === 'text' && !p.synthetic && p.text?.trim()) || p.type === 'file')
/** The summary OpenCode writes when it compacts a session (the context was full). */
export const isSummary = (m: Message) => m.info.role === 'assistant' && (m.info.summary === true || m.info.mode === 'compaction')

export function turnsOf(messages: Message[]): Turn[] {
  const out: Turn[] = []
  for (const m of messages) {
    if (unwritten(m)) continue
    const user = m.info.role === 'user'
    const last = out[out.length - 1]
    if (!user && last && !last.user) last.messages.push(m)
    else out.push({ key: m.info.id, user, messages: [m] })
  }
  return out
}

/** The pieces of a reply: texts stay visible; tool calls and thinking in a row become one group of actions. */
export type Item =
  | { kind: 'text'; key: string; part: Part } | { kind: 'file'; key: string; part: Part }
  | { kind: 'actions'; key: string; parts: Part[] } | { kind: 'error'; key: string; text: string }
  | { kind: 'summary'; key: string; text: string }
export function itemsOf(messages: Message[]): Item[] {
  const out: Item[] = []
  for (const m of messages) {
    if (isSummary(m)) {   // folded, like Claude Code's "Conversation compacted"
      const text = m.parts.filter((p) => p.type === 'text').map((p) => p.text ?? '').join('\n\n')
      out.push({ kind: 'summary', key: m.info.id, text })
      continue
    }
    for (const p of m.parts) {
      if (HIDDEN.has(p.type)) continue
      if (p.type === 'text') { if (!p.synthetic && p.text?.trim()) out.push({ kind: 'text', key: p.id, part: p }); continue }
      if (p.type === 'tool' || (p.type === 'reasoning' && p.text?.trim())) {
        const last = out[out.length - 1]
        if (last?.kind === 'actions') last.parts.push(p)
        else out.push({ kind: 'actions', key: p.id, parts: [p] })
        continue
      }
      if (p.type === 'file') out.push({ kind: 'file', key: p.id, part: p })
    }
    const e = m.info.error
    if (e && e.name !== 'MessageAbortedError') out.push({ kind: 'error', key: `${m.info.id}-error`, text: e.data?.message ?? e.name ?? 'Error' })
  }
  return out
}

const RUNNING = new Set(['pending', 'running'])
/** The line a group of actions shows folded: how many, and while it works, the latest one. Only the turn being written
 *  works: a call left unfinished in any other turn was stopped. */
export function actionsLabel(parts: Part[], working: boolean): { label: string; latest: string | null; working: boolean; failed: boolean } {
  const tools = parts.filter((p) => p.type === 'tool')
  const busy = working
  const n = tools.length
  const s = n === 1 ? '' : 's'
  const latest = tools.length ? toolLabel(tools[tools.length - 1]) : null
  return {
    label: busy ? (n ? `Working… ${n} action${s}` : 'Thinking…') : n ? `Ran ${n} action${s}` : 'Thought',
    latest: busy ? latest : null, working: busy, failed: tools.some((p) => p.state?.status === 'error'),
  }
}

// ------------------------------------------------------------------ pieces
function ToolRow({ part, working }: { part: Part; working: boolean }) {
  const status = part.state?.status ?? 'pending'
  const stopped = RUNNING.has(status) && !working   // unfinished, but its turn is over
  const icon = status === 'completed' ? 'check' : status === 'error' ? 'alert' : stopped ? 'x' : 'refresh'
  const color = status === 'error' ? 'var(--bad)' : status === 'completed' ? 'var(--good)' : stopped ? 'var(--muted)' : 'var(--warn)'
  return (
    <details className="chat-tool">
      <summary>
        <Icon name={icon} size={12} style={{ color, flex: 'none' }} className={RUNNING.has(status) && !stopped ? 'spin' : ''} />
        <span className="mono truncate">{toolLabel(part)}</span>
        {stopped && <span className="muted flex-none">stopped</span>}
      </summary>
      {part.state?.input != null && <pre className="mono">{JSON.stringify(part.state.input, null, 2).slice(0, 4000)}</pre>}
      {(part.state?.output || part.state?.error) && <pre className="mono">{String(part.state.output ?? part.state.error).slice(0, 8000)}</pre>}
    </details>
  )
}

function Thinking({ part }: { part: Part }) {
  return (
    <details className="chat-think">
      <summary>Thinking</summary>
      <div className="whitespace-pre-wrap">{part.text}</div>
    </details>
  )
}

/** A file chip: opens the preview. A file the chat cannot reach (no data, no path) only shows its name. */
function FileChip({ file }: { file: FileRef }) {
  const open = useContext(ChatFiles)
  const body = <><Icon name="file" size={13} /><span className="truncate">{file.name}</span></>
  if (!open || (!file.data && !file.path)) return <span className="chat-file">{body}</span>
  return <button type="button" className="chat-file" aria-label={`Open ${file.name}`} title={file.path ?? file.name} onClick={() => open(file)}>{body}</button>
}

/** Tool calls and thinking in a row, folded into one line; unfolded, each call (still foldable). Files written are chips. */
function Actions({ parts, working }: { parts: Part[]; working: boolean }) {
  const { label, latest, working: busy, failed } = actionsLabel(parts, working)
  const written = [...new Set(parts.filter((p) => p.state?.status === 'completed').map(writtenFile).filter((f): f is string => !!f))]
  const [open, setOpen] = useState(false)   // the calls are drawn only when unfolded: a streaming reply stays light
  return (
    <>
      <details className="chat-group" onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
        <summary>
          <Icon name={busy ? 'refresh' : failed ? 'alert' : 'check'} size={12} className={busy ? 'spin' : ''}
            style={{ flex: 'none', color: busy ? 'var(--warn)' : failed ? 'var(--bad)' : 'var(--muted)' }} />
          <span className="chat-group-label">{label}</span>
          {latest && <span className="mono muted truncate">{latest}</span>}
          <Icon name="down" size={12} className="chat-group-caret" />
        </summary>
        {open && (
          <div className="chat-group-body">
            {parts.map((p) => (p.type === 'tool' ? <ToolRow key={p.id} part={p} working={busy} /> : <Thinking key={p.id} part={p} />))}
          </div>
        )}
      </details>
      {written.length > 0 && <div className="chat-files">{written.map((f) => <FileChip key={f} file={{ name: baseName(f), path: f }} />)}</div>}
    </>
  )
}

/** A file attached to or produced in a message: a picture when there is one, a chip in any case. */
function FilePart({ part }: { part: Part }) {
  const open = useContext(ChatFiles)
  const name = part.filename ?? 'file'
  const data = part.url?.startsWith('data:') ? part.url : ''
  const local = part.url?.startsWith('file://') ? decodeURIComponent(part.url.slice(7)) : ''
  const file: FileRef = { name, mime: part.mime, ...(data ? { data } : local ? { path: local } : {}) }
  if (data && part.mime?.startsWith('image/') && part.mime !== 'image/svg+xml') {
    return <button type="button" className="chat-image" aria-label={`Open ${name}`} title={name} onClick={() => (open ? open(file) : saveBlob(data, name))}><img src={data} alt={name} /></button>
  }
  return <div className="chat-files"><FileChip file={data || local ? file : { name }} /></div>
}

const LONG_MESSAGE = 1500

/** What the person wrote: plain text, folded when long, with a Copy button. */
function UserBubble({ message }: { message: Message }) {
  const [more, setMore] = useState(false)
  const parts = message.parts.filter((p) => !HIDDEN.has(p.type) && !(p.type === 'text' && p.synthetic))
  const text = parts.filter((p) => p.type === 'text').map((p) => p.text ?? '').join('\n')
  if (!parts.length) return null
  const long = text.length > LONG_MESSAGE
  return (
    <div className="chat-msg chat-msg-user">
      <div className={`chat-user ${long && !more ? 'chat-user-folded' : ''}`}>
        {parts.map((p) => (p.type === 'text' ? <div key={p.id} className="whitespace-pre-wrap break-words">{p.text}</div>
          : p.type === 'file' ? <FilePart key={p.id} part={p} /> : null))}
      </div>
      <div className="chat-msg-actions">
        {long && <button type="button" className="chat-more" aria-expanded={more} onClick={() => setMore(!more)}>{more ? 'Show less' : 'Show more'}</button>}
        {text && <CopyButton text={text} label="Copy message" />}
      </div>
    </div>
  )
}

function AgentTurn({ messages, live }: { messages: Message[]; live: boolean }) {
  const items = itemsOf(messages)
  if (!items.length) return null
  const text = items.filter((i) => i.kind === 'text').map((i) => (i as { part: Part }).part.text ?? '').join('\n\n')
  return (
    <div className="chat-agent chat-msg">
      {items.map((it, n) => {
        if (it.kind === 'text') return <Markdown key={it.key} text={it.part.text ?? ''} />
        if (it.kind === 'actions') return <Actions key={it.key} parts={it.parts} working={live && n === items.length - 1} />
        if (it.kind === 'file') return <FilePart key={it.key} part={it.part} />
        if (it.kind === 'summary') return (
          <details key={it.key} className="chat-tool chat-summary">
            <summary><Icon name="info" size={13} /> Conversation summarized: the context was full</summary>
            {it.text ? <Markdown text={it.text} /> : <p className="muted text-xs">Writing the summary…</p>}
          </details>
        )
        return <div key={it.key} className="text-xs" style={{ color: 'var(--bad)' }}>{it.text}</div>
      })}
      {text && !live && <div className="chat-msg-actions"><CopyButton text={text} label="Copy reply" /></div>}
    </div>
  )
}

/** One turn. Drawn again only when one of its messages changed (the chat state keeps the others as they were). */
export const TurnView = memo(function TurnView({ turn, live }: { turn: Turn; live: boolean }) {
  if (turn.user) return <UserBubble message={turn.messages[0]} />
  return <AgentTurn messages={turn.messages} live={live} />
}, (a, b) => a.live === b.live && a.turn.user === b.turn.user && a.turn.messages.length === b.turn.messages.length
  && a.turn.messages.every((m, i) => m === b.turn.messages[i]))

// ------------------------------------------------------------------ preview
const IMAGE = /\.(png|jpe?g|gif|webp|bmp|avif|ico|svg)$/i
const TEXT = /\.(md|markdown|txt|log|csv|tsv|json|jsonc|ya?ml|xml|html?|css|scss|less|[cm]?[jt]sx?|py|sh|bash|zsh|sql|go|java|kt|rs|c|h|cpp|cs|rb|php|toml|ini|cfg|conf|env|diff|patch|lock|gitignore|dockerfile|makefile)$/i
const MAX_TEXT = 400_000

function dataBlob(url: string): Blob {
  const [head, body = ''] = url.split(',', 2)
  const mime = /^data:([^;,]*)/.exec(head)?.[1] || 'application/octet-stream'
  if (!/;base64/.test(head)) return new Blob([decodeURIComponent(body)], { type: mime })
  const raw = atob(body)
  const bytes = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
  return new Blob([bytes], { type: mime })
}

type Shown = { kind: 'loading' } | { kind: 'image' | 'pdf'; url: string } | { kind: 'text'; text: string; cut: boolean }
  | { kind: 'none' } | { kind: 'error'; message: string }

/** What a file looks like inside the chat: pictures and PDFs as they are, text and code coloured, the rest only downloads.
 *  Files of the folder come with `inline=1`, which the server sends as harmless types (never HTML or scripts). */
export function FilePreview({ file, load, onDownload, onClose }: {
  file: FileRef; load: (path: string) => Promise<Blob>; onDownload: () => void; onClose: () => void
}) {
  const [shown, setShown] = useState<Shown>({ kind: 'loading' })
  useEffect(() => {
    let gone = false
    let url = ''
    const objectUrl = (b: Blob) => (typeof URL.createObjectURL === 'function' ? (url = URL.createObjectURL(b)) : '')
    ;(async () => {
      const blob = file.data ? dataBlob(file.data) : file.path ? await load(file.path) : null
      if (!blob) return { kind: 'none' } as Shown
      const mime = (file.mime || blob.type || '').toLowerCase()
      const textName = TEXT.test(file.name) || !!langOf(file.name)   // the name says text: it wins over the type
      if (IMAGE.test(file.name) || (!textName && mime.startsWith('image/') && !mime.includes('svg'))) {
        const typed = /\.svg$/i.test(file.name) || mime.includes('svg') ? new Blob([blob], { type: 'image/svg+xml' }) : blob
        const u = objectUrl(typed)
        return (u ? { kind: 'image', url: u } : { kind: 'none' }) as Shown
      }
      if (/\.pdf$/i.test(file.name) || (!textName && mime === 'application/pdf')) {
        const u = objectUrl(new Blob([blob], { type: 'application/pdf' }))
        return (u ? { kind: 'pdf', url: u } : { kind: 'none' }) as Shown
      }
      const head = new Uint8Array(await blob.slice(0, 8192).arrayBuffer())
      const texty = textName || mime.startsWith('text/') || /json|xml|yaml|javascript/.test(mime)
      if (!texty && (head.includes(0) || !head.length)) return { kind: 'none' } as Shown
      const text = await blob.slice(0, MAX_TEXT).text()
      return { kind: 'text', text, cut: blob.size > MAX_TEXT } as Shown
    })().then((s) => { if (!gone) setShown(s) }, (e) => { if (!gone) setShown({ kind: 'error', message: (e as Error).message }) })
    return () => { gone = true; if (url) URL.revokeObjectURL?.(url) }
  }, [file, load])
  const lang = langOf(file.name)
  return (
    <Modal label={`Preview of ${file.name}`} title={file.name} subtitle={file.path} onClose={onClose} className="chat-preview"
      footer={<button type="button" className="btn btn-primary" onClick={onDownload}><Icon name="download" size={14} />Download</button>}>
      {shown.kind === 'loading' && <p className="muted text-sm" role="status">Loading…</p>}
      {shown.kind === 'error' && <p role="alert" className="text-sm" style={{ color: 'var(--bad)' }}>{shown.message}</p>}
      {shown.kind === 'none' && <p className="muted text-sm">No preview for this kind of file. Download it to open it.</p>}
      {shown.kind === 'image' && <img className="chat-preview-image" src={shown.url} alt={file.name} />}
      {shown.kind === 'pdf' && (
        <>
          {/* Not sandboxed: Chromium refuses to show a PDF in a sandboxed frame. The blob is typed application/pdf here,
              so it can only be drawn by the browser's PDF viewer, never run as a page. */}
          <iframe className="chat-preview-frame" src={shown.url} title={file.name} />
          <p className="muted mt-2 text-xs">Nothing shown (some phones)? Download it to open it.</p>
        </>
      )}
      {shown.kind === 'text' && (
        <>
          {lang === 'md' ? <Markdown text={shown.text} /> : lang ? <CodeBlock lang={lang} text={shown.text} />
            : <pre className="md-pre chat-preview-text">{shown.text}</pre>}
          {shown.cut && <p className="muted mt-2 text-xs">Only the beginning is shown. Download it for the whole file.</p>}
        </>
      )}
    </Modal>
  )
}
