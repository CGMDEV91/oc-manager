/** The Agents chat state: the messages of one OpenCode session, built from what the API returns and kept up to date
 *  with OpenCode's own events (relayed by the runner). Pure functions, so they are tested without a browser. */

export type Part = {
  id: string; type: string; messageID: string; text?: string; tool?: string; synthetic?: boolean
  state?: { status?: string; input?: unknown; output?: string; error?: string; title?: string }
  filename?: string
}
export type MessageInfo = {
  id: string; sessionID: string; role: 'user' | 'assistant'; agent?: string; modelID?: string; providerID?: string
  model?: { providerID: string; modelID: string }; time?: { created?: number; completed?: number }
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

const errorText = (e: any): string => e?.data?.message || e?.message || e?.name || 'The agent stopped with an error.'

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

/** A short line for a tool call: its title or its most telling argument. */
export function toolLabel(part: Part): string {
  const input = (part.state?.input ?? {}) as Record<string, unknown>
  const arg = part.state?.title || input.description || input.command || input.filePath || input.path || input.pattern || input.url || input.name
  return `${part.tool ?? 'tool'}${arg ? ` · ${String(arg).slice(0, 120)}` : ''}`
}

/** The text a person reads in a message: its text parts, without the ones OpenCode adds by itself. */
export const visibleText = (m: Message) => m.parts.filter((x) => x.type === 'text' && !x.synthetic).map((x) => x.text ?? '').join('')
