/** Settings: on which side of the computer the Claude and ChatGPT plan usage shown is read. With WSL, Claude Code and
 *  Codex can be logged in with a different account in WSL and in Windows; each side's figures are kept apart. */
import { useLoad } from '../hooks/useLoad'
import { SIDE_NAMES, type PlanProblem, type PlanSide } from './claudePlan'
import { Select, type Option } from './select'
import { Field } from './ui'

type Seen = { side: PlanSide | null; account?: string | null; at?: string | null; problem?: PlanProblem | null }
type Sources = Record<'claude-code' | 'codex', { chosen: string; sides: Seen[] }>
const PROBLEM: Record<PlanProblem, string> = { 'no-login': 'not logged in', expired: 'login expired', refused: 'login refused' }

/** The choices: the freshest of any side, then each side that has reported (with its account and state). */
export function sideOptions(sides: Seen[], chosen: string): Option[] {
  const seen = sides.filter((s): s is Seen & { side: PlanSide } => Boolean(s.side))
  const options: Option[] = [{ value: 'auto', label: 'Automatic (the freshest)' }, ...seen.map((s) => ({
    value: s.side,
    label: [SIDE_NAMES[s.side], s.account, s.problem ? PROBLEM[s.problem] : ''].filter(Boolean).join(' · '),
  }))]
  if (chosen !== 'auto' && !seen.some((s) => s.side === chosen)) options.push({ value: chosen, label: `${SIDE_NAMES[chosen as PlanSide] ?? chosen} · nothing read yet` })
  return options
}

export function PlanSources({ claude, codex, onClaude, onCodex }: { claude: string; codex: string; onClaude: (v: string) => void; onCodex: (v: string) => void }) {
  const { data } = useLoad<Sources>('/office/plan-sources', 60000)
  return (
    <div className="grid gap-3 md:grid-cols-2">
      <Field label="Claude plan usage from" hint="Claude Code's own login on that side, read every 2 minutes. The desktop app keeps its own login: after switching account there, run /login in Claude Code on the side chosen here.">
        <Select label="Claude plan usage from" value={claude} onChange={onClaude} options={sideOptions(data?.['claude-code'].sides ?? [], claude)} />
      </Field>
      <Field label="ChatGPT plan usage from" hint="The session files of Codex on that side, read by its hook at the end of each turn.">
        <Select label="ChatGPT plan usage from" value={codex} onChange={onCodex} options={sideOptions(data?.codex.sides ?? [], codex)} />
      </Field>
    </div>
  )
}
