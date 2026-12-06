import { Select } from '../components/select'
import { useEffect, useState } from 'react'
import { HELP } from '../components/help'
import { Card, Empty, ErrorBox, Field, fmtAgo, fmtNum, fmtTime, Page, Segmented, Status } from '../components/ui'
import { useLoad } from '../hooks/useLoad'
import { LogTabs } from '../components/logTabs'
import type { ErrorEvent, Period } from '../services/api'

const WHAT: Record<string, string> = {
  rate_limit_minute: 'Per-minute limit reached', daily_limit: 'Daily quota used up', monthly_limit: 'Monthly or spend limit reached',
  quota_exhausted: 'No quota or credit left', auth_error: 'API key rejected', model_unavailable: 'Model not available for this key',
  context_too_long: 'Request larger than the model context', network_error: 'Could not reach the provider', upstream_error: 'Provider error',
}
const LIMIT: Record<string, string> = { rpm: 'requests per minute', tpm: 'input tokens per minute', rpd: 'requests per day', tpd: 'input tokens per day' }
const PERIODS: [Period, string][] = [['quota_day', 'Quota day'], ['7d', '7 days'], ['30d', '30 days'], ['all', 'All time']]
type Level = 'all' | 'warning' | 'error'

/** "#errors/<account id or all>/<model>" */
const fromHash = () => {
  const [, account = 'all', model = ''] = location.hash.slice(1).split('/')
  return { account, model: decodeURIComponent(model) }
}
export const errorsHref = (account: number | 'all' = 'all', model = '') => `#errors/${account}${model ? `/${encodeURIComponent(model)}` : ''}`

export default function Errors() {
  const [filter, setFilter] = useState(fromHash)
  const [period, setPeriod] = useState<Period>('quota_day')
  const [level, setLevel] = useState<Level>('all')
  const { data, error } = useLoad<ErrorEvent[]>(`/usage/errors?period=${period}`, 15000)
  useEffect(() => {
    const on = () => setFilter(fromHash())
    addEventListener('hashchange', on)
    return () => removeEventListener('hashchange', on)
  }, [])

  const all = data ?? []
  const accounts = [...new Map(all.map((e) => [String(e.account_id), e.account_name]))]
  const models = [...new Set(all.map((e) => e.model))]
  const shown = all.filter((e) => (filter.account === 'all' || String(e.account_id) === filter.account)
    && (!filter.model || e.model === filter.model) && (level === 'all' || e.severity === level))
  const groups = [...shown.reduce((m, e) => {
    const key = `${e.model}|${e.account_id}|${e.error_class}`
    const g = m.get(key) ?? { ...e, count: 0 }  // the list is newest first, so this keeps the latest one
    g.count += 1
    return m.set(key, g)
  }, new Map<string, ErrorEvent & { count: number }>()).values()].sort((a, b) => a.model.localeCompare(b.model) || b.count - a.count)
  const go = (account: string, model: string) => { location.hash = errorsHref(account === 'all' ? 'all' : Number(account), model) }
  const what = (e: ErrorEvent) => `${WHAT[e.error_class] ?? e.error_class}${e.dimension ? `: ${LIMIT[e.dimension] ?? e.dimension}` : ''}${e.limit ? ` (${fmtNum(e.limit)})` : ''}`

  return (
    <Page title="Logs" help={HELP.errors} subtitle="Failed requests by model and account." actions={
      <>
        <Segmented label="Level" value={level} options={[['all', 'All'], ['warning', 'Warnings'], ['error', 'Errors']]} onChange={setLevel} />
        <Segmented label="Period" value={period} options={PERIODS} onChange={setPeriod} />
      </>
    }>
      <LogTabs current="requests" />
      <ErrorBox error={error} />
      <div className="flex flex-wrap gap-3">
        <Field label="Account">
          <Select label="Account" value={filter.account} onChange={(v) => go(v, filter.model)}
            options={[{ value: 'all', label: 'All accounts' }, ...accounts.map(([id, name]) => ({ value: id, label: name }))]} />
        </Field>
        <Field label="Model">
          <Select label="Model" value={filter.model} onChange={(v) => go(filter.account, v)}
            options={[{ value: '', label: 'All models' }, ...models.map((m) => ({ value: m, label: m }))]} />
        </Field>
      </div>
      {data && shown.length === 0 && <Card><Empty icon="check">No errors with these filters.</Empty></Card>}
      {shown.length > 0 && (
        <>
          <Card title="By model">
            <table className="tbl">
              <thead><tr><th>Model</th><th>Account</th><th>Level</th><th>What happened</th><th className="text-right">Times</th><th>Latest</th></tr></thead>
              <tbody>{groups.map((g) => (
                <tr key={`${g.model}|${g.account_id}|${g.error_class}`}>
                  <td className="mono whitespace-nowrap">{g.model}</td><td>{g.account_name}</td><td><Status value={g.severity} /></td>
                  <td>{what(g)}</td><td className="num text-right">{g.count}</td><td title={fmtTime(g.ts)}>{fmtAgo(g.ts)}</td>
                </tr>
              ))}</tbody>
            </table>
          </Card>
          <Card title="Every failed request">
            <table className="tbl">
              <thead><tr><th>When</th><th>Account</th><th>Model</th><th>Level</th><th>What happened</th><th className="text-right">HTTP</th></tr></thead>
              <tbody>{shown.map((e) => (
                <tr key={e.id}>
                  <td className="whitespace-nowrap">{fmtTime(e.ts)}</td><td>{e.account_name}</td><td className="mono">{e.model}</td>
                  <td><Status value={e.severity} /></td><td>{what(e)}</td><td className="num text-right">{e.http_status}</td>
                </tr>
              ))}</tbody>
            </table>
          </Card>
        </>
      )}
    </Page>
  )
}
