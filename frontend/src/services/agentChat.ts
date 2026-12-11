/** The Agents chat state: the messages of one OpenCode session, built from what the API returns and kept up to date
 *  with OpenCode's own events (relayed by the runner). Pure functions, so they are tested without a browser. */

export type Part = {
  id: string; type: string; messageID: string; text?: string; tool?: string; synthetic?: boolean
  state?: { status?: string; input?: unknown; output?: string; error?: string; title?: string }
  filename?: string; mime?: string; url?: string
}
export type MessageInfo = {
  id: string; sessionID: string; role: 'user' | 'assistant'; agent?: string; modelID?: string; providerID?: string
  model?: { providerID: string; modelID: string }; time?: { created?: number; completed?: number }
  variant?: string                      // OpenCode: the effort level a message was sent with
  summary?: unknown; mode?: string      // OpenCode: `summary: true` / mode "compaction" on the summary of a compacted session
  error?: { name?: string; data?: { message?: string } }
}
export type Message = { info: MessageInfo; parts: Part[] }
export type Permission = { id: string; sessionID: string; permission: string; patterns?: string[]; metadata?: Record<string, unknown> }
export type ChatState = { session: string | null; messages: Message[]; busy: boolean; error: string | null; permissions: Permission[] }
export type OpenCodeEvent = { type: string; properties?: any }

export const emptyChat = (session: string | null = null): ChatState => ({ session, messages: [], busy: false, error: null, permissions: [] })

const byTime = (a: Message, b: Message) => (a.info.time?.created ?? 0) - (b.info.time?.created ?? 0) || a.info.id.localeCompare(b.info.id)

function upsertMessage(messages: Message[], info: MessageInfo): Message[] {
  const at = messages.findIndex((m) => m.info.id === info.id)
  if (at < 0) return [...messages, { info, parts: [] }].sort(byTime)
  const next = [...messages]
  next[at] = { ...next[at], info: { ...next[at].info, ...info } }
  return next
}

function withPart(messages: Message[], messageID: string, change: (parts: Part[]) => Part[]): Message[] {
  const at = messages.findIndex((m) => m.info.id === messageID)
  if (at < 0) return messages
  const next = [...messages]
  next[at] = { ...next[at], parts: change(next[at].parts) }
  return next
}

export const errorText = (e: any): string => e?.data?.message || e?.message || e?.name || 'The agent stopped with an error.'

/** Applies one OpenCode event. Events of other sessions only matter for the permissions they ask. */
export function applyEvent(state: ChatState, event: OpenCodeEvent): ChatState {
  const p = event.properties ?? {}
  const sid: string | undefined = p.sessionID ?? p.info?.sessionID ?? p.part?.sessionID
  if (!state.session || sid !== state.session) return state
  switch (event.type) {
    case 'message.updated':
      return { ...state, messages: upsertMessage(state.messages, p.info) }
    case 'message.removed':
      return { ...state, messages: state.messages.filter((m) => m.info.id !== p.messageID) }
    case 'message.part.updated': {
      const part: Part = p.part
      let messages = state.messages
      if (!messages.some((m) => m.info.id === part.messageID)) {
        messages = upsertMessage(messages, { id: part.messageID, sessionID: sid!, role: 'assistant', time: { created: Date.now() } })
      }
      return { ...state, messages: withPart(messages, part.messageID, (parts) => {
        const at = parts.findIndex((x) => x.id === part.id)
        if (at < 0) return [...parts, part]
        const next = [...parts]
        next[at] = part
        return next
      }) }
    }
    case 'message.part.removed':
      return { ...state, messages: withPart(state.messages, p.messageID, (parts) => parts.filter((x) => x.id !== p.partID)) }
    case 'message.part.delta':
      return { ...state, messages: withPart(state.messages, p.messageID, (parts) => {
        const at = parts.findIndex((x) => x.id === p.partID)
        const field = p.field === 'text' ? 'text' : null
        if (!field) return parts
        if (at < 0) return [...parts, { id: p.partID, messageID: p.messageID, type: 'text', text: p.delta }]
        const next = [...parts]
        next[at] = { ...next[at], text: (next[at].text ?? '') + p.delta }
        return next
      }) }
    case 'session.status':
      return { ...state, busy: p.status?.type === 'busy' || p.status?.type === 'retry', error: p.status?.type === 'busy' ? null : state.error }
    case 'session.idle':
      return { ...state, busy: false }
    case 'session.error':
      return { ...state, busy: false, error: p.error?.name === 'MessageAbortedError' ? null : errorText(p.error) }
    case 'permission.asked':
      return state.permissions.some((x) => x.id === p.id) ? state : { ...state, permissions: [...state.permissions, p] }
    case 'permission.replied':
      return { ...state, permissions: state.permissions.filter((x) => x.id !== (p.requestID ?? p.permissionID ?? p.id)) }
    default:
      return state
  }
}

/** How far a message has got: parts, text and finished calls only grow while it is written. */
const progress = (m: Message) => m.parts.reduce((n, p) => n + 1 + (p.text?.length ?? 0) + (p.state?.status === 'completed' || p.state?.status === 'error' ? 1 : 0), 0)

/** The session asked again while a reply is being written: what was asked wins, unless the message on screen got
 *  further (it streamed on meanwhile); messages only on screen (the one being written) are kept. */
export function mergeMessages(fetched: Message[], shown: Message[]): Message[] {
  const byId = new Map(shown.map((m) => [m.info.id, m]))
  const out = fetched.map((f) => {
    const s = byId.get(f.info.id)
    return s && progress(s) > progress(f) ? s : f
  })
  const known = new Set(fetched.map((m) => m.info.id))
  // The person's message shown live has an id of the runner's; the transcript gives it Claude Code's. A copy only on
  // screen is dropped when the answer has a new user message with the same text (or, files only, as many files).
  const shownIds = new Set(shown.map((m) => m.info.id))
  const spare = fetched.filter((m) => m.info.role === 'user' && !shownIds.has(m.info.id))
  const said = (m: Message) => visibleText(m).trim()
  const files = (m: Message) => m.parts.filter((p) => p.type === 'file').length
  const extra = shown.filter((m) => {
    if (known.has(m.info.id)) return false
    if (m.info.role !== 'user') return true
    const at = spare.findIndex((f) => (said(m) ? said(f) === said(m) : !said(f) && files(f) === files(m)))
    if (at < 0) return true
    spare.splice(at, 1)
    return false
  })
  return [...out, ...extra].sort(byTime)
}

/** A short line for a tool call: its title or its most telling argument. */
export function toolLabel(part: Part): string {
  const input = (part.state?.input ?? {}) as Record<string, unknown>
  const arg = part.state?.title || input.description || input.command || input.filePath || input.path || input.pattern || input.url || input.name
  return `${part.tool ?? 'tool'}${arg ? ` · ${String(arg).slice(0, 120)}` : ''}`
}

/** The text a person reads in a message: its text parts, without the ones OpenCode adds by itself. */
export const visibleText = (m: Message) => m.parts.filter((x) => x.type === 'text' && !x.synthetic).map((x) => x.text ?? '').join('')

export type Client = 'opencode' | 'claude'
export type Mode = 'ask' | 'acceptEdits' | 'bypass' | 'plan'
export const MODE_LABEL: Record<Mode, string> = { ask: 'Ask permissions', acceptEdits: 'Accept edits', plan: 'Plan mode', bypass: 'Bypass permissions' }
/** Plan mode is Claude Code's; OpenCode has its own "plan" agent instead. */
export const MODE_HINT: Record<Mode, string> = {
  ask: 'You answer each permission in the chat',
  acceptEdits: 'File edits go through, commands are asked',
  plan: 'It plans and changes nothing',
  bypass: 'Nothing is asked: edits and commands just run',
}
export const modesFor = (client: Client, bypass: boolean): Mode[] =>
  (['ask', 'acceptEdits', ...(client === 'claude' ? ['plan'] : []), ...(bypass ? ['bypass'] : [])] as Mode[])

/** A title that names what the first message asks for, until the app gives a better one. */
export function titleFrom(text: string): string {
  let t = text.replace(/```[\s\S]*?(```|$)/g, ' ').replace(/`/g, '').replace(/\s+/g, ' ').trim()
  t = t.split(/(?<=[.?!])\s|\n/)[0] ?? t
  const filler = /^(hi|hello|hey|hola|buenas|please|pls|por favor|can you|could you|would you|i want you to|i need you to|i would like you to|i want to|i need to|let's|lets|help me|puedes|podrías|podrias|quiero que|necesito que|me gustaría que|me gustaria que|ayúdame a|ayudame a|vamos a)[\s,:!-]+/i
  for (let i = 0; i < 4; i++) {
    const before = t
    t = t.replace(/^[¿¡]+/, '').replace(filler, '')
    if (t === before) break
  }
  t = t.replace(/[\s,.;:!?-]+$/, '')
  if (t.length > 60) t = `${t.slice(0, 60).replace(/\s+\S*$/, '')}…`
  return t ? t[0].toUpperCase() + t.slice(1) : 'New session'
}

/** A title the chat may replace: empty, or the placeholder OpenCode gives a new session. */
export const placeholderTitle = (title: string | null | undefined) => !title || /^New session( - \d{4}-\d\d-\d\dT[\d:.]+Z)?$/.test(title)

// ------------------------------------------------------------------ slash commands
export type Command = { name: string; description: string; source: 'builtin' | 'command' | 'skill' }

/** Commands the chat runs itself, like OpenCode's terminal does. */
export function builtins(client: Client): Command[] {
  const own: Command[] = [
    { name: 'new', description: 'Start a new session', source: 'builtin' },
    { name: 'compact', description: 'Summarize the conversation to free context', source: 'builtin' },
  ]
  if (client === 'opencode') {
    own.push({ name: 'undo', description: 'Take back the last message and its file changes', source: 'builtin' },
      { name: 'redo', description: 'Bring back what undo took', source: 'builtin' })
  }
  return own
}

/** What a message asks for: a slash command with its arguments, a shell command ("!ls", OpenCode only) or plain text. */
export function parseInput(text: string, known: Command[], client: Client):
  { kind: 'command'; command: Command; args: string } | { kind: 'shell'; command: string } | { kind: 'text' } {
  const t = text.trim()
  if (client === 'opencode' && t.startsWith('!') && t.length > 1) return { kind: 'shell', command: t.slice(1).trim() }
  const m = t.match(/^\/([\w.:-]+)(?:\s+([\s\S]*))?$/)
  const command = m && known.find((c) => c.name === m[1])
  return command ? { kind: 'command', command, args: (m![2] ?? '').trim() } : { kind: 'text' }
}

/** The commands that match what is typed after "/", builtins first, then by name. */
export function matchCommands(text: string, known: Command[]): Command[] {
  const m = text.match(/^\/([\w.:-]*)$/)
  if (!m) return []
  const q = m[1].toLowerCase()
  const rank = (c: Command) => (c.name.toLowerCase().startsWith(q) ? 0 : 1)
  return known.filter((c) => !q || c.name.toLowerCase().includes(q) || (q.length >= 3 && c.description.toLowerCase().includes(q)))
    .sort((a, b) => rank(a) - rank(b) || (a.source === 'builtin' ? -1 : 0) - (b.source === 'builtin' ? -1 : 0) || a.name.localeCompare(b.name))
    .slice(0, 50)
}

/** The model a session last answered with, as the picker's value ("provider/model"), if OpenCode said it. */
export function lastModel(messages: Message[]): string | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const info = messages[i].info
    if (info.role !== 'assistant') continue
    const provider = info.providerID ?? info.model?.providerID
    const model = info.modelID ?? info.model?.modelID
    if (provider && model) return `${provider}/${model}`
  }
  return null
}

// ------------------------------------------------------------------ reasoning effort
/** A model as the chat's model list gives it; `efforts` are the levels it offers, lowest first (none: no selector). */
export type ModelEntry = { id: string; name: string; efforts?: string[] }
const EFFORT_LABEL: Record<string, string> = { minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max' }
const EFFORT_SHORT: Record<string, string> = { xhigh: 'XHigh' }
/** "" is the model's own default (OpenCode without a variant). */
export const effortLabel = (e: string, short = false) => (!e ? 'Default' : (short && EFFORT_SHORT[e]) || EFFORT_LABEL[e] || `${e[0].toUpperCase()}${e.slice(1)}`)

/** The effort levels of the model chosen in the picker ("provider/model" for OpenCode, the id for Claude Code). */
export function effortsOf(models: { providers: { id: string; models: ModelEntry[] }[] } | null, client: Client, value: string): string[] {
  for (const p of models?.providers ?? []) {
    for (const m of p.models ?? []) {
      if ((client === 'claude' ? m.id : `${p.id}/${m.id}`) === value) return Array.isArray(m.efforts) ? m.efforts.filter((e) => typeof e === 'string' && e) : []
    }
  }
  return []
}
/** What the selector offers: the levels, and "Default" first when the model has no medium to start on. */
export const effortChoices = (efforts: string[]): string[] => (!efforts.length ? [] : efforts.includes('medium') ? efforts : ['', ...efforts])
/** The first wanted level the model offers (the session's, then the one used last with this model), else its default:
 *  medium when it has it, otherwise none. */
export function chooseEffort(efforts: string[], ...wanted: (string | undefined)[]): string {
  const choices = effortChoices(efforts)
  if (!choices.length) return ''
  return wanted.find((w): w is string => w !== undefined && choices.includes(w)) ?? choices.find((c) => c === 'medium') ?? ''
}
/** The effort OpenCode says the last message of a session was sent with, if it said. */
export function lastEffort(messages: Message[]): string | undefined {
  for (let i = messages.length - 1; i >= 0; i--) if (messages[i].info.role === 'user') return messages[i].info.variant || undefined
  return undefined
}

// ------------------------------------------------------------------ what the page remembers (this browser only)
export type ChatMemory = {
  client?: Client
  dir?: Partial<Record<Client, string>>
  session?: Record<string, string>      // "<client>|<folder>" -> the session that was open
  model?: Partial<Record<Client, string>>
  agent?: Partial<Record<Client, string>>
  mode?: Partial<Record<Client, Mode>>  // the permission mode chosen last: a new session starts with it
  open?: boolean                        // a chat was open (phones: on the whole screen)
  view?: 'chats' | 'projects'           // general conversations, or sessions grouped by project
  expanded?: string[]                   // project folders unfolded in the list
  effort?: Record<string, string>       // "<client>|<model>" -> the effort chosen last with that model
  sessionEffort?: Record<string, string>  // session -> the effort chosen in it (the newest last, a few hundred kept)
}
const MEMORY = 'och-chat-state'
export function recall(): ChatMemory {
  try { const v = JSON.parse(localStorage.getItem(MEMORY) ?? '{}'); return v && typeof v === 'object' ? v : {} } catch { return {} }
}
export function remember(change: (m: ChatMemory) => ChatMemory): void {
  try { localStorage.setItem(MEMORY, JSON.stringify(change(recall()))) } catch { /* private mode: nothing kept */ }
}
const MAX_SESSION_EFFORTS = 300
/** Keeps the effort chosen with a model, and in a session when one is open. */
export function rememberEffort(client: Client, model: string, effort: string, session: string | null): void {
  remember((m) => {
    const next: ChatMemory = { ...m, effort: { ...m.effort, [`${client}|${model}`]: effort } }
    if (session) {
      const kept = Object.entries(m.sessionEffort ?? {}).filter(([id]) => id !== session)
      next.sessionEffort = Object.fromEntries([...kept, [session, effort]].slice(-MAX_SESSION_EFFORTS))
    }
    return next
  })
}

