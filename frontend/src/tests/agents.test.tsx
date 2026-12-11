// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { highlight, langOf } from '../components/chatHighlight'
import { actionsLabel, ChatFiles, itemsOf, TurnView, turnsOf } from '../components/chatThread'
import { blocks, Markdown } from '../components/markdown'
import Agents, { allowedFolder, Composer, keepModel, longPaste, modelGroups, PermissionCard, type AgentSettings } from '../pages/Agents'
import { useState } from 'react'
import { dictated } from '../hooks/useDictation'
import { applyEvent, builtins, chooseEffort, effortChoices, effortsOf, emptyChat, lastEffort, lastModel, matchCommands, mergeMessages, modesFor, parseInput, placeholderTitle, titleFrom, toolLabel, visibleText, type ChatState } from '../services/agentChat'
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
  it('shows the conversation even when OpenCode cannot list the requests waiting', async () => {
    const real = globalThis.fetch as unknown as (url: string, init: RequestInit) => Promise<Response>
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => (url.includes('/permissions?')
      ? new Response(JSON.stringify({ detail: 'OpenCode answered 400.' }), { status: 502, headers: { 'content-type': 'application/json' } })
      : real(url, init))))
    render(<Agents />)
    fireEvent.click(await screen.findByText('Fix the build'))
    expect(await screen.findByText('answer')).toBeTruthy()
    expect(screen.queryByText(/OpenCode answered 400/)).toBeNull()
  })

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

  it('a file the agent wrote opens in a preview with Download; file names in the text get no button', async () => {
    const made: string[] = []
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} }))
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { made.push(this.download) })
    render(<Agents />)
    fireEvent.click(await screen.findByText('Fix the build'))
    await screen.findByText('docs/report.pdf')
    expect(screen.queryByRole('button', { name: /report\.pdf/ })).toBeNull()
    fireEvent.click(await screen.findByRole('button', { name: 'Open notes.md' }))
    const preview = await screen.findByRole('dialog', { name: 'Preview of notes.md' })
    await waitFor(() => expect(calls.some((c) => c.path.includes('/file?') && c.path.includes(encodeURIComponent('/home/me/code/notes.md')) && c.path.endsWith('&inline=1'))).toBe(true))
    expect(await within(preview).findByText('PDFDATA')).toBeTruthy()   // named .md: shown as Markdown, whatever the type   // a .md file: shown as Markdown
    fireEvent.click(within(preview).getByRole('button', { name: 'Download' }))
    await waitFor(() => expect(made).toContain('report.pdf'))   // the name the server gives
    expect(calls.filter((c) => c.path.includes('/file?')).at(-1)!.path.includes('inline')).toBe(false)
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

/** A stand-in for the browser's EventSource: tests send the stream's events by hand. */
class FakeSource {
  static last: FakeSource | null = null
  listeners: Record<string, ((e: MessageEvent) => void)[]> = {}
  onerror: (() => void) | null = null
  onopen: (() => void) | null = null
  constructor() { FakeSource.last = this }
  addEventListener(type: string, f: (e: MessageEvent) => void) { (this.listeners[type] ??= []).push(f) }
  close() {}
  emit(type: string, data: unknown = {}) { act(() => { this.listeners[type]?.forEach((f) => f({ data: JSON.stringify(data) } as MessageEvent)) }) }
}
const part = (id: string, text: string) => ({ runner: '0123abcd', event: ev('message.part.updated', { part: { id, messageID: 'msg_a', sessionID: S, type: 'text', text } }) })

describe('chat thread', () => {
  const msg = (id: string, parts: any[]) => ({ info: { id, sessionID: S, role: 'assistant' as const }, parts })
  const tool = (id: string, status: string, command: string) => ({ id, messageID: 'm', type: 'tool', tool: 'bash', state: { status, input: { command } } })

  it('groups the tool calls and thinking of a turn into one row, texts stay visible', () => {
    const messages = [
      msg('m1', [{ id: 's', messageID: 'm1', type: 'step-start' }, tool('t1', 'completed', 'ls'), { id: 'r', messageID: 'm1', type: 'reasoning', text: 'hmm' }]),
      msg('m2', [tool('t2', 'completed', 'npm test'), { id: 'x', messageID: 'm2', type: 'text', text: 'All **green**' }]),
    ]
    const turns = turnsOf(messages)
    expect(turns).toHaveLength(1)
    const items = itemsOf(messages)
    expect(items.map((i) => i.kind)).toEqual(['actions', 'text'])
    expect(items[0].kind === 'actions' && items[0].parts.map((p) => p.id)).toEqual(['t1', 'r', 't2'])
    expect(actionsLabel((items[0] as any).parts, false)).toMatchObject({ label: 'Ran 2 actions', latest: null })
    const unfinished = [tool('a', 'completed', 'ls'), tool('b', 'running', 'npm run build')]
    expect(actionsLabel(unfinished, true)).toMatchObject({ label: 'Working… 2 actions', latest: 'bash · npm run build' })
    expect(actionsLabel(unfinished, false)).toMatchObject({ label: 'Ran 2 actions', latest: null, working: false })   // its turn is over
    render(<TurnView turn={turns[0]} live={false} />)
    expect(screen.getByText('green')).toBeTruthy()
    expect(screen.queryByText('bash · npm test')).toBeNull()   // folded
    const group = screen.getByText('Ran 2 actions').closest('details')!
    group.open = true
    fireEvent(group, new Event('toggle'))
    expect(screen.getByText('bash · npm test')).toBeTruthy()   // each call, still foldable
    expect(screen.getByText('Thinking')).toBeTruthy()
  })

  it('copies a reply as Markdown and a code block as it is', async () => {
    const writeText = vi.fn(async () => {})
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    render(<Agents />)
    fireEvent.click(await screen.findByText('Fix the build'))
    fireEvent.click(await screen.findByRole('button', { name: 'Copy reply' }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('Earlier **answer**, see `docs/report.pdf`'))
    cleanup()
    render(<Markdown text={'Run:\n```ts\nconst a = 1\n  return a\n```'} />)
    fireEvent.click(screen.getByRole('button', { name: 'Copy code' }))
    await waitFor(() => expect(writeText).toHaveBeenLastCalledWith('const a = 1\n  return a'))
    expect(await screen.findByText('Copied')).toBeTruthy()
  })

  it('colours a TypeScript snippet without changing its text', () => {
    const code = 'const total: number = add(1, "a") // sum\nif (ok) return null'
    const tokens = highlight(code, 'ts')
    expect(tokens.map((t) => t[1]).join('')).toBe(code)
    expect(tokens).toEqual(expect.arrayContaining([['kw', 'const'], ['fn', 'add'], ['num', '1'], ['str', '"a"'], ['com', '// sum'], ['lit', 'null']]))
    expect(highlight('plain', 'klingon')).toEqual([[null, 'plain']])
  })
})

describe('chat page, live', () => {
  it('follows new output only at the end, with a button to jump there', async () => {
    vi.stubGlobal('EventSource', FakeSource)
    render(<Agents />)
    fireEvent.click(await screen.findByText('Fix the build'))
    await screen.findByText('answer')
    const el = document.querySelector('.chat-scroll') as HTMLElement
    let top = 0
    let height = 1000
    Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => height })
    Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => 200 })
    Object.defineProperty(el, 'scrollTop', { configurable: true, get: () => top, set: (v: number) => { top = v } })
    top = 100
    fireEvent.scroll(el)   // the person scrolled up to read
    expect(screen.getByRole('button', { name: 'Jump to latest' })).toBeTruthy()
    height = 1400
    FakeSource.last!.emit('event', part('p9', 'More'))
    expect(await screen.findByText('More')).toBeTruthy()
    expect(top).toBe(100)   // stays where it was
    fireEvent.click(screen.getByRole('button', { name: 'Jump to latest' }))
    expect(top).toBe(1400)
    fireEvent.scroll(el)
    expect(screen.queryByRole('button', { name: 'Jump to latest' })).toBeNull()
    height = 1800
    FakeSource.last!.emit('event', part('p10', 'Even more'))
    await screen.findByText('Even more')
    expect(top).toBe(1800)   // at the end: it follows
    top = 100
    fireEvent.scroll(el)
    height = 2000
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'next' } })
    fireEvent.click(screen.getByLabelText('Send'))
    await waitFor(() => expect(top).toBe(2000))   // sending brings the end into view
  })

  it('a long paste becomes a text file of the message', async () => {
    render(<Agents />)
    fireEvent.click(await screen.findByText('Fix the build'))
    await screen.findByText('answer')
    const long = Array.from({ length: 80 }, (_, i) => `line ${i} ünïcode`).join('\n')
    expect(longPaste(long)).toBe(true)
    expect(longPaste('short')).toBe(false)
    fireEvent.paste(screen.getByLabelText('Message'), { clipboardData: { files: [], getData: () => long } })
    const chip = await screen.findByRole('button', { name: 'View pasted text' })
    expect(chip.textContent).toContain('Pasted text · 80 lines')
    expect((screen.getByLabelText('Message') as HTMLTextAreaElement).value).toBe('')
    fireEvent.click(chip)
    expect(await screen.findByRole('dialog', { name: 'Pasted text' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    fireEvent.click(screen.getByLabelText('Send'))
    await waitFor(() => expect(calls.some((c) => c.path.endsWith('/prompt'))).toBe(true))
    const f = calls.find((c) => c.path.endsWith('/prompt'))!.body.files[0]
    expect([f.name, f.mime]).toEqual(['pasted-1.txt', 'text/plain'])
    expect(new TextDecoder().decode(Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0)))).toBe(long)
  })

  it('waits for the models while the runner reloads them, then asks for them again', async () => {
    vi.stubGlobal('EventSource', FakeSource)
    render(<Agents />)
    fireEvent.click(await screen.findByText('Fix the build'))
    await screen.findByText('answer')
    const asked = () => calls.filter((c) => c.path.includes('/models?')).length
    const before = asked()
    FakeSource.last!.emit('models', { runner: 'other', client: 'opencode', state: 'reloading' })
    expect(screen.queryByText('Loading models…')).toBeNull()
    FakeSource.last!.emit('models', { runner: '0123abcd', client: 'opencode', state: 'reloading' })
    expect(screen.getByText('Loading models…')).toBeTruthy()
    expect((screen.getByLabelText('Message') as HTMLTextAreaElement).disabled).toBe(true)
    FakeSource.last!.emit('models', { runner: '0123abcd', client: 'opencode', state: 'ready' })
    await waitFor(() => expect(screen.queryByText('Loading models…')).toBeNull())
    expect(asked()).toBe(before + 1)
    expect(screen.getByLabelText('Model').textContent).toContain('Autoswitch')   // the choice kept
  })

  it('reopening a session keeps its own permission mode; a new one always starts in Ask', async () => {
    vi.stubGlobal('EventSource', FakeSource)
    sessions = [{ ...sessions[0], mode: 'acceptEdits' } as any]
    render(<Agents />)
    fireEvent.click(await screen.findByText('Fix the build'))
    await screen.findByText('answer')
    const mode = () => screen.getByRole('button', { name: 'Permissions' }).textContent
    expect(mode()).toContain('Accept edits')
    FakeSource.last!.emit('reload')   // asked again, never reset to ask
    await waitFor(() => expect(calls.filter((c) => c.path.includes('/messages')).length).toBe(2))
    expect(screen.getByText('answer')).toBeTruthy()
    expect(mode()).toContain('Accept edits')
    fireEvent.click(screen.getByRole('button', { name: 'Permissions' }))
    fireEvent.click(await screen.findByText('Bypass permissions'))
    await waitFor(() => expect(calls.some((c) => c.method === 'PATCH' && c.body.mode === 'bypass')).toBe(true))
    fireEvent.click(within(screen.getByLabelText('Session list')).getByText('Fix the build'))   // opened again: the list knows its new mode
    await waitFor(() => expect(mode()).toContain('Bypass'))
    fireEvent.click(screen.getByRole('button', { name: 'New session in code' }))
    expect(mode()).toContain('Ask')
  })

  it('restarts Claude Code too, after asking', async () => {
    render(<Agents />)
    fireEvent.click(await screen.findByRole('tab', { name: 'Claude Code' }))
    fireEvent.click(await screen.findByRole('button', { name: /Restart Claude Code/ }))
    await answer(true, /Restart Claude Code\?/)
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.path === '/agents/0123abcd/reload' && c.body?.client === 'claude')).toBe(true))
  })

  it('a model of your own Claude plan that is gone becomes the first one of your plan', () => {
    const models = { default: {}, providers: [{ id: 'fam-autoswitch', name: 'OpenCode Harbor', models: [{ id: 'och-autoswitch', name: 'Autoswitch' }] },
      { id: 'claude', name: 'Your Claude account', models: [{ id: 'own:opus', name: 'Opus (latest)' }, { id: 'own:sonnet', name: 'Sonnet (latest)' }] }] }
    expect(keepModel(models, 'claude', '')).toBe('own:opus')
    expect(keepModel(models, 'claude', 'own:claude-gone-1')).toBe('own:opus')
    expect(keepModel(models, 'claude', 'own:sonnet')).toBe('own:sonnet')
    expect(keepModel(models, 'claude', 'och-gone')).toBe('och-autoswitch')
  })
})

describe('review fixes', () => {
  const msg = (id: string, role: 'user' | 'assistant', parts: any[], created = 1) => ({ info: { id, sessionID: S, role, time: { created } }, parts })

  it('a call left unfinished in a finished turn shows as stopped, not spinning', () => {
    const turn = turnsOf([msg('m1', 'assistant', [{ id: 't', messageID: 'm1', type: 'tool', tool: 'bash', state: { status: 'running', input: { command: 'sleep 9' } } }])])[0]
    render(<TurnView turn={turn} live={false} />)
    const group = screen.getByText('Ran 1 action').closest('details')!
    expect(group.querySelector('.spin')).toBeNull()
    group.open = true
    fireEvent(group, new Event('toggle'))
    expect(screen.getByText('stopped')).toBeTruthy()
    expect(document.querySelector('.spin')).toBeNull()
  })

  it('a file the chat cannot reach is only a name, never a dead button', () => {
    const turn = turnsOf([msg('u', 'user', [{ id: 'f', messageID: 'u', type: 'file', filename: 'brief.docx', mime: 'application/msword' }])])[0]
    render(<ChatFiles.Provider value={() => {}}><TurnView turn={turn} live={false} /></ChatFiles.Provider>)
    expect(screen.getByText('brief.docx')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /brief\.docx/ })).toBeNull()
  })

  it('the highlighter stays fast on hostile input and knows no language named like an object key', () => {
    for (const [code, lang] of [['a'.repeat(59_000), 'html'], ['a'.repeat(59_000), 'css'], ['['.repeat(59_000), 'md'], ['**'.repeat(29_000), 'md'],
      ['`'.repeat(59_000), 'md'], ['x='.repeat(29_000), 'html'], ['a:'.repeat(29_000), 'css'], ['"'.repeat(59_000), 'json'], ['/*'.repeat(29_000), 'ts']]) {
      const t = performance.now()
      const tokens = highlight(code, lang)
      expect(performance.now() - t, `${lang} ${code.slice(0, 4)}`).toBeLessThan(200)
      expect(tokens.map((x) => x[1]).join('')).toBe(code)
    }
    expect(langOf('constructor')).toBe('')
    expect(langOf('__proto__')).toBe('')
    expect(highlight('x', 'constructor')).toEqual([[null, 'x']])
    expect(highlight('/* one\ntwo */ x', 'ts')[0]).toEqual(['com', '/* one\ntwo */'])   // a comment over several lines
  })

  it('asked again mid-reply, keeps what streamed and the message being written', () => {
    const fetched = [msg('u', 'user', [{ id: 'a', messageID: 'u', type: 'text', text: 'hi' }], 1), msg('r', 'assistant', [{ id: 'b', messageID: 'r', type: 'text', text: 'Hel' }], 2)]
    const shown = [msg('u', 'user', [{ id: 'a', messageID: 'u', type: 'text', text: 'hi' }], 1), msg('r', 'assistant', [{ id: 'b', messageID: 'r', type: 'text', text: 'Hello wor' }], 2),
      msg('r2', 'assistant', [{ id: 'c', messageID: 'r2', type: 'text', text: 'more' }], 3)]
    const merged = mergeMessages(fetched, shown)
    expect(merged.map((m) => m.info.id)).toEqual(['u', 'r', 'r2'])
    expect(merged[1]).toBe(shown[1])   // further on screen
    expect(merged[0]).toBe(fetched[0])
  })

  it('a reconnect mid-reply does not drop the message being written, and asks again when the turn ends', async () => {
    vi.stubGlobal('EventSource', FakeSource)
    render(<Agents />)
    fireEvent.click(await screen.findByText('Fix the build'))
    await screen.findByText('answer')
    const src = FakeSource.last!
    src.emit('event', { runner: '0123abcd', event: ev('session.status', { sessionID: S, status: { type: 'busy' } }) })
    src.emit('event', { runner: '0123abcd', event: ev('message.updated', { info: { id: 'msg_b', sessionID: S, role: 'assistant', time: { created: 5 } } }) })
    src.emit('event', { runner: '0123abcd', event: ev('message.part.updated', { part: { id: 'pb', messageID: 'msg_b', sessionID: S, type: 'text', text: 'Half a reply' } }) })
    sessions = [{ ...sessions[0], status: 'busy' }]
    const asked = () => calls.filter((c) => c.path.includes('/messages')).length
    act(() => { src.onerror?.(); src.onopen?.() })
    await waitFor(() => expect(asked()).toBe(2))
    await waitFor(() => expect(calls.filter((c) => c.path.includes('/sessions?')).length).toBeGreaterThan(1))
    await new Promise((r) => setTimeout(r, 20))
    expect(screen.getByText('Half a reply')).toBeTruthy()
    expect(screen.getByText('answer')).toBeTruthy()
    sessions = [{ ...sessions[0], status: 'idle' }]
    src.emit('event', { runner: '0123abcd', event: ev('session.idle', { sessionID: S }) })
    await waitFor(() => expect(asked()).toBe(3))
  })

  it('the mode of a session does not go on to another app or a new session, nor bypass through Remote without its switch', async () => {
    sessions = [{ ...sessions[0], mode: 'acceptEdits' } as any]
    render(<Agents />)
    fireEvent.click(await screen.findByText('Fix the build'))
    await screen.findByText('answer')
    const mode = () => screen.getByRole('button', { name: 'Permissions' }).textContent
    expect(mode()).toContain('Accept edits')
    fireEvent.click(screen.getByRole('tab', { name: 'Claude Code' }))
    fireEvent.click(await screen.findByRole('tab', { name: 'OpenCode' }))
    fireEvent.click(await screen.findByRole('button', { name: 'New session in code' }))
    expect(mode()).toContain('Ask')
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'hello there' } })
    fireEvent.click(screen.getByLabelText('Send'))
    await waitFor(() => expect(calls.some((c) => c.path.endsWith('/prompt'))).toBe(true))
    expect(calls.find((c) => c.path.endsWith('/prompt'))!.body.mode).toBe('ask')
    cleanup()
    settings = { ...settings, from_remote: true, remote: true, remote_bypass: false }
    sessions = [{ ...sessions[0], mode: 'bypass' } as any]
    render(<Agents />)
    fireEvent.click(await screen.findByText('Fix the build'))
    await screen.findByText('answer')
    expect(mode()).toContain('Ask')
  })

  it('while models load only the message box waits; restarting clears the working marks', async () => {
    vi.stubGlobal('EventSource', FakeSource)
    render(<Agents />)
    fireEvent.click(await screen.findByText('Fix the build'))
    await screen.findByText('answer')
    const src = FakeSource.last!
    src.emit('event', { runner: '0123abcd', event: ev('session.status', { sessionID: S, status: { type: 'busy' } }) })
    expect(screen.getByLabelText('Stop')).toBeTruthy()
    src.emit('models', { runner: '0123abcd', client: 'opencode', state: 'reloading' })
    expect(screen.getByText('Loading models…').closest('.chat-bottom')).toBeTruthy()   // not over the thread
    fireEvent.click(screen.getByText('Allow once'))   // permission cards still answer
    await waitFor(() => expect(calls.some((c) => c.path.includes('/permissions/per_9'))).toBe(true))
    expect(within(screen.getByLabelText('Session list')).getByLabelText('working')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Restart OpenCode/ }))
    await answer(true)
    await waitFor(() => expect(screen.queryByLabelText('Stop')).toBeNull())
    expect(screen.queryByText('Working…')).toBeNull()
    expect(within(screen.getByLabelText('Session list')).queryByLabelText('working')).toBeNull()
  })
})

describe('second review fixes', () => {
  const msg = (id: string, role: 'user' | 'assistant', parts: any[], created = 1) => ({ info: { id, sessionID: S, role, time: { created } }, parts })
  const text = (id: string, t: string) => ({ id: `${id}-0`, messageID: id, type: 'text', text: t })

  it('a reply read again does not double the message the person sent live under another id', () => {
    const fetched = [msg('uuid-1', 'user', [text('uuid-1', 'run the tests')], 1), msg('uuid-2', 'user', [{ id: 'f', messageID: 'uuid-2', type: 'file', filename: 'image' }], 3)]
    const shown = [msg('user-111', 'user', [text('user-111', 'run the tests ')], 1), msg('msg_a', 'assistant', [text('msg_a', 'Running…')], 2),
      msg('user-222', 'user', [{ id: 'g', messageID: 'user-222', type: 'file', filename: 'shot.png' }], 3), msg('user-333', 'user', [text('user-333', 'and lint')], 4)]
    const merged = mergeMessages(fetched, shown)
    expect(merged.map((m) => m.info.id)).toEqual(['uuid-1', 'msg_a', 'uuid-2', 'user-333'])   // only the one not in the answer stays
  })

  async function heldPage() {
    vi.stubGlobal('EventSource', FakeSource)
    let release = () => {}
    const gate = new Promise<void>((r) => { release = r })
    let hold = false
    let held = 0
    const stubbed = globalThis.fetch
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      if (hold && url.includes('/messages')) { held++; await gate }
      return stubbed(url, init)
    })
    render(<Agents />)
    fireEvent.click(await screen.findByText('Fix the build'))
    await screen.findByText('answer')
    const src = FakeSource.last!
    src.emit('event', { runner: '0123abcd', event: ev('session.status', { sessionID: S, status: { type: 'busy' } }) })
    sessions = [{ ...sessions[0], status: 'busy' }]   // the list the refetch gets is already old when it arrives
    hold = true
    act(() => { src.onerror?.(); src.onopen?.() })
    await waitFor(() => expect(held).toBe(1))   // asked again, the answer still on its way
    return { src, release }
  }

  it('a turn that ends while the session is asked again stays ended', async () => {
    const { src, release } = await heldPage()
    src.emit('event', { runner: '0123abcd', event: ev('session.idle', { sessionID: S }) })
    release()
    await waitFor(() => expect(calls.filter((c) => c.path.includes('/messages')).length).toBe(2))
    await new Promise((r) => setTimeout(r, 30))
    expect(screen.queryByText('Working…')).toBeNull()
    expect(screen.queryByLabelText('Stop')).toBeNull()
    expect(within(screen.getByLabelText('Session list')).queryByLabelText('working')).toBeNull()
  })

  it('a mode chosen while the session is asked again is not put back by the answer', async () => {
    sessions = [{ ...sessions[0], mode: 'acceptEdits' } as any]
    const { release } = await heldPage()
    const mode = () => screen.getByRole('button', { name: 'Permissions' }).textContent
    expect(mode()).toContain('Accept edits')
    fireEvent.click(screen.getByRole('button', { name: 'Permissions' }))
    fireEvent.click(await screen.findByText('Ask permissions'))
    expect(mode()).toContain('Ask')
    release()
    await new Promise((r) => setTimeout(r, 50))
    expect(mode()).toContain('Ask')
    fireEvent.click(within(screen.getByLabelText('Session list')).getByText('Fix the build'))   // the list kept the new one too
    await waitFor(() => expect(mode()).toContain('Ask'))
  })
})

describe('effort', () => {
  const models = { default: {}, providers: [
    { id: 'p', name: 'P', models: [{ id: 'm', name: 'M', efforts: ['low', 'medium', 'high'] }, { id: 'n', name: 'N' }, { id: 'v', name: 'V', efforts: ['low', 'high'] }] },
    { id: 'claude', name: 'Your Claude account', models: [{ id: 'own:opus', name: 'Opus', efforts: ['low', 'medium', 'high', 'xhigh', 'max'] }] }] }

  it('belongs to the model chosen, starts on medium, else on no level at all', () => {
    expect(effortsOf(models, 'opencode', 'p/m')).toEqual(['low', 'medium', 'high'])
    expect(effortsOf(models, 'opencode', 'p/n')).toEqual([])
    expect(effortsOf(models, 'claude', 'own:opus')).toHaveLength(5)
    expect(effortsOf(null, 'claude', 'own:opus')).toEqual([])
    expect(chooseEffort(['low', 'medium', 'high'])).toBe('medium')
    expect(chooseEffort(['low', 'medium', 'high'], undefined, 'max', 'high')).toBe('high')   // the first one the model offers
    expect(effortChoices(['low', 'high'])).toEqual(['', 'low', 'high'])
    expect(chooseEffort(['low', 'high'])).toBe('')   // "Default": no variant sent
    expect(chooseEffort([], 'high')).toBe('')
    expect(lastEffort([{ info: { id: 'u', sessionID: S, role: 'user', variant: 'high' }, parts: [] },
      { info: { id: 'a', sessionID: S, role: 'assistant' }, parts: [] }])).toBe('high')
  })

  function withModels(list: unknown) {
    const before = fetch
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => (url.includes('/models?')
      ? new Response(JSON.stringify(list), { status: 200, headers: { 'content-type': 'application/json' } }) : before(url, init))))
  }

  it('is offered only for a model that has levels, sent with the message and remembered per model and session', async () => {
    withModels({ default: {}, providers: [{ id: 'fam-autoswitch', name: 'OpenCode Harbor', models: [{ id: 'och-autoswitch', name: 'Autoswitch', efforts: ['low', 'medium', 'high'] }] },
      { id: 'onprem', name: 'Team OnPremise', models: [{ id: 'qwen-coder', name: 'Qwen Coder' }] }] })
    render(<Agents />)
    fireEvent.click(await screen.findByText('Fix the build'))
    const chip = await screen.findByRole('button', { name: 'Effort' })
    expect(chip.textContent).toContain('Medium')
    fireEvent.click(chip)
    fireEvent.click(screen.getByRole('option', { name: /^High/ }))
    expect(screen.getByRole('button', { name: 'Effort' }).textContent).toContain('High')
    const memory = JSON.parse(localStorage.getItem('och-chat-state')!)
    expect(memory.effort['opencode|fam-autoswitch/och-autoswitch']).toBe('high')
    expect(memory.sessionEffort[S]).toBe('high')
    // A model without levels: no selector. Back to the first one, its level is still the one chosen.
    fireEvent.click(screen.getByRole('button', { name: 'Model' }))
    fireEvent.click(await screen.findByText('Qwen Coder'))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Effort' })).toBeNull())
    fireEvent.click(screen.getByRole('button', { name: 'Model' }))
    fireEvent.click(await screen.findByRole('option', { name: /^Autoswitch/ }))
    expect((await screen.findByRole('button', { name: 'Effort' })).textContent).toContain('High')
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'think hard' } })
    fireEvent.click(screen.getByLabelText('Send'))
    await waitFor(() => expect(calls.some((c) => c.path.endsWith('/prompt'))).toBe(true))
    expect(calls.find((c) => c.path.endsWith('/prompt'))!.body.effort).toBe('high')
  })

  it("Claude Code: your own models have levels, medium first; this app's do not", async () => {
    localStorage.setItem('och-chat-state', JSON.stringify({ client: 'claude' }))
    withModels({ default: {}, providers: [{ id: 'claude', name: 'Your Claude account', models: [{ id: 'own:opus', name: 'Opus', efforts: ['low', 'medium', 'high', 'xhigh', 'max'] }] },
      { id: 'fam-x', name: 'OCH - X', models: [{ id: 'x', name: 'X' }] }] })
    render(<Agents />)
    const chip = await screen.findByRole('button', { name: 'Effort' })
    expect(chip.textContent).toContain('Medium')
    fireEvent.click(chip)
    expect(screen.getAllByRole('option')).toHaveLength(5)   // no "Default": the model has medium
    fireEvent.click(screen.getByRole('option', { name: /^Extra high/ }))
    expect(screen.getByRole('button', { name: 'Effort' }).textContent).toContain('XHigh')
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'hi' } })
    fireEvent.click(screen.getByLabelText('Send'))
    await waitFor(() => expect(calls.some((c) => c.path.endsWith('/prompt'))).toBe(true))
    const sent = calls.find((c) => c.path.endsWith('/prompt'))!.body
    expect([sent.client, sent.model, sent.effort]).toEqual(['claude', 'own:opus', 'xhigh'])
    expect(JSON.parse(localStorage.getItem('och-chat-state')!).sessionEffort.ses_new).toBe('xhigh')   // the new session keeps it
    fireEvent.click(screen.getByRole('button', { name: 'Model' }))
    fireEvent.click(await screen.findByRole('option', { name: 'X' }))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Effort' })).toBeNull())
  })
})

/** A fake of the browser's speech recognition: the test says what it heard. */
class FakeSpeech {
  static last: FakeSpeech | null = null
  continuous = false; interimResults = false; lang = ''
  started = false; stopped = false; aborted = false
  onresult: ((e: unknown) => void) | null = null
  onerror: ((e: unknown) => void) | null = null
  onend: (() => void) | null = null
  constructor() { FakeSpeech.last = this }
  start() { this.started = true }
  stop() { this.stopped = true }
  abort() { this.aborted = true }
  hear(...pieces: [string, boolean][]) {
    const results = pieces.map(([transcript, isFinal]) => Object.assign([{ transcript }], { isFinal }))
    act(() => this.onresult?.({ results }))
  }
}

function Box({ onSend = () => {} }: { onSend?: () => void }) {
  const [v, setV] = useState('Hello')
  return <Composer value={v} onChange={setV} onSend={onSend} onStop={() => {}} busy={false} disabled={false} />
}

describe('voice dictation', () => {
  beforeEach(() => { FakeSpeech.last = null; vi.stubGlobal('SpeechRecognition', FakeSpeech) })

  it('writes what is heard after what was typed: guesses live, final words kept', () => {
    render(<Box />)
    const mic = screen.getByRole('button', { name: 'Dictate' })
    expect(mic.getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(mic)
    const rec = FakeSpeech.last!
    expect([rec.started, rec.continuous, rec.interimResults, rec.lang]).toEqual([true, true, true, navigator.language])
    expect(screen.getByRole('button', { name: 'Stop dictation' }).getAttribute('aria-pressed')).toBe('true')
    const box = screen.getByLabelText('Message') as HTMLTextAreaElement
    rec.hear(['wor', false])
    expect(box.value).toBe('Hello wor')
    rec.hear(['world', true], ['and more', false])
    expect(box.value).toBe('Hello world and more')
    fireEvent.click(screen.getByRole('button', { name: 'Stop dictation' }))
    expect(rec.stopped).toBe(true)
    act(() => rec.onend?.())
    expect(box.value).toBe('Hello world')   // the words still being guessed are dropped
    expect(screen.getByRole('button', { name: 'Dictate' }).getAttribute('aria-pressed')).toBe('false')
  })

  it('Esc stops; sending ends it without writing anything more', () => {
    const onSend = vi.fn()
    render(<Box onSend={onSend} />)
    fireEvent.click(screen.getByRole('button', { name: 'Dictate' }))
    const rec = FakeSpeech.last!
    fireEvent.keyDown(screen.getByLabelText('Message'), { key: 'Escape' })
    expect(rec.stopped).toBe(true)
    act(() => rec.onend?.())
    fireEvent.click(screen.getByRole('button', { name: 'Dictate' }))
    const again = FakeSpeech.last!
    again.hear(['send this', true])
    fireEvent.click(screen.getByLabelText('Send'))
    expect(onSend).toHaveBeenCalledTimes(1)
    expect(again.aborted).toBe(true)
    expect(screen.getByRole('button', { name: 'Dictate' })).toBeTruthy()
  })

  it('says when the microphone is blocked, and is hidden where the browser has no speech recognition', () => {
    render(<Box />)
    fireEvent.click(screen.getByRole('button', { name: 'Dictate' }))
    act(() => FakeSpeech.last!.onerror?.({ error: 'not-allowed' }))
    act(() => FakeSpeech.last!.onend?.())
    expect(screen.getByRole('alert').textContent).toBe('Microphone blocked: allow it in the browser')
    cleanup()
    vi.unstubAllGlobals()
    render(<Box />)
    expect(screen.queryByRole('button', { name: 'Dictate' })).toBeNull()
  })

  it('joins the words heard to the text before them', () => {
    const r = (...p: [string, boolean][]) => Object.assign(p.map(([transcript, isFinal]) => Object.assign([{ transcript }], { isFinal })), {})
    expect(dictated('', r(['hi', true]))).toEqual({ kept: 'hi', text: 'hi' })
    expect(dictated('Note: ', r(['one', true], [' two', true], ['thr', false]))).toEqual({ kept: 'Note: one two', text: 'Note: one two thr' })
  })
})

describe('send and stop buttons', () => {
  it('Send is muted while there is nothing to send; Stop shows while a turn runs', () => {
    const { rerender } = render(<Composer value="" onChange={() => {}} onSend={() => {}} onStop={() => {}} busy={false} disabled={false} />)
    expect((screen.getByLabelText('Send') as HTMLButtonElement).disabled).toBe(true)
    rerender(<Composer value="go" onChange={() => {}} onSend={() => {}} onStop={() => {}} busy={false} disabled={false} />)
    expect((screen.getByLabelText('Send') as HTMLButtonElement).disabled).toBe(false)
    const onStop = vi.fn()
    rerender(<Composer value="go" onChange={() => {}} onSend={() => {}} onStop={onStop} busy disabled={false} />)
    expect(screen.queryByLabelText('Send')).toBeNull()
    fireEvent.click(screen.getByLabelText('Stop'))
    expect(onStop).toHaveBeenCalled()
  })
})

describe('a compacted session', () => {
  it("OpenCode's summary is folded, and its markers are not drawn as your messages", async () => {
    const { turnsOf, itemsOf } = await import('../components/chatThread')
    const msg = (id: string, role: 'user' | 'assistant', parts: object[], info: object = {}) =>
      ({ info: { id, sessionID: 's', role, ...info }, parts: parts.map((p, i) => ({ id: `${id}-${i}`, messageID: id, ...p })) }) as never
    const messages = [
      msg('u1', 'user', [{ type: 'text', text: 'hola' }]),
      msg('u2', 'user', [{ type: 'compaction', auto: true }]),
      msg('a1', 'assistant', [{ type: 'text', text: '## Objective\nlong summary' }], { summary: true, mode: 'compaction' }),
      msg('u3', 'user', [{ type: 'text', text: 'Continue if you have next steps', synthetic: true }]),
      msg('a2', 'assistant', [], { error: { name: 'APIError', data: { message: 'no tools' } } }),
    ]
    const turns = turnsOf(messages)
    expect(turns.map((t) => t.user)).toEqual([true, false])   // "hola", then one reply
    expect(itemsOf(turns[1].messages).map((i) => i.kind)).toEqual(['summary', 'error'])
  })
})

describe('switching between OpenCode and Claude Code', () => {
  it("a session id of the other client is never sent (the server answered 'Bad session id')", async () => {
    const { fitsClient } = await import('../pages/Agents')
    expect(fitsClient('ses_abc123', 'opencode')).toBe(true)
    expect(fitsClient('ses_abc123', 'claude')).toBe(false)
    expect(fitsClient('1e09c9c2-1111-4222-8333-444455556666', 'claude')).toBe(true)
    expect(fitsClient('1e09c9c2-1111-4222-8333-444455556666', 'opencode')).toBe(false)
    expect(fitsClient(null, 'claude')).toBe(false)
  })
})
