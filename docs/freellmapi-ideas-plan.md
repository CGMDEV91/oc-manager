# Plan: what we take from FreeLLMAPI (reviewed 2026-12-10)

> **Status:** done in 0.18.0 (ADR-046, ADR-047). Left out: OVH AI Endpoints and keyless accounts; `CLAUDE_CODE_AUTO_MODE_SERVER` not set (effect unknown).

Status: proposed, nothing built. Source read: github.com/tashfeenahmed/freellmapi at commit `3251ddd` (2026-12-09, MIT,
TypeScript, ~870 server files) and freellmapi.co. It continues the leftovers of `free-provider-pool-plan.md` (Part 1).

## Ground rules (same as before)
- We **reimplement** the ideas in our Python base; no code is copied. Where a technique comes from them, the module
  docstring says so ("idea from FreeLLMAPI, MIT").
- No remote catalog, no paid feed, no phoning home. Free limits are never invented: they come from the provider's own
  headers, from errors, or are set by hand (`providers/compat.py` docstring).
- Plain models never switch accounts. Everything about switching applies to **Autoswitch** only.
- Only providers with a real company, terms and a stated free tier. The anonymous gateways that make up most of their
  "10.1 billion tokens" (ElectronHub, airforce, cheapllm.shop, tokenreply...) are left out: prompts would go to unknown
  third parties.

## What we already have (so it is not redone)
- Autoswitch (`services/autoswitch.py`): free accounts in the person's order, next one on limit/error before the first
  byte, never a paid account, `x-och-routed-via` header on the answer.
- Limits: `quota_manager` (blocks with `blocked_until`, `set_provider_limits` from headers, `apply_error`), the OpenAI
  adapter reads `retry-after` and `x-ratelimit-reset-*` **on errors** (`providers/openai.py:114`).
- Providers as data: `providers/compat.py` `CATALOG` (Groq, Cerebras, Mistral, NVIDIA) + shared `CompatAdapter`.
- Claude Code: `claude-launch.mjs` already maps opus/sonnet/haiku (`ANTHROPIC_DEFAULT_*_MODEL`, `ANTHROPIC_SMALL_FAST_MODEL`).

---

## Phase 1 (0.18.0): repair tool calls written as text
The biggest win for Claude Code and OpenCode on free models. Open-weight models (Qwen, Llama on Groq/Cerebras, Kimi,
DeepSeek, GLM) often write the tool call as **text** in their own training format, above all right after Autoswitch
changed model mid-task. The agent sees prose, takes it as the final answer, and the task dies.

- New `services/tool_rescue.py`, pure functions, no I/O:
  - `detect(text) -> Dialect | None` and `parse(text, tools) -> list[ToolCall] | None` for four formats:
    1. Kimi/DeepSeek tokens: `<|tool_calls_section_begin|> … <|tool_call_begin|>functions.NAME:0 <|tool_call_argument_begin|>{…}<|tool_call_end|>`
    2. Llama/Groq tags: `<function=NAME>{…}</function>` and `<function=NAME{…}</function>`
    3. Qwen/Hermes XML: `<tool_call>{"name": …, "arguments": …}</tool_call>` (several in a row)
    4. A bare or ```json-fenced object `{"name": KNOWN_TOOL, "arguments": {…}}` that is the **whole** message.
  - Schema gate: the name must be one of the request's tools and the arguments valid JSON (object); text around the
    calls is kept as a text part before them. Anything else → `None` (not a call).
- Where it runs (only when the request has `tools`):
  - OpenAI Chat path (`passthrough._handle_once` / `_relay`, Gemini path in `proxy`) and the Anthropic bridge
    (`anthropic_bridge.from_openai` and `Stream`), so OpenCode and Claude Code both get it.
  - **Streaming**: text deltas are passed through as today, except when the message **starts** with a dialect marker
    (`<|tool`, `<function=`, `<tool_call>`, `{` or ```json). Then the text is held back (max 16 KB) until the
    message ends; parsed → sent as proper `tool_calls` / `tool_use` blocks; not parsed → released as text.
  - Autoswitch: a message that looks like a dialect but cannot be parsed counts as a failed turn **only if nothing was
    sent yet** → next account (same rule as today's errors).
- Setting in Settings > OpenCode/Claude Code: **Repair tool calls written as text** (on by default; off sends
  everything untouched). Usage gets a counter `tool_calls_repaired` so it shows in Usage and Logs.
- Tests: one fixture per dialect (stream and whole), unknown tool name, broken JSON, text + call, call split across
  many deltas, non-tool request untouched; e2e with a stub upstream that answers in each dialect through OpenCode's
  route and through `/anthropic/v1/messages` with Claude Code's `stream-json`.
- ADR-046.

## Phase 2 (0.19.0): use the limits the provider tells us on every answer
Today the remaining quota is only read when the provider already said 429.

- Read `x-ratelimit-remaining-requests|tokens` (+ `-reset-*`, and the `x-ratelimit-remaining`/`-reset` variants) on
  **successful** answers too, in the OpenAI/compat and OpenRouter adapters (`limits_from_headers` grows
  `remaining_from_headers`). Gemini and Anthropic send nothing usable → unchanged (local counting).
- `QuotaState` gains `remaining`, `remaining_at`, `resets_at` (Alembic migration). Kept per account + model + dimension.
- Autoswitch uses it: `remaining == 0` and `resets_at` in the future → skipped until then without spending a request;
  under 10 % → moved to the end of the order for that request.
- Dashboard: Accounts/Overview show "12 of 30 left this minute" when known, marked *reported by the provider*.
- Tests: header parsing per provider (Groq, Cerebras, Mistral, NVIDIA, OpenRouter samples from their docs), skip and
  demote in `autoswitch.pool`, migration up/down.

## Phase 3 (0.20.0): Autoswitch order "Smart" (opt-in)
- Settings > Free accounts > **Order**: *Your order* (today, default) or *Smart*.
- Smart score per free model, every term in 0..1, explainable (no random exploration):
  `score = 0.5·reliability + 0.3·speed + 0.2·headroom`, then `× 0.3` if it answered 429 in the last 10 minutes.
  - reliability: successful / total over its last 50 requests (from `usage_records`, prior 3/4 so a new model is not 0),
  - speed: median latency of the last 20 successes, normalised against the fastest in the pool,
  - headroom: Phase 2 `remaining / limit` when known, 1 otherwise.
- **Sticky per conversation**: a conversation (hash of its first user message + client) stays on the model it used for
  30 minutes while that model can answer; kept in memory only. This also lowers the tool-call dialect problem.
- Settings shows each model's score and why ("92 % ok, 1.4 s, 60 % quota left").
- Tests: score maths, sticky hit/miss/expiry, order with blocks, *Your order* unchanged.
- ADR-047.

## Phase 4 (0.21.0): more free providers (catalog entries)
Each one is checked against its **current** docs when added (free tier, terms, whether free prompts are used for
training); `free_note` says it plainly, e.g. "free prompts may be used for training".

| Provider | Base URL | Notes for the entry |
| --- | --- | --- |
| Cohere | `https://api.cohere.ai/compatibility/v1` | trial key, terms forbid production use |
| Z.ai (GLM Flash) | `https://api.z.ai/api/paas/v4` | `glm-*-flash` free; reasoning before the first byte, timeout 60 s |
| Hugging Face router | `https://router.huggingface.co/v1` | small monthly credit on the free plan |
| Ollama Cloud | `https://ollama.com/v1` | free plan by GPU time; many listed models answer 403 → filter on first use; timeout 120 s |
| LLM7 | `https://api.llm7.io/v1` | key optional; hourly request cap |
| OVHcloud AI Endpoints | (from OVH docs) | anonymous mode with a low rate; key mode higher |
| Kilo Gateway | `https://api.kilo.ai/api/gateway/v1` | `:free` routes keyless, per-IP cap; free prompts logged for training |
| Pollinations | `https://gen.pollinations.ai` (check) | needs a publishable key; models list is public |
| Cloudflare Workers AI | `https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/v1` | needs the account id; daily free allocation |

- `CatalogEntry` gains `timeout_s`, `keyless: bool` and `base_url_fields` (for Cloudflare's `{account_id}`, asked in
  the Add account form and stored with the account, not secret).
- **Keyless** accounts: no key stored; quota scope `"<provider>-ip"`, so only one per provider (the limit is per IP).
- Model filter on first use: a model that answers 403 "requires a subscription" is disabled with a note, not blocked.
- Not added: OpenCode Zen (since 2026-09 its free models only answer the OpenCode client itself, which OpenCode users
  already have built in), the anonymous gateways, image/speech/embedding providers.
- Each provider: `ProviderKind` member, catalog entry, Guides card, `_NOT_CHAT` review, a test with a fake upstream.

## Phase 5 (0.21.x): small ones
1. **Models that no longer exist**: a `model_unavailable` that says the model was removed/decommissioned (404/410 with
   "decommissioned", "deprecated", "does not exist") disables that **alias** with a notification, instead of a timed block.
2. **Who answered**: the chat and the Office show the real account and model of an Autoswitch answer (already in
   `x-och-routed-via`; add it to the usage record and to the Office event), e.g. "Autoswitch → Groq · gpt-oss-20b".
3. **Switch note (opt-in, off)**: when Autoswitch moves a conversation to another model, add one short system line
   ("This conversation was started by another model; call tools with the standard tool format"). No summary request:
   it costs nothing and helps the new model keep the tool format.
4. **Claude Code**: test `CLAUDE_CODE_AUTO_MODE_SERVER=0` with our models; if it keeps auto mode working with a
   non-Anthropic model, `claudeEnv` sets it only when the model is not Anthropic's.

## Order, size and checks
| Phase | Version | Size | Main files |
| --- | --- | --- | --- |
| 1 Tool-call repair | 0.18.0 | M | `services/tool_rescue.py`, `passthrough.py`, `anthropic_bridge.py`, `proxy.py`, settings, Usage |
| 2 Limits from headers | 0.19.0 | S-M | adapters, `quota_manager.py`, migration, `autoswitch.pool`, Accounts UI |
| 3 Smart order | 0.20.0 | M | `autoswitch.py`, new `services/autoswitch_score.py`, Settings UI |
| 4 Providers | 0.21.0 | M (per provider S) | `providers/compat.py`, `models/provider.py`, Add account form, Guides |
| 5 Small ones | 0.21.x | S each | `quota_manager.py`, usage/Office, `claude-launch.mjs` |

Every phase: backend pytest, frontend vitest, scripts `node --test`, e2e on the throwaway stack (ports 18787/18788,
stub upstream), CHANGELOG, README, Guides, `.ai/memory` entry, and a question before commit and deploy.

## Risks
- Phase 1 holds back text that starts like a tool call: a reply that legitimately starts with `{` arrives at the end
  instead of streaming. Limited to requests with tools and to the first characters of a message.
- Phase 3 can move a conversation less predictably than *Your order*: that is why it is opt-in, sticky and explained.
- Phase 4 providers change their free tiers often (their repo is full of "dropped in V4", "locked since 2026-09"):
  each entry links the provider's own limits page and the guide says limits may change.
