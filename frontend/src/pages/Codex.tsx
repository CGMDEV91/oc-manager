import { CodexPlanCard, usePlanLimits } from '../components/claudePlan'
import { HELP } from '../components/help'
import { Card, ErrorBox, Page } from '../components/ui'
import { SourceChip } from '../components/apps'
import { useLoad } from '../hooks/useLoad'
import type { Stats } from '../services/api'
import { OutsideCard, outsideTotals } from './Usage'

/** Codex, the ChatGPT coding agent, on its own plan: it never goes through OC Manager, so what is shown comes from the
 *  hooks of your Codex: its sessions in the Office, its tokens in Usage and the limits of your plan. */
export default function Codex() {
  const limits = usePlanLimits('codex')
  const stats = useLoad<Stats>('/stats?days=7', 30000)
  const seen = limits !== null || outsideTotals(stats.data, '7d', 'codex', false).length > 0
  return (
    <Page title="Codex" badge="Experimental" help={HELP.codex} subtitle="Your own Codex on your ChatGPT plan, in the Office and in Usage. It does not go through OC Manager.">
      <ErrorBox error={stats.error} />
      <Card title="Connection" action={<SourceChip source="codex-app" />}
        subtitle={seen ? 'Your Codex is reporting to this app.' : 'Nothing received from Codex yet.'}>
        <ol className="muted list-decimal space-y-1.5 pl-5 text-sm">
          <li>Run <code>oc-manager codex office install</code>. It adds our entries to <code>~/.codex/hooks.json</code> and keeps yours.</li>
          <li>Open Codex and run <code>/hooks</code> once to review and trust them: Codex does not run new hooks before that.</li>
          <li>Start a new Codex session. Its agent appears in the <a className="link" href="#office">Office</a>; its tokens and plan limits show here and in <a className="link" href="#usage">Usage</a> when a turn ends.</li>
        </ol>
        <p className="muted mt-3 text-xs">Only numbers are sent: states, tool and model names, token counts and the share of your limits used. Never your messages, files or keys. Remove it with <code>oc-manager codex office remove</code>.</p>
      </Card>
      <CodexPlanCard limits={limits} />
      <OutsideCard stats={stats.data} period="7d" client="codex" source="codex-app" title="Codex on your ChatGPT plan" subtitle="Tokens your own Codex spent on your plan" />
    </Page>
  )
}
