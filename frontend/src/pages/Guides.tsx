import { useEffect, useState, type ReactNode } from 'react'
import { Icon } from '../components/icons'
import { useCrumb } from '../components/nav'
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

type Guide = { id: string; title: string; tagline: string; tags: string[]; steps: [string, ReactNode][]; intro: string; links?: [string, string][] }

const GUIDES: Guide[] = [
  {
    id: 'gemini', title: 'Google Gemini', tagline: 'Gemini models with a free daily quota per project.', tags: ['Free', 'No card', 'About 5 min'],
    intro: 'You need a Google account. The daily quota belongs to a Google Cloud project, so note which one you pick.',
    steps: [
      ['Create the account', <>Sign in at {ext('https://aistudio.google.com', 'aistudio.google.com')} with a Google account and accept the terms the first time.</>],
      ['Get the API key', <>Go to {ext('https://aistudio.google.com/apikey', 'aistudio.google.com/apikey')} and press <b>Create API key</b>. Pick a Google Cloud project, or let it create one. Copy the key, and note the number in the <b>Project</b> column: the quota belongs to that project.</>],
      ...inApp('Gemini (Google AI Studio)', <>Also fill in <b>Google Cloud project_id</b> with that project, and leave <b>Tier</b> on <b>Free</b>.</>, 'OCH - Gemini'),
    ],
  },
  {
    id: 'openrouter', title: 'OpenRouter', tagline: 'Many models in one place; the ones ending in :free cost nothing.', tags: ['Free', 'No card', 'About 5 min'],
    intro: 'An email, Google or GitHub is enough. Free models allow 20 requests a minute and 50 a day (1000 a day once you have bought 10 credits).',
    steps: [
      ['Create the account', <>Sign up at {ext('https://openrouter.ai', 'openrouter.ai')} with Google, GitHub or an email.</>],
      ['Get the API key', <>Go to {ext('https://openrouter.ai/settings/keys', 'openrouter.ai/settings/keys')}, press <b>Create</b>, give it a name and copy the key: it is shown only once.</>],
      ...inApp('OpenRouter (API key)', <>Leave <b>Tier</b> on <b>Free</b>: it lists only the free models. Your OpenRouter user is detected when the models load.</>, 'OCH - OpenRouter Free'),
    ],
  },
]

/** A free-tier provider with an OpenAI-compatible API: the same steps, only the addresses and the note change. */
const compat = (id: string, title: string, label: string, section: string, o: { signup: string; keys: string; note: string; limits: string; terms: string; tagline: string }): Guide => ({
  id, title, tagline: o.tagline, tags: ['Free tier', 'OpenAI-compatible'],
  intro: `${o.note} Free limits change without notice: read the current ones on the provider's page before relying on them.`,
  links: [['Current free limits', o.limits], ['Terms of use', o.terms]],
  steps: [
    ['Create the account', <>Sign up at {ext(o.signup, new URL(o.signup).host)}. The provider may ask you to verify your email or a phone number.</>],
    ['Get the API key', <>Open {ext(o.keys, new URL(o.keys).host + new URL(o.keys).pathname)}, create a key, give it a name and copy it: it is usually shown only once.</>],
    ...inApp(label, <>Leave <b>Tier</b> on <b>Free</b>. If a model is refused, the provider does not include it in the free tier: remove it.</>, section),
  ],
})

GUIDES.push(
  compat('groq', 'Groq', 'Groq (API key)', 'Groq', { tagline: 'Very fast open models on a free plan.', signup: 'https://console.groq.com/login', keys: 'https://console.groq.com/keys',
    note: 'A free plan with rate limits per model.', limits: 'https://console.groq.com/docs/rate-limits', terms: 'https://groq.com/terms-of-use' }),
  compat('cerebras', 'Cerebras', 'Cerebras (API key)', 'Cerebras', { tagline: 'Fast open models on a free tier.', signup: 'https://cloud.cerebras.ai', keys: 'https://cloud.cerebras.ai/platform',
    note: 'A free tier with rate limits.', limits: 'https://inference-docs.cerebras.ai/support/rate-limits', terms: 'https://www.cerebras.ai/terms-of-service' }),
  compat('mistral', 'Mistral', 'Mistral (API key)', 'Mistral', { tagline: 'Mistral and Codestral models on a free plan.', signup: 'https://console.mistral.ai', keys: 'https://console.mistral.ai/api-keys',
    note: 'A free plan with rate limits; it may ask to verify a phone number.', limits: 'https://docs.mistral.ai/deployment/laplateforme/tier/', terms: 'https://mistral.ai/terms' }),
  compat('nvidia', 'NVIDIA NIM', 'NVIDIA NIM (API key)', 'NVIDIA NIM', { tagline: 'Many open models hosted by NVIDIA for development.', signup: 'https://build.nvidia.com', keys: 'https://build.nvidia.com/settings/api-keys',
    note: 'Free access for development and prototyping; it may ask to verify a phone number.', limits: 'https://build.nvidia.com/docs', terms: 'https://www.nvidia.com/en-us/about-nvidia/terms-of-service/' }),
  compat('cohere', 'Cohere', 'Cohere (trial key)', 'Cohere', { tagline: 'Command models with a free trial key.', signup: 'https://dashboard.cohere.com', keys: 'https://dashboard.cohere.com/api-keys',
    note: 'A trial key, free with a monthly cap on calls; trial keys are not for production use.', limits: 'https://docs.cohere.com/docs/rate-limits', terms: 'https://cohere.com/terms-of-use' }),
  compat('zai', 'Z.ai', 'Z.ai (API key)', 'Z.ai', { tagline: 'GLM Flash models, free.', signup: 'https://z.ai', keys: 'https://z.ai/manage-apikey/apikey-list',
    note: 'The GLM Flash models are free; the others are paid. They think before answering, so the first word takes a while.', limits: 'https://docs.z.ai/guides/overview/pricing', terms: 'https://docs.z.ai/legal-agreement/terms-of-use' }),
  compat('huggingface', 'Hugging Face', 'Hugging Face (token)', 'Hugging Face', { tagline: 'Open models from many inference providers through one token.', signup: 'https://huggingface.co/join', keys: 'https://huggingface.co/settings/tokens',
    note: 'A small monthly credit on the free plan (cents); once it is spent, free accounts stop until next month.', limits: 'https://huggingface.co/docs/inference-providers/pricing', terms: 'https://huggingface.co/terms-of-service' }),
  compat('ollama', 'Ollama Cloud', 'Ollama Cloud (API key)', 'Ollama Cloud', { tagline: 'Large open models run by Ollama.', signup: 'https://ollama.com/signup', keys: 'https://ollama.com/settings/keys',
    note: 'A free plan measured in GPU time, with limits per session (5 hours) and per week; some models need a paid plan.', limits: 'https://ollama.com/pricing', terms: 'https://ollama.com/terms' }),
  compat('llm7', 'LLM7', 'LLM7 (token)', 'LLM7', { tagline: 'A community gateway to several open models.', signup: 'https://token.llm7.io', keys: 'https://token.llm7.io',
    note: 'A free token from your email gives higher limits; it is a shared community service, so limits are not guaranteed.', limits: 'https://docs.llm7.io', terms: 'https://llm7.io' }),
  compat('kilo', 'Kilo Gateway', 'Kilo Gateway (API key)', 'Kilo Gateway', { tagline: 'A gateway with some models free (:free).', signup: 'https://app.kilo.ai', keys: 'https://app.kilo.ai',
    note: 'A free plan with the models marked :free; the others use credit you buy.', limits: 'https://kilo.ai/docs/gateway', terms: 'https://kilo.ai/terms' }),
  compat('pollinations', 'Pollinations', 'Pollinations (API key)', 'Pollinations', { tagline: 'Free text models from an open-source project.', signup: 'https://enter.pollinations.ai', keys: 'https://enter.pollinations.ai',
    note: 'Free text models with a key from enter.pollinations.ai, limited by its own credit system.', limits: 'https://enter.pollinations.ai', terms: 'https://pollinations.ai/terms' }),
  compat('vercel', 'Vercel AI Gateway', 'Vercel AI Gateway (API key)', 'Vercel AI Gateway', { tagline: 'One key for hundreds of models, at the providers\' own prices.', signup: 'https://vercel.com/signup', keys: 'https://vercel.com/~/ai-gateway/api-keys',
    note: 'Every Vercel team gets a monthly free credit for a subset of models, rate limited per model; buying credits ends the free credit. Tokens carry no markup. The models list shows each price.', limits: 'https://vercel.com/docs/ai-gateway/pricing', terms: 'https://vercel.com/legal/terms' }),
  compat('cloudflare', 'Cloudflare Workers AI', 'Cloudflare Workers AI (API token)', 'Cloudflare Workers AI', { tagline: 'Open models on Cloudflare, with a daily free allocation.', signup: 'https://dash.cloudflare.com/sign-up', keys: 'https://dash.cloudflare.com/profile/api-tokens',
    note: 'A daily free allocation (Neurons) that resets at 00:00 UTC. Create the token with the Workers AI permission, and give the account ID too.', limits: 'https://developers.cloudflare.com/workers-ai/platform/pricing/', terms: 'https://www.cloudflare.com/website-terms/' }),
)

const Tag = ({ children }: { children: ReactNode }) => <span className="chip">{children}</span>

const guideFromHash = () => location.hash.slice(1).split('/')[1] ?? ''

function GuideDetail({ guide }: { guide: Guide }) {
  useCrumb(guide.title)
  return (
    <Page title={guide.title} subtitle={guide.tagline} actions={<a className="btn" href="#guides"><Icon name="collapse" size={14} />All guides</a>}>
      <Card title={`${guide.steps.length} steps`} subtitle={guide.intro} action={<span className="flex gap-1.5">{guide.tags.map((t) => <Tag key={t}>{t}</Tag>)}</span>}>
        {guide.links && <p className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-sm">{guide.links.map(([text, href]) => <span key={text}>{ext(href, text)}</span>)}</p>}
        <Steps items={guide.steps} />
      </Card>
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

/** First an overview of the guides, each a card with what it gets you; the steps open on their own page. */
export default function Guides() {
  const [id, setId] = useState(guideFromHash)
  useEffect(() => {
    const on = () => setId(guideFromHash())
    addEventListener('hashchange', on)
    return () => removeEventListener('hashchange', on)
  }, [])
  const open = GUIDES.find((g) => g.id === id)
  if (open) return <GuideDetail guide={open} />
  return (
    <Page title="Guides" subtitle="Pick a provider to start for free: create the account, get an API key and add it here.">
      <div className="grid gap-4 sm:grid-cols-2">
        {GUIDES.map((g) => (
          <a key={g.id} href={`#guides/${g.id}`} aria-label={`${g.title}: open the guide`} className="card card-hover flex flex-col gap-3">
            <div className="flex items-center gap-3">
              <span className="grid h-11 w-11 flex-none place-items-center rounded-xl text-sm font-bold" style={{ background: 'color-mix(in srgb, var(--accent) 14%, transparent)', color: 'var(--accent)' }}>{g.title.slice(0, 2).toUpperCase()}</span>
              <div className="min-w-0"><div className="text-[17px] font-semibold leading-tight">{g.title}</div><div className="muted text-xs">{g.steps.length} steps</div></div>
            </div>
            <p className="muted text-sm">{g.tagline}</p>
            <div className="flex flex-wrap gap-1.5">{g.tags.map((t) => <Tag key={t}>{t}</Tag>)}</div>
            <span className="mt-auto self-start pt-1 text-sm font-semibold" style={{ color: "var(--accent)" }}>Open the guide →</span>
          </a>
        ))}
      </div>
      <Card title="Before you start">
        <ul className="muted list-disc space-y-1 pl-5 text-sm">
          <li>Each provider has its own free tier, with its own sign-up. Check what it asks for (an email, a Google account, sometimes a phone number).</li>
          <li>On free tiers the provider may use what you send to improve its models. Check its terms, and keep secrets out of what you ask.</li>
          <li>Free tiers have limits per day and per minute. The Overview shows how much is left, and with Autoswitch on the next free account takes over when one is used up.</li>
          <li>Each account must have its own legitimate owner or purpose. Do not create extra accounts to get around a limit.</li>
        </ul>
      </Card>
    </Page>
  )
}
