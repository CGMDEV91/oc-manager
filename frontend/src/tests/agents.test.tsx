// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { blocks } from '../components/markdown'
import Agents, { allowedFolder, Composer, modelGroups, PermissionCard, type AgentSettings } from '../pages/Agents'
import { applyEvent, builtins, emptyChat, lastModel, matchCommands, modesFor, parseInput, placeholderTitle, titleFrom, toolLabel, visibleText, type ChatState } from '../services/agentChat'
import { answer } from './answer'

const S = 'ses_one'
const ev = (type: string, properties: unknown) => ({ type, properties })

describe('chat state from OpenCode events', () => {
  it('builds a reply from parts and deltas, only for the open session', () => {
    let s: ChatState = emptyChat(S)
    s = applyEvent(s, ev('message.updated', { info: { id: 'msg_u', sessionID: S, role: 'user', time: { created: 1 } } }))
    s = applyEvent(s, ev('message.part.updated', { part: { id: 'p0', messageID: 'msg_u', sessionID: S, type: 'text', text: 'hi' } }))
    s = applyEvent(s, ev('session.status', { sessionID: S, status: { type: 'busy' } }))
    s = applyEvent(s, ev('message.updated', { info: { id: 'msg_a', sessionID: S, role: 'assistant', time: { created: 2 } } }))
    s = applyEvent(s, ev('message.part.updated', { part: { id: 'p1', messageID: 'msg_a', sessionID: S, type: 'text', text: '' } }))
    s = applyEvent(s, ev('message.part.delta', { sessionID: S, messageID: 'msg_a', partID: 'p1', field: 'text', delta: 'Hel' }))
    s = applyEvent(s, ev('message.part.delta', { sessionID: S, messageID: 'msg_a', partID: 'p1', field: 'text', delta: 'lo' }))
    s = applyEvent(s, ev('message.part.delta', { sessionID: 'ses_other', messageID: 'msg_a', partID: 'p1', field: 'text', delta: 'X' }))
    expect(s.busy).toBe(true)
    expect(s.messages.map(visibleText)).toEqual(['hi', 'Hello'])
    s = applyEvent(s, ev('session.idle', { sessionID: S }))
    expect(s.busy).toBe(false)
  })

  it('keeps permissions until they are answered and shows errors, but not a stop', () => {
    let s = emptyChat(S)
    const asked = { id: 'per_1', sessionID: S, permission: 'bash', patterns: ['rm -rf build'] }
    s = applyEvent(s, ev('permission.asked', asked))
    s = applyEvent(s, ev('permission.asked', asked))
    expect(s.permissions).toHaveLength(1)
    s = applyEvent(s, ev('permission.replied', { sessionID: S, requestID: 'per_1', reply: 'once' }))
    expect(s.permissions).toHaveLength(0)
    s = applyEvent(s, ev('session.error', { sessionID: S, error: { name: 'APIError', data: { message: 'Rate limited' } } }))
    expect(s.error).toBe('Rate limited')
    s = applyEvent(s, ev('session.error', { sessionID: S, error: { name: 'MessageAbortedError' } }))
    expect(s.error).toBeNull()
  })

  it('labels a tool by what it touches', () => {
    expect(toolLabel({ id: 'p', messageID: 'm', type: 'tool', tool: 'bash', state: { input: { command: 'npm test' } } })).toBe('bash · npm test')
    expect(toolLabel({ id: 'p', messageID: 'm', type: 'tool', tool: 'read' })).toBe('read')
  })
})

describe('session titles and modes', () => {
  it('names a session after what the first message asks', () => {
    expect(titleFrom('Hola, ¿puedes arreglar el login que falla en Safari? Gracias')).toBe('Arreglar el login que falla en Safari')
    expect(titleFrom('please add dark mode to the settings page')).toBe('Add dark mode to the settings page')
    expect(titleFrom('puedes revisar el README y corregir las erratas')).toBe('Revisar el README y corregir las erratas')
    expect(titleFrom('```js\nconsole.log(1)\n```\nwhy does this print 1')).toBe('Why does this print 1')
    expect(titleFrom('a'.repeat(30) + ' ' + 'b'.repeat(40))).toBe('A' + 'a'.repeat(29) + '…')
    expect(titleFrom('   ')).toBe('New session')
  })

  it('replaces only placeholder titles', () => {
    expect(placeholderTitle('')).toBe(true)
    expect(placeholderTitle('New session - 2026-11-24T15:10:55.513Z')).toBe(true)
    expect(placeholderTitle('Fix the build')).toBe(false)
  })

  it('offers plan only for Claude Code and bypass only when allowed', () => {
    expect(modesFor('opencode', true)).toEqual(['ask', 'acceptEdits', 'bypass'])
    expect(modesFor('claude', false)).toEqual(['ask', 'acceptEdits', 'plan'])
  })
})

describe('model list', () => {
  it('puts Autoswitch first, then this app by provider, then the rest; the model before the account', () => {
    const groups = modelGroups({ default: {}, providers: [
      { id: 'feniks', name: 'Feniks AI', models: [{ id: 'q', name: 'Qwen' }] },
      { id: 'fam-mistral', name: 'OCH - Mistral', models: [{ id: 'm', name: 'Mistral Free - magistral' }] },
      { id: 'free-accounts', name: 'OCH - Gemini', models: [{ id: 'g', name: 'Carlos - Gemini 3.6 Flash' }] },
      { id: 'fam-autoswitch', name: 'OpenCode Harbor', models: [{ id: 'och-autoswitch', name: 'OpenCode Harbor Autoswitch' }] },
    ] }, 'opencode')
    expect(groups.map((g) => g.label)).toEqual(['OpenCode Harbor', 'OCH - Gemini', 'OCH - Mistral', 'Feniks AI'])
    expect(groups[1].items[0]).toEqual({ value: 'free-accounts/g', label: 'Gemini 3.6 Flash', hint: 'Carlos' })
  })
})

describe('commands', () => {
  const known = [...builtins('opencode'), { name: 'review', description: 'review changes', source: 'command' as const },
    { name: 'pdf', description: 'work with PDFs', source: 'skill' as const }]
  it('tells a command, a shell line and plain text apart', () => {
    expect(parseInput('/review the last commit', known, 'opencode')).toEqual({ kind: 'command', command: known[4], args: 'the last commit' })
    expect(parseInput('!ls -la', known, 'opencode')).toEqual({ kind: 'shell', command: 'ls -la' })
    expect(parseInput('!ls', known, 'claude')).toEqual({ kind: 'text' })
    expect(parseInput('/unknown thing', known, 'opencode')).toEqual({ kind: 'text' })
    expect(builtins('claude').map((c) => c.name)).toEqual(['new', 'compact'])
  })
  it('lists matches while the command name is typed', () => {
    expect(matchCommands('/re', known).map((c) => c.name)).toEqual(['redo', 'review'])
    expect(matchCommands('/review x', known)).toEqual([])
    expect(matchCommands('hello', known)).toEqual([])
  })
  it('knows the model a session used last', () => {
    expect(lastModel([{ info: { id: 'a', sessionID: S, role: 'assistant', providerID: 'fam-groq', modelID: 'gpt-oss' }, parts: [] },
      { info: { id: 'u', sessionID: S, role: 'user' }, parts: [] }])).toBe('fam-groq/gpt-oss')
  })
})

describe('markdown', () => {
  it('splits a reply into blocks, keeping code as it is', () => {
    const b = blocks('# Plan\n\nSome **bold** text\nsame paragraph\n\n- one\n- two\n\n```ts\nconst a = 1\n\nconst b = 2\n```\n> quoted\n\n1. first')
    expect(b.map((x) => x.t)).toEqual(['h', 'p', 'list', 'code', 'quote', 'list'])
    expect(b[3]).toEqual({ t: 'code', lang: 'ts', text: 'const a = 1\n\nconst b = 2' })
  })
})

describe('composer keys', () => {
  it('Enter sends, Shift+Enter does not', () => {
    const onSend = vi.fn()
    render(<Composer value="hello" onChange={() => {}} onSend={onSend} onStop={() => {}} busy={false} disabled={false} />)
    const box = screen.getByLabelText('Message')
    fireEvent.keyDown(box, { key: 'Enter', shiftKey: true })
    expect(onSend).not.toHaveBeenCalled()
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(onSend).toHaveBeenCalledTimes(1)
  })
})

const RUNNER = { id: '0123abcd', machine: 'wsl', client: 'opencode', versions: { opencode: '1.19.6', claude: '2.1.340' }, since: 0, server: true, chats: '/home/me/.config/och/chats' }
const CHATS = '/home/me/.config/och/chats'
let settings: AgentSettings
let calls: { path: string; method: string; body: any }[]
let sessions: { id: string; title: string; directory: string; updated: number; status: string }[]

beforeEach(() => {
  settings = { remote: false, remote_bypass: false, allowed_dirs: ['/home/me/code'], from_remote: false, runners: [RUNNER] }
  sessions = [{ id: S, title: 'Fix the build', directory: '/home/me/code', updated: Date.now(), status: 'idle' }]
  calls = []
  localStorage.clear()
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    const path = url.replace(/^\/api/, '')
    const method = init?.method ?? 'GET'
    const body = init?.body ? JSON.parse(init.body as string) : undefined
    calls.push({ path, method, body })
    const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } })
    if (path.startsWith('/agents/settings')) { if (method === 'PUT') settings = { ...settings, ...body }; return json(settings) }
    if (path.includes('/projects')) return json([{ id: 'p', worktree: '/home/me/code/app' }])
    if (method === 'POST' && path.endsWith('/sessions')) return json({ id: 'ses_new' })
    if (path.includes('/sessions?') && path.includes(encodeURIComponent('/home/me/code/app'))) return json([{ id: 'ses_app', title: 'App work', directory: '/home/me/code/app', updated: 1, status: 'idle' }])
    if (path.includes('/sessions?') && path.includes(encodeURIComponent(CHATS))) return json([{ id: 'ses_chat', title: 'Recipe ideas', directory: CHATS, updated: 1, status: 'idle' }])
    if (path.includes('/sessions?')) return json(sessions)
    if (path.includes('/messages')) return json([{ info: { id: 'msg_a', sessionID: S, role: 'assistant', agent: 'build', time: { created: 1 } },
      parts: [{ id: 'p1', messageID: 'msg_a', type: 'text', text: 'Earlier **answer**, see `docs/report.pdf`' },
        { id: 'p2', messageID: 'msg_a', type: 'tool', tool: 'write', state: { status: 'completed', input: { filePath: '/home/me/code/notes.md' } } }] }])
    if (path.includes('/file?')) return new Response('PDFDATA', { status: 200, headers: { 'content-type': 'application/pdf', 'content-disposition': "attachment; filename*=UTF-8''report.pdf" } })
    if (path.includes('/permissions?')) return json([{ id: 'per_9', sessionID: S, permission: 'edit', patterns: ['src/app.ts'] }])
    if (path.includes('/agents?')) return json([{ name: 'build', description: '', mode: 'primary' }])
    if (path.startsWith('/autoswitch/recent')) return json([{ label: 'Groq A / Old' }, { label: 'Groq B / Llama' }])
    if (path.includes('/commands?')) return json([{ name: 'review', description: 'review changes', source: 'command' }])
    if (path.includes('/models?')) return json({ default: {}, providers: [{ id: 'fam-autoswitch', name: 'OpenCode Harbor', models: [{ id: 'och-autoswitch', name: 'Autoswitch' }] },
      { id: 'onprem', name: 'Team OnPremise', models: [{ id: 'qwen-coder', name: 'Qwen Coder' }] }, { id: 'cloud', name: 'Team Cloud', models: [{ id: 'big', name: 'Big Cloud' }] }] })
    if (path === '/agents/hidden-providers') { settings = { ...settings, hidden_providers: body.providers }; return json(settings) }
    return json({ ok: true }, method === 'POST' && path.endsWith('/prompt') ? 202 : 200)
  }))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('Chat page', () => {
  it('lists sessions without times, opens one with its permission and sends with Enter', async () => {
    render(<Agents />)
    const item = await screen.findByText('Fix the build')
    expect(within(screen.getByLabelText('Session list')).queryByText(/min|now|\d+ h/)).toBeNull()
    fireEvent.click(item)
    expect(await screen.findByText('answer')).toBeTruthy()   // Markdown: **answer** is bold
    expect(screen.getByRole('alertdialog')).toBeTruthy()
    fireEvent.click(screen.getByText('Allow once'))
    await waitFor(() => expect(calls.some((c) => c.path === '/agents/0123abcd/permissions/per_9' && c.body.reply === 'once')).toBe(true))
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'run the tests' } })
    fireEvent.keyDown(screen.getByLabelText('Message'), { key: 'Enter' })
    await waitFor(() => expect(calls.some((c) => c.path === `/agents/0123abcd/sessions/${S}/prompt`)).toBe(true))
    const sent = calls.find((c) => c.path.endsWith('/prompt'))!
    expect(sent.body).toEqual({ directory: '/home/me/code', client: 'opencode', text: 'run the tests', agent: 'build', mode: 'ask',
      provider: 'fam-autoswitch', model: 'och-autoswitch' })   // the first model of the list, shown in the picker
    expect(screen.getByLabelText('Model').textContent).toContain('Autoswitch')
    expect(calls.some((c) => c.method === 'PATCH')).toBe(false)   // it already had a real title
  })

  it('with Autoswitch, says which account and model answered last, not on every message', async () => {
    render(<Agents />)
    fireEvent.click(await screen.findByText('Fix the build'))
    expect(await screen.findByText('Answered via Groq B / Llama')).toBeTruthy()
    expect(calls.some((c) => c.path === '/autoswitch/recent?client=opencode')).toBe(true)
  })

  it('a new session is created on the first message and named after it', async () => {
    render(<Agents />)
    await screen.findByText('Fix the build')
    fireEvent.click(screen.getByRole('button', { name: 'New session in code' }))
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'please add a dark theme' } })
    fireEvent.click(screen.getByLabelText('Send'))
    await waitFor(() => expect(calls.some((c) => c.method === 'PATCH' && c.path === '/agents/0123abcd/sessions/ses_new')).toBe(true))
    expect(calls.find((c) => c.method === 'PATCH')!.body).toEqual({ directory: '/home/me/code', client: 'opencode', title: 'Add a dark theme' })
  })

  it('groups sessions by project, each folding, and opens one of another project', async () => {
    render(<Agents />)
    await screen.findByText('Fix the build')
    const app = screen.getByRole('button', { name: 'app' })
    expect(app.getAttribute('aria-expanded')).toBe('false')
    expect(screen.getByRole('button', { name: 'code' }).getAttribute('aria-expanded')).toBe('true')   // the folder in use
    fireEvent.click(app)
    fireEvent.click(await screen.findByText('App work'))
    await waitFor(() => expect(calls.some((c) => c.path.startsWith('/agents/0123abcd/sessions/ses_app/messages') && c.path.includes(encodeURIComponent('/home/me/code/app')))).toBe(true))
    fireEvent.click(screen.getByRole('button', { name: 'code' }))   // folds away
    expect(screen.queryByText('Fix the build')).toBeNull()
    expect(JSON.parse(localStorage.getItem('och-chat-state')!).expanded).toEqual(['/home/me/code/app'])
  })

  it('coming back reopens the last conversation of a project the runner lists, not the first folder', async () => {
    const key = 'opencode|/home/me/code/app'
    localStorage.setItem('och-chat-state', JSON.stringify({ client: 'opencode', dir: { opencode: '/home/me/code/app' },
      session: { [key]: 'ses_app' }, view: 'projects', expanded: ['/home/me/code/app'] }))
    render(<Agents />)
    await waitFor(() => expect(calls.some((c) => c.path.startsWith('/agents/0123abcd/sessions/ses_app/messages'))).toBe(true))
    expect(JSON.parse(localStorage.getItem('och-chat-state')!).dir.opencode).toBe('/home/me/code/app')
    expect(calls.some((c) => c.path.includes('/messages') && !c.path.includes('ses_app'))).toBe(false)
  })

  it('general chats live in the runner folder of their own, not in a project', async () => {
    render(<Agents />)
    await screen.findByText('Fix the build')
    fireEvent.click(screen.getByRole('tab', { name: 'Chats' }))
    expect(await screen.findByText('Recipe ideas')).toBeTruthy()
    expect(screen.queryByText('Fix the build')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'New chat' }))
    expect(screen.queryByRole('button', { name: 'Agent' })).toBeNull()   // general chats: model and permissions only
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'what is a monad' } })
    fireEvent.click(screen.getByLabelText('Send'))
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.path === '/agents/0123abcd/sessions')).toBe(true))
    expect(calls.find((c) => c.method === 'POST' && c.path === '/agents/0123abcd/sessions')!.body).toEqual({ directory: CHATS, client: 'opencode' })
    expect(JSON.parse(localStorage.getItem('och-chat-state')!).view).toBe('chats')
  })

  it('New session asks which project: one of the tree, or another folder added to the allowed ones', async () => {
    render(<Agents />)
    await screen.findByText('Fix the build')
    expect(screen.getByRole('button', { name: 'Agent' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'New session' }))
    const list = await screen.findByRole('list', { name: 'Choose a project' })
    fireEvent.click(within(list).getByText('app'))
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'hi' } })
    fireEvent.click(screen.getByLabelText('Send'))
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.path === '/agents/0123abcd/sessions' && c.body.directory === '/home/me/code/app')).toBe(true))

    fireEvent.click(screen.getByRole('button', { name: 'New session' }))
    fireEvent.change(await screen.findByLabelText('Another folder'), { target: { value: '/srv/blog/' } })
    expect(screen.getByText(/starting here adds it to them/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Start' }))
    await waitFor(() => expect(calls.some((c) => c.method === 'PUT' && c.path === '/agents/settings' && c.body.allowed_dirs.includes('/srv/blog'))).toBe(true))
    expect(await screen.findByRole('button', { name: 'blog' })).toBeTruthy()   // in the tree before its first message
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'start' } })
    fireEvent.click(screen.getByLabelText('Send'))
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.path === '/agents/0123abcd/sessions' && c.body.directory === '/srv/blog')).toBe(true))
  })

  it('a folder inside an allowed one needs no change to the allowed folders', () => {
    expect(allowedFolder('/home/me/code/new', ['/home/me/code'])).toBe(true)
    expect(allowedFolder('/home/me/codex', ['/home/me/code'])).toBe(false)
    expect(allowedFolder('C:\\Code\\App', ['c:/code'])).toBe(true)
  })

  it('lists your own OpenCode providers too, and leaves out the ones you untick', async () => {
    render(<Agents />)
    fireEvent.click(await screen.findByText('Fix the build'))
    fireEvent.click(await screen.findByRole('button', { name: 'Model' }))
    expect(await screen.findByText('Qwen Coder')).toBeTruthy()
    expect(screen.getByText('Big Cloud')).toBeTruthy()
    fireEvent.click(screen.getByText('Choose providers…'))
    fireEvent.click(await screen.findByRole('checkbox', { name: /Team Cloud/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(calls.some((c) => c.path === '/agents/hidden-providers' && c.body.providers[0] === 'cloud')).toBe(true))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    fireEvent.click(screen.getByRole('button', { name: 'Model' }))
    expect(await screen.findByText('Qwen Coder')).toBeTruthy()
    expect(screen.queryByText('Big Cloud')).toBeNull()
  })

  it('attaches a photo to a message and sends it with the text', async () => {
    render(<Agents />)
    fireEvent.click(await screen.findByText('Fix the build'))
    await screen.findByText(/Earlier/)
    const photo = new File(['PNGDATA'], 'shot.png', { type: 'image/png' })
    fireEvent.paste(screen.getByLabelText('Message'), { clipboardData: { files: [photo] } })
    expect(await screen.findByRole('button', { name: 'Remove shot.png' })).toBeTruthy()
    fireEvent.click(screen.getByLabelText('Send'))   // no text needed with a file
    await waitFor(() => expect(calls.some((c) => c.path.endsWith('/prompt') && c.body.files?.[0]?.name === 'shot.png')).toBe(true))
    const sent = calls.find((c) => c.path.endsWith('/prompt'))!.body
    expect([sent.text, sent.files[0].mime, atob(sent.files[0].data)]).toEqual(['', 'image/png', 'PNGDATA'])
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Remove shot.png' })).toBeNull())
  })

  it('files the agent wrote or names can be downloaded to this device', async () => {
    const made: string[] = []
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} }))
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { made.push(this.download) })
    render(<Agents />)
    fireEvent.click(await screen.findByText('Fix the build'))
    fireEvent.click(await screen.findByRole('button', { name: 'Download notes.md' }))
    await waitFor(() => expect(calls.some((c) => c.path.includes('/file?') && c.path.includes(encodeURIComponent('/home/me/code/notes.md')))).toBe(true))
    fireEvent.click(screen.getByRole('button', { name: 'Download docs/report.pdf' }))
    await waitFor(() => expect(made).toContain('report.pdf'))
    click.mockRestore()
  })

  it('runs a slash command picked from the list', async () => {
    render(<Agents />)
    fireEvent.click(await screen.findByText('Fix the build'))
    await screen.findByText('answer')
    const box = screen.getByLabelText('Message')
    fireEvent.change(box, { target: { value: '/rev' } })
    expect(await screen.findByRole('listbox', { name: 'Commands' })).toBeTruthy()
    fireEvent.keyDown(box, { key: 'Enter' })
    expect((box as HTMLTextAreaElement).value).toBe('/review ')
    fireEvent.change(box, { target: { value: '/review last commit' } })
    fireEvent.keyDown(box, { key: 'Enter' })
    await waitFor(() => expect(calls.some((c) => c.path === `/agents/0123abcd/sessions/${S}/command`)).toBe(true))
    expect(calls.find((c) => c.path.endsWith('/command'))!.body).toMatchObject({ command: 'review', arguments: 'last commit', client: 'opencode' })
  })

  it('comes back to the session that was open', async () => {
    const first = render(<Agents />)
    fireEvent.click(await screen.findByText('Fix the build'))
    await screen.findByText('answer')
    first.unmount()
    render(<Agents />)
    expect(await screen.findByText('answer')).toBeTruthy()
  })

  it('deletes a session after asking', async () => {
    render(<Agents />)
    await screen.findByText('Fix the build')
    fireEvent.click(screen.getByLabelText('Delete Fix the build'))
    await answer(true, /Delete “Fix the build”/)
    await waitFor(() => expect(calls.some((c) => c.method === 'DELETE' && c.path.startsWith(`/agents/0123abcd/sessions/${S}?`))).toBe(true))
  })

  it('switches to Claude Code sessions', async () => {
    render(<Agents />)
    fireEvent.click(await screen.findByRole('tab', { name: 'Claude Code' }))
    await waitFor(() => expect(calls.some((c) => c.path.includes('/sessions?') && c.path.includes('client=claude'))).toBe(true))
  })

  it('through Remote with the switch off, it says so and shows no chat', async () => {
    settings = { ...settings, from_remote: true, remote: false }
    render(<Agents />)
    expect(await screen.findByText(/works only on the computer itself/)).toBeTruthy()
    expect(screen.queryByLabelText('Session list')).toBeNull()
    expect(screen.queryByLabelText('Access settings')).toBeNull()
  })

  it('without a runner, it tells how to start one', async () => {
    settings = { ...settings, runners: [] }
    render(<Agents />)
    expect(await screen.findByText(/No runner connected/)).toBeTruthy()
  })

  it('never offers Always allow through Remote', () => {
    const p = { id: 'per_1', sessionID: S, permission: 'bash', patterns: ['ls'] }
    const { rerender } = render(<PermissionCard permission={p} remote={false} onReply={() => {}} />)
    expect(screen.queryByText('Always allow')).toBeTruthy()
    rerender(<PermissionCard permission={p} remote onReply={() => {}} />)
    expect(screen.queryByText('Always allow')).toBeNull()
  })
})
