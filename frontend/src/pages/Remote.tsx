import { useEffect, useState } from 'react'
import { HELP } from '../components/help'
import { Icon, type IconName } from '../components/icons'
import { Banner, Card, ErrorBox, Field, Page, fmtAgo } from '../components/ui'
import { useLoad } from '../hooks/useLoad'
import { api } from '../services/api'

export type RemoteView = {
  enabled: boolean; relay_url: string; default_relay_url: string; has_access_key: boolean; has_token: boolean
  tunnel: string | null; state: 'off' | 'connecting' | 'online' | 'error'; error: string | null; since: string | null
}

const STATE: Record<RemoteView['state'], [IconName, string, string]> = {
  off: ['power', 'var(--muted)', 'Off'],
  connecting: ['refresh', 'var(--warn)', 'Connecting'],
  online: ['check', 'var(--good)', 'Online'],
  error: ['alert', 'var(--bad)', 'Not connected'],
}

/** Status is icon + text, never colour alone. */
export function RemoteState({ view }: { view: RemoteView }) {
  const state = view.error && view.state !== 'online' && view.state !== 'off' ? 'error' : view.state
  const [icon, color, label] = STATE[state]
  return (
    <span className="pill" style={{ color, borderColor: `color-mix(in srgb, ${color} 35%, transparent)`, background: `color-mix(in srgb, ${color} 10%, transparent)` }}>
      <Icon name={icon} size={12} strokeWidth={2.4} /><span>{label}</span>
    </span>
  )
}

/** The website as your browser reaches it: the dashboard's container calls this computer host.docker.internal. */
export const browserUrl = (site: string) => site.replace('://host.docker.internal', '://localhost')

export default function Remote() {
  const [fast, setFast] = useState(false)
  const { data, error, reload } = useLoad<RemoteView>('/remote', fast ? 2000 : 10000)
  const [address, setAddress] = useState('')
  const [token, setToken] = useState<string | null>(null)
  const [shown, setShown] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  useEffect(() => { if (data) setAddress((a) => a || data.relay_url) }, [data])
  useEffect(() => { setFast(!!data && data.enabled && data.state !== 'online') }, [data])
  useEffect(() => {
    if (!data?.has_token) { setToken(null); return }
    api<{ token: string }>('/remote/token').then((r) => setToken(r.token), () => setToken(null))
  }, [data?.has_token, data?.tunnel])

  async function run(fn: () => Promise<string | null>) {
    setBusy(true)
    try {
      setMessage(await fn())
    } catch (e) {
      setMessage(`✕ ${(e as Error).message}`)
    } finally {
      setBusy(false)
    }
  }
  const turn = (enabled: boolean) => run(async () => {
    await api('/remote', 'PUT', { enabled })
    await reload()
    return enabled ? 'Remote access is on. Copy the token and paste it on the website.' : 'Remote access is off. The website can no longer reach this dashboard.'
  })
  const saveSite = () => run(async () => {
    await api('/remote', 'PUT', { relay_url: address })
    await reload()
    return 'Website address saved.'
  })
  const renew = () => run(async () => {
    if (!window.confirm('Make a new token? The current one stops working and anyone connected with it is signed out of the website.')) return null
    const r = await api<{ token: string }>('/remote/token', 'POST')
    setToken(r.token)
    setShown(true)
    await reload()
    return 'New token ready. Paste it on the website to connect again.'
  })
  const copy = () => run(async () => {
    if (!token) return null
    await navigator.clipboard.writeText(token)
    return 'Token copied.'
  })

  const site = data?.relay_url ?? ''
  const addressForm = (
    <>
      <Field label="Website address">
        <input className="input" value={address} placeholder="https://" onChange={(e) => setAddress(e.target.value)} />
      </Field>
      <button className="btn mt-3" disabled={busy || !address.trim()} onClick={() => void saveSite()}><Icon name="check" size={14} />Save address</button>
    </>
  )
  return (
    <Page title="Remote" help={HELP.remote}
      subtitle="Open this dashboard from anywhere: turn it on, copy the token and paste it on the OC Manager website."
      actions={data && (data.enabled
        ? <button className="btn" disabled={busy} onClick={() => void turn(false)}><Icon name="power" size={14} />Turn off</button>
        : <button className="btn btn-primary" disabled={busy || !site} title={site ? undefined : 'Add the website address first'}
          onClick={() => void turn(true)}><Icon name="power" size={14} />Turn on remote access</button>)}>
      <ErrorBox error={error} />
      <Banner message={message} onClose={() => setMessage(null)} />
      {data && !site && (
        <Card title="First: where is the OC Manager website?"
          subtitle="This dashboard connects to it, and you open the website from anywhere to reach this dashboard. Paste its address once.">
          {addressForm}
          <p className="muted mt-3 text-xs">
            Trying it on this computer? Run <span className="mono">npm run relay</span> in the website's folder and use{' '}
            <span className="mono">http://host.docker.internal:8798</span> here. Then open <span className="mono">http://localhost:8798</span> in the browser.
          </p>
        </Card>
      )}
      {data && site && (
        <>
          <Card title="Status" action={<RemoteState view={data} />}>
            <p className="text-sm">
              {data.state === 'online' && <>Connected to the website{data.since ? ` ${fmtAgo(data.since)}` : ''}. Paste the token there to open this dashboard.</>}
              {data.state === 'connecting' && !data.error && <>Connecting to the website…</>}
              {data.state !== 'online' && data.error && <span style={{ color: 'var(--bad)' }}>{data.error} It keeps trying by itself.</span>}
              {data.state === 'off' && <>Off. Nobody can reach this dashboard from outside your computer. Turn it on to get your token.</>}
            </p>
          </Card>

          {data.has_token && data.enabled && (
            <Card title="Your token" subtitle="On the website, paste it and click Connect: you get this dashboard's sign-in page. Keep it private.">
              <div className="flex flex-wrap items-center gap-2">
                <input className="input mono min-w-0 flex-1" readOnly aria-label="Remote token" type={shown ? 'text' : 'password'} value={token ?? ''}
                  onFocus={(e) => e.currentTarget.select()} />
                <button className="btn" onClick={() => setShown(!shown)}>{shown ? 'Hide' : 'Show'}</button>
                <button className="btn btn-primary" disabled={!token} onClick={() => void copy()}><Icon name="copy" size={14} />Copy</button>
                <a className="btn" href={browserUrl(site)} target="_blank" rel="noreferrer"><Icon name="forward" size={14} />Open the website</a>
              </div>
              <button className="btn mt-3" disabled={busy} onClick={() => void renew()}><Icon name="refresh" size={14} />New token</button>
            </Card>
          )}

          <details className="card">
            <summary className="cursor-pointer text-sm font-semibold">Website address</summary>
            <p className="muted mb-3 mt-1 text-xs">Now {site}. Change it only if you use another OC Manager website.</p>
            {addressForm}
          </details>
        </>
      )}
    </Page>
  )
}
