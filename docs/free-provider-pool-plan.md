# Plan: more free providers and pools that jump to the next account

Status: continued in `freellmapi-ideas-plan.md` (2026-12-10). Status: Part 2 was replaced and built the same day as a single opt-in switch (0.12.0, Settings → Free accounts): when a free account is limited the request goes to the next free account of the same provider, never to or from a paid one. Pools with ordered lists are no longer planned. Still to do: Part 1 (more providers and their Guides cards) and hops between different providers.

## What FreeLLMAPI does (read from its README and architecture page)
- One OpenAI-compatible `/v1` endpoint over 87 free providers (Groq, Cerebras, Mistral, OpenRouter, Cloudflare, Cohere, Z.ai, NVIDIA, HuggingFace, Google, OpenCode Zen...) plus a "custom" provider for any OpenAI-compatible URL.
- A router picks the best model that has a healthy key under all its limits (RPM/RPD/TPM/TPD), and on a 429/5xx puts that key on cooldown and retries the next model in a chain. It scores models with a bandit (reliability, speed, headroom).
- Its model catalog (limits, new models) comes from a signed feed on its own website; the free copy is a month behind, the paid one is current. It states plainly: personal experimentation, not production, and each provider's terms still apply.
- It is MIT licensed. We do not copy code: we reimplement the idea on our own base, and we keep our catalog as plain data in the repo.

## What we already have
- `providers/base.py`: the adapter contract. Four adapters (Gemini, Claude, OpenAI, OpenRouter).
- `quota_manager`: per account and model, limits that are never invented (provider-reported or set by hand), blocks with `blocked_until`, recovery.
- `proxy.prepare`: resolves one alias to one account. When it is blocked it answers locally and lists `_alternatives` for the person to pick. This is the "you stay in control" rule in the README and the sidebar.
- A legitimacy confirmation per free account: each account has its own owner; do not create extra accounts to get around a limit.

## Part 1: more free providers
1. **Catalog as data**: `backend/app/providers/catalog.json`, one entry per provider: id, name, base URL, auth style, how to list models, documented free limits (rpm, rpd, tpm, tpd), sign-up URL, terms URL and a one-line note. Limits from the catalog are marked source `catalog` ("documented, not reported by the provider"), shown apart from provider-reported and hand-set ones, and a hand-set limit still wins.
2. **One generic OpenAI-compatible adapter** driven by that data (chat, `/models`, error classification of 429/401/5xx and `Retry-After`). Adding a provider is then a catalog entry, not code.
3. **First wave** (each checked against its current docs when added, not before): Groq, Cerebras, Mistral, NVIDIA NIM, Cloudflare Workers AI, HuggingFace, Cohere, Z.ai, SambaNova, GitHub Models. Plus **Custom OpenAI-compatible** (base URL and key) for anything else, local Ollama or LM Studio included.
4. **UI**: Add account lists the catalog; the Guides panel gets a card per provider with its steps (sign-up, key, which models are free, its limits and its terms).
5. Release in the usual way: new entries ship with a version; no remote feed, no payment, no phoning home.

## Part 2: pools that switch accounts (opt-in)
A **pool** is a virtual model you build, for example `pool/coding`. It is an ordered list of real models (each one already bound to an account). You choose it in OpenCode like any model, in its own "Pools" section.

- **Choosing**: first member that is enabled, not blocked, under its known limits and able to do what the request needs (tools, images, enough context). Orders: *priority* (default) or *least used first*.
- **When it jumps**: before the first byte is sent, on 429, quota, 5xx, network error or an unavailable model, it blocks that member (the existing `quota_manager.apply_error`) and tries the next one. Auth errors skip the member and warn. After streaming has started it does not retry: it ends with the clear error chunk we already send.
- **Honesty**: the reply carries `X-OCM-Routed-Via: <account> / <model>`; usage is recorded against the real account and model, plus the pool id, so Usage, Overview and quotas stay exact. A pool never hides which account answered.
- **Rules that keep it fair to providers**:
  - Members that share a quota scope (same Google project, same OpenRouter user) count as one: pooling them gives nothing, so the editor says so and refuses to list them as extra capacity.
  - The editor shows each member's terms link and repeats the legitimacy note: pools are for combining different providers and your own accounts, not for opening accounts to dodge a limit.
  - Plain models keep never switching. The README line becomes: "accounts are never switched unless you build a pool".
- **Known cost**: a conversation that jumps provider loses provider-private state (Gemini thought signatures are kept per account today). A note in the pool editor; the pool prefers to stay on the member it used last for the same conversation when that member is still available (sticky, with the conversation's first message hash, kept in memory only).
- **UI**: Accounts gets a *Pools* tab: templates (Free coding, Fast chat), ordered list with drag and a live state per member (ready, blocked until 14:20, over its daily limit), and a test button. Overview shows a pool as one row ("active: Free Models / vendor:coder"), Usage gets a by-pool view.
- **Claude Code and Codex through OC Manager**: after the OpenCode route works, the same chooser serves the Anthropic bridge and `/v1/responses`.

## Order of work
1. Catalog and generic adapter with two providers (Groq, Cerebras), Guides cards, tests with a fake upstream.
2. Remaining first-wave providers and the Custom provider.
3. Pools: tables (migration), chooser in `proxy.prepare`, retry-before-first-byte, headers, usage by pool, tests (429 jumps, all blocked gives the usual error with next-available time, tools/vision filter, shared scope counted once, stream error is not retried).
4. Pools UI, Overview and Usage, README and website text, screenshots.
5. Pools for Claude Code and Codex.

## Decisions for the owner
- Are pools opt-in only (recommended) or may a plain model fall through to a pool member?
- Provider list for the first wave.
- Whether the website should mention the sticky choice and the legitimacy rules on the same page as the feature.

## Not doing
- Copying FreeLLMAPI code, its signed catalog or its premium feed.
- Inventing limits: a catalog value is always labelled documented, never reported.
- Image, video and audio generation for now: chat first.
