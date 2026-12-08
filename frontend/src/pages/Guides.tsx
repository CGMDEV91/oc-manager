import type { ReactNode } from 'react'
import { Icon } from '../components/icons'
import { Card, Page } from '../components/ui'

const ext = (href: string, text: ReactNode) => <a className="link" href={href} target="_blank" rel="noreferrer">{text}</a>

/** Numbered steps, each with a short title and what to do. */
function Steps({ items }: { items: [string, ReactNode][] }) {
  return (
    <ol className="space-y-3">
      {items.map(([title, body], i) => (
        <li key={title} className="flex gap-3">
          <span className="num grid h-6 w-6 flex-none place-items-center rounded-full text-xs font-semibold" style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}>{i + 1}</span>
          <div className="min-w-0"><div className="font-semibold">{title}</div><div className="muted mt-0.5 text-sm">{body}</div></div>
        </li>
      ))}
    </ol>
  )
}

/** Where to go in this app once the key is ready: the same for every provider, only the fields change. */
const inApp = (provider: string, fields: ReactNode, section: string) => [
  ['Add it here', <>Open <a className="link" href="#accounts">Accounts</a> and press <b>Add account</b>. Choose <b>{provider}</b>, give it a name you will recognise (it prefixes each model in OpenCode) and paste the key. {fields}</>],
  ['Pick the models', <>Press <b>Load models</b>: the list comes from the provider with your key. Tick the ones you want; each becomes a model in OpenCode, all sharing this key and its quota. On a free account, confirm who owns it, then <b>Save</b>.</>],
  ['Use them', <>Restart OpenCode and choose a model with <b>/models</b>: they are under <b>{section}</b>. Claude Code can use them too, from the <a className="link" href="#claude">Claude Code</a> page (experimental).</>],
] as [string, ReactNode][]

export default function Guides() {
  return (
    <Page title="Guides" subtitle="Start using models for free: create the account, get an API key and add it here.">
      <Card title="Before you start">
        <ul className="muted list-disc space-y-1 pl-5 text-sm">
          <li>Both providers below have free models. You only need an email or a Google account, no card.</li>
          <li>On free tiers the provider may use what you send to improve its models. Check its terms, and keep secrets out of what you ask.</li>
          <li>Free tiers have limits per day and per minute. The Overview shows how much is left, and OpenCode moves on when one is used up.</li>
          <li>Each account must have its own legitimate owner or purpose. Do not create extra accounts to get around a limit.</li>
        </ul>
      </Card>

      <div className="grid gap-5 xl:grid-cols-2">
        <Card title="Google Gemini (AI Studio)" subtitle="Gemini models with a free daily quota per project.">
          <Steps items={[
            ['Create the account', <>Sign in at {ext('https://aistudio.google.com', 'aistudio.google.com')} with a Google account and accept the terms the first time.</>],
            ['Get the API key', <>Go to {ext('https://aistudio.google.com/apikey', 'aistudio.google.com/apikey')} and press <b>Create API key</b>. Pick a Google Cloud project, or let it create one. Copy the key, and note the number in the <b>Project</b> column: the quota belongs to that project.</>],
            ...inApp('Gemini (Google AI Studio)', <>Also fill in <b>Google Cloud project_id</b> with that project, and leave <b>Tier</b> on <b>Free</b>.</>, 'Free Accounts'),
          ]} />
        </Card>

        <Card title="OpenRouter" subtitle="Many models in one place; the ones ending in :free cost nothing.">
          <Steps items={[
            ['Create the account', <>Sign up at {ext('https://openrouter.ai', 'openrouter.ai')} with Google, GitHub or an email.</>],
            ['Get the API key', <>Go to {ext('https://openrouter.ai/settings/keys', 'openrouter.ai/settings/keys')}, press <b>Create</b>, give it a name and copy the key: it is shown only once.</>],
            ...inApp('OpenRouter (API key)', <>Leave <b>Tier</b> on <b>Free</b>: it lists only the free models (20 requests a minute and 50 a day, or 1000 a day once you have bought 10 credits). Your OpenRouter user is detected when the models load.</>, 'OpenRouter Free'),
          ]} />
        </Card>
      </div>

      <Card title="Next">
        <div className="flex flex-wrap gap-2">
          <a className="btn btn-primary" href="#accounts"><Icon name="plus" size={14} />Add an account</a>
          <a className="btn" href="#usage"><Icon name="usage" size={14} />See what you use</a>
          <a className="btn" href="#office"><Icon name="office" size={14} />Watch your agents work</a>
        </div>
      </Card>
    </Page>
  )
}
