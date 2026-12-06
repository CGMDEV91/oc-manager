/** The two tabs of Logs: the app's events (notifications) and the requests that failed. */
export function LogTabs({ current }: { current: 'events' | 'requests' }) {
  return (<>
    <nav aria-label="Logs" className="tabs flex gap-1">
      <a href="#notifications" aria-current={current === 'events' ? 'page' : undefined} className={`log-tab ${current === 'events' ? 'log-tab-on' : ''}`}>Events</a>
      <a href="#errors" aria-current={current === 'requests' ? 'page' : undefined} className={`log-tab ${current === 'requests' ? 'log-tab-on' : ''}`}>Failed requests</a>
    </nav>
    <p className="muted text-xs">Logs are deleted after 7 days by default. To keep them 30 days, or clear them every time the app starts, go to <a className="link" href="#settings">Settings → Notifications</a>.</p>
  </>)
}
