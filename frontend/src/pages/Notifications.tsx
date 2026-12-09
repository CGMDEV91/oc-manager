import { useState } from 'react'
import { HELP } from '../components/help'
import { Icon } from '../components/icons'
import { Card, Empty, ErrorBox, fmtAgo, fmtTime, Page, Segmented, Status } from '../components/ui'
import { useLoad } from '../hooks/useLoad'
import { LogNote } from '../components/logTabs'
import { api, type Notice } from '../services/api'
import { ask } from '../components/confirm'

export default function Notifications() {
  const [unread, setUnread] = useState(false)
  const [level, setLevel] = useState<'all' | 'info' | 'warning' | 'error'>('all')
  const { data, error, reload } = useLoad<Notice[]>(`/notifications?limit=200&unread=${unread}${level === 'all' ? '' : `&severity=${level}`}`, 15000)
  const post = async (path: string) => { await api(path, 'POST'); await reload() }
  const clear = async () => {
    if (!(await ask({ title: 'Delete all notifications?', message: 'The error counters and the limit history are reset too. Successful requests and tokens are kept. This cannot be undone.', confirm: 'Delete all', danger: true }))) return
    await api('/notifications', 'DELETE')
    await reload()
  }

  return (
    <Page title="Logs" help={HELP.notifications} subtitle="Everything the app noticed: errors, warnings and normal events (limits, recoveries, credential problems, changes to your accounts). All levels are shown unless you filter." actions={
      <>
        <Segmented label="Level" value={level} options={[['all', 'All'], ['error', 'Errors'], ['warning', 'Warnings'], ['info', 'Normal']]} onChange={setLevel} />
        <Segmented label="Filter" value={unread ? 'unread' : 'all'} options={[['all', 'All'], ['unread', 'Unread only']]} onChange={(v) => setUnread(v === 'unread')} />
        <button className="btn" onClick={() => void post('/notifications/read-all')}><Icon name="check" size={14} />Mark all read</button>
        <button className="btn btn-danger" disabled={level === 'all' && !unread && !data?.length} onClick={() => void clear()}><Icon name="trash" size={14} />Clear all</button>
      </>
    }>
      <LogNote />
      <ErrorBox error={error} />
      <Card>
        {data?.length === 0 && <Empty icon="bell">{level === 'all' ? 'Nothing logged yet.' : 'Nothing at this level.'}</Empty>}
        <ul className="divide-y divide-[var(--border)]">
          {data?.map((n) => (
            <li key={n.id} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 py-3.5 transition-opacity" style={{ opacity: n.read ? 0.55 : 1 }}>
              <div className="flex min-w-0 flex-1 gap-3">
                <span className="mt-1 h-2 w-2 shrink-0 rounded-full" style={{ background: n.read ? 'transparent' : 'var(--accent)' }} aria-hidden="true" />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2"><Status value={n.severity} /><span className="min-w-0 break-words font-medium">{n.title}</span></div>
                  <div className="muted mt-1 break-words">{n.message}</div>
                  <div className="muted mt-1 text-xs" title={fmtTime(n.ts)}>{fmtAgo(n.ts)}, <span className="mono">{n.kind}</span></div>
                </div>
              </div>
              {!n.read && <button className="btn btn-sm shrink-0" onClick={() => void post(`/notifications/${n.id}/read`)}>Mark read</button>}
            </li>
          ))}
        </ul>
      </Card>
    </Page>
  )
}
