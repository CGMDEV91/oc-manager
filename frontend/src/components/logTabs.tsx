/** The note under the Logs tabs (the tabs themselves are in components/nav.tsx). */
export function LogNote() {
  return <p className="muted text-xs">Logs are deleted after 7 days by default. To keep them 30 days, or clear them every time the app starts, go to <a className="link" href="#settings">Settings → Notifications</a>.</p>
}
