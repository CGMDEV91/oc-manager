import { useState, type FormEvent } from 'react'
import { Icon, Logo } from '../components/icons'
import { ErrorBox, Field } from '../components/ui'
import { api } from '../services/api'

export default function Login({ setupRequired, onLogin, remote = false }: { setupRequired: boolean; onLogin: () => void; remote?: boolean }) {
  const [username, setUsername] = useState('admin')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    try {
      await api('/auth/login', 'POST', { username, password })
      onLogin()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="relative z-[1] grid min-h-screen place-items-center p-4">
      <div className="anim-in w-full max-w-[400px] space-y-5">
        <div className="flex flex-col items-center gap-3 text-center">
          <Logo size={52} />
          <div>
            <h1 className="gradient-text text-[26px] font-semibold tracking-tight">OpenCode Manager</h1>
            <p className="muted text-[13px]">Your AI accounts as models in OpenCode</p>
          </div>
        </div>
        {setupRequired && (
          <div className="card text-sm">
            <div className="mb-1 flex items-center gap-2 font-semibold"><Icon name="info" size={15} /> No dashboard user yet</div>
            Create one in a terminal, then log in:
            <pre className="mono mt-2 overflow-x-auto rounded-lg bg-[var(--surface-2)] p-2">oc-manager password</pre>
          </div>
        )}
        <form onSubmit={submit} className="card space-y-4 p-6">
          <Field label="Username"><input className="input" autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} /></Field>
          <Field label="Password"><input className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
          <ErrorBox error={error} />
          <button className="btn btn-primary w-full justify-center py-2.5" disabled={!username || !password || busy}>Log in</button>
        </form>
        <p className="muted flex flex-wrap items-center justify-center gap-1.5 text-xs">
          <Icon name="shield" size={13} />
          {remote ? <>Remote connection to your computer · <a className="link" href="/__ocm/logout">Disconnect</a></> : 'Local only (127.0.0.1)'}
        </p>
      </div>
    </div>
  )
}
