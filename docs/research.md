# Phase 0 — Research

Checked on **2026-12-03**. Each finding is marked as:

- **[verified]**: reproduced by hand on this machine.
- **[docs]**: taken from documentation only.
- **[not reproduced]**: documented but not tested.

Environment: OpenCode **1.19.6** (`~/.opencode/bin/opencode`), Python 3.12.3, Node 26, Docker 29, WSL2.

---

## 1. OpenCode

### 1.1 Config format: V1 vs V2

| | V1 | V2 |
|---|---|---|
| Key | `provider` | `providers` |
| Package | `npm: "@ai-sdk/openai-compatible"` | `package: "@opencode/ai/providers/openai-compatible"` |
| Endpoint | `options.baseURL`, `options.apiKey` | `settings.baseURL`, `env: [...]` |
| Models | `models.<id>.{name, tool_call, reasoning, attachment, limit{context,output}, modalities, cost}` | `models.<id>.{modelID, name, capabilities{tools,input,output,reasoning}, limit{context,input,output}, cost, disabled}` |

- **[docs]** The current docs (https://opencode.ai/docs/providers, https://opencode.ai/docs/models) only show V2. The schema https://opencode.ai/config.json keeps `provider` but marks it `"deprecated": true`.
- **[docs]** The install page points V2 to `opencode.ai/v2/install`, `opencode-v2` (brew) and Docker `2.0.0`. That suggests V2 means the 2.x line. No page says so explicitly.
- **[docs]** The "Migrate from V1" guide is not reachable: `/docs/migrate` and `/docs/v2` both return 404.
- **[verified]** On **1.19.6**, a V1 `provider` config is loaded: `opencode models free-accounts` lists the models. A V2 `providers` config is ignored: `Provider not found`, and `opencode debug v2` returns `"providers": []`.
- **Conclusion**: generate **V1** for 1.x and **V2** for ≥2.x, detected with `opencode --version`. The V2 generator can only be checked against the schema until 2.x is installed.

### 1.2 Config file locations and merging

- **[docs]** Order from lowest to highest precedence (https://opencode.ai/docs/config):
  1. global `~/.config/opencode/opencode.json(c)`;
  2. project files `opencode.json(c)`, then `.opencode/opencode.json(c)`, from the farthest directory to the closest;
  3. system config `/etc/opencode`;
  4. managed config.
- **[docs]** Objects are merged. Arrays and scalars are replaced.
- **[verified]** `OPENCODE_CONFIG=<file>` works. The startup log shows this load order:
  1. `~/.config/opencode/config.json`
  2. `opencode.json`
  3. `opencode.jsonc`
  4. **`$OPENCODE_CONFIG`**
  5. `~/.opencode/opencode.json(c)`

  The binary also recognises `OPENCODE_CONFIG_DIR` and `OPENCODE_CONFIG_CONTENT` **[not reproduced]**.
- **[verified]** The `provider` maps merge: the resolved config contains the user's own providers plus `free-accounts`.
- **[verified] ⚠ Pitfall: `enabled_providers` is replaced, not merged.** The global config sets `enabled_providers: ["Example AI - Cloud", "Example AI - OnPremise"]`, so our provider stays hidden (`Provider not found`). Our file therefore has to declare `enabled_providers` = (the effective list, read from the global config) ∪ `free-accounts`. With that union, `opencode models` shows the 6 + 2 models of those providers plus ours. Same story for `disabled_providers` if the user uses it.
- **Conclusion**: the app writes **its own file** and never touches the personal `opencode.json`. It only reads it to compute the `enabled_providers` union. The user launches OpenCode with `OPENCODE_CONFIG=<path>` (alias or wrapper).

### 1.3 Catalog reload and `/v1/models`

- **[verified]** OpenCode **never calls** the provider's `/v1/models`. The stub server saw no `GET` during `opencode models`, `run` or `serve`. The catalog comes **only** from the `models` map in the config.
- **[docs]** Automatic discovery exists only for Ollama, LM Studio and vLLM.
- **[docs]** "Configuration files normally reload automatically."
- **[verified]** On 1.19.6, `opencode serve` **does not reload** the `OPENCODE_CONFIG` file. Tested with both an atomic replace (`os.replace`) and an in-place write: `/config/providers` was unchanged after 12 s. **After a restart** the new models appear.
- **Conclusion**: after a sync you have to **restart OpenCode**. Hot reload of global/project files was **[not reproduced]**.

### 1.4 Model fields (V1, 1.19.6)

- **[docs]** Fields:
  - `name`, `family`, `release_date`;
  - `attachment`, `reasoning`, `temperature`, `tool_call`, `interleaved` (booleans);
  - `cost{input,output,cache_read,cache_write}`;
  - `limit{context,output,input?}`;
  - `modalities{input[],output[]}` with `text|audio|image|video|pdf`.
- **[docs]** For a custom model with no catalog entry, the fallbacks are: tools on, text+image input, 200k context, 32k output. That's why we always write `limit` explicitly.
- **[verified]** `name` is the label shown in the selector: `Gemini Flash (Personal)`.

### 1.5 What OpenCode sends

**[verified]** These are the request keys OpenCode sends: `model, messages, stream:true, stream_options:{include_usage:true}, max_tokens, tools, tool_choice`. The auth header is `Authorization: Bearer <value of {env:FAM_API_TOKEN}>`.

On each user turn, OpenCode first sends a **title generation request** (no tools) to `small_model`. If `small_model` points to another provider, that request goes there. In the test config we set `small_model` to our alias.

### 1.6 Error handling and retries — key finding

**[verified]** Measured with `opencode run --pure` against a proxy that synthesizes the error (nothing goes upstream):

| Proxy response | Requests OpenCode sends | What it shows |
|---|---|---|
| 429, `code:"insufficient_quota"` | 5 retries with backoff (>37 s) | nothing before the timeout |
| 429, `retry-after: 36000` | 1, then **waits** for the retry-after | nothing (hangs) |
| 429, `retry-after: 5` | 6 (~26 s) | our `message`, at the end |
| **400 / 402 / 403** | **1** | **`Error: <our message>` immediately** |

The message renders correctly with accents and the full text: `Error: Gemini Flash (Personal) ha alcanzado su límite diario (RPD). Recupera a las 09:00 (Europe/Madrid). Alternativas: free-accounts/gemini-flash-trabajo`.

- **[docs]** The binary's code (bundled AI SDK) treats **429/503/504/529** as retryable. It honours `retry-after`/`retry-after-ms` and uses exponential backoff starting at 2 s.
- **Implication**: a daily-limit 429 makes OpenCode retry several times or hang. The retries never reach Gemini because the proxy answers from its own state. But the message takes seconds to minutes to appear. See ADR-004.

### 1.7 Local environment note

**[verified]** `opencode run` intermittently **hangs after `init`** with the user's environment. It never contacts our provider. With `--pure` (no external plugins) it works every time. The cause is an external plugin in the user's setup, not something on our side. The manual tests use `--pure`.

---

## 2. Gemini (OpenAI-compatible endpoint)

Base URL: `https://generativelanguage.googleapis.com/v1beta/openai/`. Auth: `Authorization: Bearer <key>`. The tested key has the new `AQ.` format and works. Docs: https://aistudio.google.com/docs/openai.

### 2.1 Models

- **[verified]** `GET /models` returns 200 with IDs **prefixed with `models/`**, e.g. `models/gemini-3.5-flash-lite`.
- **[verified] A listed model is not necessarily usable.**
  - `gemini-2.5-flash` and `gemini-2.5-flash-lite` → **404 NOT_FOUND**: "no longer available to new users… use models/gemini-3.5-flash-lite".
  - `gemini-flash-latest`, `gemini-3.5-flash` and `gemini-3.1-flash-lite` → **503 UNAVAILABLE** ("high demand") at the time of the test.
  - `gemini-3.5-flash-lite` and `gemini-flash-lite-latest` → 200.

  So "Probar conexión" in the app has to send a real minimal call, not just check the listing.

### 2.2 Chat completions

- **[verified]** Non-streaming works: 200, with `usage{prompt_tokens, completion_tokens, total_tokens}`.
- **[verified]** Streaming works: `text/event-stream`.
  - Every chunk carries **cumulative `usage`**. There is **no separate final chunk with `choices: []`**, so the last `usage` seen is the total.
  - `prompt_tokens_details.cached_tokens` sometimes appears.
  - The stream ends with `data: [DONE]`.
- **[verified]** Tool calls work, both streaming and non-streaming.
  - The `tool_call` arrives complete in a single chunk, with an `id` like `call_<digits>`.
  - **In streaming, the final chunk carries `finish_reason:"stop"`, not `"tool_calls"`.** Non-streaming does return `"tool_calls"`.
  - The `tool_call_id` round-trip works.
- **[verified] ⚠ `thought_signature`.** Gemini 3.x returns `extra_content.google.thought_signature` in messages and in each `tool_call`. **OpenCode (`@ai-sdk/openai-compatible`) drops it** when it sends the history back. Gemini then answers **400**: "Function call is missing a thought_signature in functionCall parts…". To fix it, the proxy caches `tool_call_id → extra_content` from responses and re-injects it into the assistant `tool_calls` of the next request when it's missing. With that fix, an agentic session with 3 chained tools (read, read, write) worked end to end. The proxy also has to pass any unknown fields through untouched.
- **[docs]** The dummy signature values (`skip_thought_signature_validator`, …) don't appear in the current docs. We don't use them.

### 2.3 Error format — key finding

- **[verified]** Errors from the OpenAI-compatible endpoint come **in Google format, wrapped in a JSON array**: `[{"error":{"code":429,"message":"…","status":"RESOURCE_EXHAUSTED","details":[…]}}]`. They are **not** in OpenAI format.
- **[verified]** A real 429 for RPM was triggered with a burst of 25 requests (9 got 200, 16 got 429). See `docs/fixtures/gemini/429_rpm_free_tier.json`. It contains:
  - `google.rpc.QuotaFailure.violations[]` with:
    - `quotaMetric: generativelanguage.googleapis.com/generate_content_free_tier_requests`
    - `quotaId: GenerateRequestsPerMinutePerProjectPerModel-FreeTier`
    - `quotaDimensions{location, model}`
    - `quotaValue: "15"`
  - `google.rpc.RetryInfo.retryDelay: "33s"`
  - `google.rpc.Help`
  - a `message` that repeats the metric, limit and model.

  The `quotaId` says it outright: **per project and per model**.
- How to tell the dimensions apart:
  - by `quotaId`: `…PerMinute…` → RPM; `…PerDay…` → RPD; `…InputTokens…PerMinute…` → TPM;
  - by `quotaMetric`: `…_requests` vs `…_input_token_count`.
  - RPD and TPM were **[not reproduced]**: triggering them would burn the daily quota. The IDs are inferred from the RPM pattern and confirmed with the docs.
- **[docs]** https://aistudio.google.com/docs/api-errors:
  - 429 = `rate_limit_exceeded` (per minute/second) or `quota_exceeded` (daily);
  - 403 `permission_denied` covers invalid key, restricted project, `FREE_TIER_VERIFICATION_REQUIRED` and "API key reported as leaked";
  - 400 `failed_precondition` covers prerequisites such as billing;
  - "do not retry 400, 402, 403".
- **[verified]** 503 `UNAVAILABLE` (overload) and 404 `NOT_FOUND` (model) were captured as fixtures.

Fixtures saved in `docs/fixtures/gemini/` (key-free; `thought_signature` values are opaque and not secret):

- `200_*`: text and tool calls, streaming and non-streaming
- `429_rpm_free_tier`
- `503_unavailable`
- `404_model_unavailable_new_users`
- `400_missing_thought_signature`

### 2.4 Limits

Source: https://aistudio.google.com/docs/rate-limits **[docs]**.

- "Rate limits are applied per project, not per API key."
- Dimensions: RPM, TPM (input) and RPD. Plus TPD on some models, IPM, built-in tool limits, and spend-based limits over a 10-minute window on paid tiers.
- "Requests per day (RPD) quotas reset at midnight Pacific time."
- "Specified rate limits are not guaranteed and actual capacity may vary". Limits change with the tier.
- The per-model figures for free flash and flash-lite are **not on the page**. They are at https://aistudio.google.com/rate-limit, which needs a session.
- **[verified]** The free-tier RPM for `gemini-3.5-flash-lite` on this project is **15**, taken from `quotaValue`. The app should **learn** the `quotaValue` from the 429 and save it with `source=provider`.
- **[docs]** troubleshooting: "Creating a new API key in the same project won't resolve the error." This confirms that quota belongs to the project.

### 2.5 Terms (Spain / EEA)

Sources: Gemini API Additional Terms (https://aistudio.google.com/docs/terms, in force since 2026-03-23) and Google APIs ToS (https://developers.google.com/terms, last modified 2021-11-09) **[docs]**.

- **Circumvention.** APIs ToS §2(d): "You agree to, and will not attempt to circumvent, such limitations documented with each API." No clause explicitly bans having several projects. But **chaining free projects to add up quota is very close to "circumventing"**. That supports rule 3 (legitimacy confirmation, recommended free → paid use) and rule 1 (no automatic rotation).
- **Third parties / proxy.** APIs ToS §4(a)(1): you may not sublicense the API or "create an API Client that functions substantially the same as the APIs and offer it for use by third parties". §5(e): content returned by the APIs may not be resold or redistributed. **The app must be personal and single-user, and must not be exposed to other people.** By default it listens on `127.0.0.1`.
- **Competing models.** "You may not use the Services to develop models that compete with the Services." This doesn't apply here: we only use the outputs in a coding assistant.
- **EEA.** "You may use only Paid Services when making API Clients available to users in the European Economic Area, Switzerland, or the United Kingdom." For personal use by the developer, the app isn't being made available to third parties. **If it were ever shared with other people in the EEA, it would have to use paid projects only.** Also, in the EEA, "the terms under 'How Google uses Your Data' in 'Paid Services' apply to all Services, including … unpaid quota". For a user in Spain, that means the paid data terms (no use for improving products) apply even on the free tier.
- **Other terms.** Users must be 18 or older. Use is for "professional or business purposes, not for consumer use". Outside the EEA, the unpaid tier allows human review of inputs and outputs; the EEA clause above makes that moot for this user.
- **Verdict: viable** for local, personal, single-user use with manual model choice. Conditions:
  1. never expose it to third parties;
  2. keep the legitimacy acknowledgement for each free account;
  3. make the dashboard recommend free → paid.

  These are risks, not blockers. **Your call** whether to accept them.

---

## 3. Cerebras — discarded

Checked on 2026-12-03 **[docs]**:

- https://www.cerebras.ai/pricing: "Add a valid payment method to receive a one-time $5 promotional credit. The credit expires 30 days after activation."
- https://inference-docs.cerebras.ai/support/rate-limits: "Cerebras doesn't currently offer a no-cost tier that renews automatically". "Rate limits apply at the organization level". An admin can set project-level limits.

**This confirms the brief.** We only provide the `ProviderAdapter` interface so a paid adapter can be added later.

---

## 4. Manual test: OpenCode → proxy → Gemini

Throwaway proxy in `scratch/oc/proxy.py` (gitignored): passthrough plus the `thought_signature` cache, logging metadata only. Config tested with `OPENCODE_CONFIG`; no API key appears in it:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "enabled_providers": ["free-accounts"],
  "model": "free-accounts/gemini-flash-personal",
  "small_model": "free-accounts/gemini-flash-personal",
  "provider": {
    "free-accounts": {
      "npm": "@ai-sdk/openai-compatible",
      "name": "Free Accounts",
      "options": { "baseURL": "http://127.0.0.1:8799/v1", "apiKey": "{env:FAM_API_TOKEN}" },
      "models": {
        "gemini-flash-personal": {
          "name": "Gemini Flash (Personal)",
          "tool_call": true, "attachment": true, "reasoning": false,
          "limit": { "context": 1048576, "output": 65536 }
        }
      }
    }
  }
}
```

(In real use, `enabled_providers` is the union with the user's own providers. In this test we limited it to ours, as asked.)

Result **[verified]**: `opencode run --pure -m free-accounts/gemini-flash-personal "Lee nota.txt, después nota2.txt y crea resultado.txt…"`

- 3 chained tool calls: Read → Read → Write. The file was created correctly.
- 5 requests reached the proxy, all for the `gemini-flash-personal` alias → `gemini-3.5-flash-lite`.
- `tool_call_id`s were preserved across turns.
- 1–3 `thought_signature`s were re-injected per turn.
- `usage` was logged on every turn, e.g. `prompt 9633 / completion 19 / cached 6077`.
- `~/.config/opencode/opencode.json` was **not modified** (SHA-256 checksum matches).

---

## 5. OpenCode plugins and events (Office tab, Phase 0)

Checked on **2026-12-05** with OpenCode **1.19.6** (WSL CLI, `opencode run`).

**Method.**
- A scripted OpenAI-compatible **stub** answers on `127.0.0.1` with tool calls. No real model and no real key are
  used, at zero cost.
- A **probe plugin** records event types and **field names only** (no values).
- XDG config/data/state point to a temp directory, so the user's global config and sessions are not touched
  (the checksum of `~/.config/opencode/opencode.json` is unchanged).

### 5.1 Loading [verified]

- An `OPENCODE_CONFIG` file **can declare plugins** with the key **`plugin`** (1.x). All three forms load:
  - a relative file, `"./plugins/probe-file.js"`;
  - a relative directory with a `package.json`, `"./plugins/probe-dir"`;
  - a file auto-discovered in `<config dir>/opencode/plugin/`.
- Relative entries resolve from the config file that contains them.
- Runtime: **Bun**, with global `fetch`. Plugin input keys: `client, project, worktree, directory,
  experimental_workspace, serverUrl, $`.
- The first run after adding a new plugin was slow, and two cold runs hit the 25–60 s timeout. After that, 4 of 4 runs
  each **with no plugin, an empty plugin and three probe plugins** all finished in 2–4 s. Plugins do not cause the
  intermittent hang already noted in §1.

### 5.2 Events seen at runtime [verified]

| Behaviour | Events (1.19.6) |
|---|---|
| New conversation | `session.created` (`info` has `id`, `parentID`, `agent`, `title`, `directory`, ...), then `chat.message` hook (`agent`) |
| Working | `session.status` `{status:{type:"busy"}}` many times per turn |
| Done | `session.status` `idle`, then `session.idle` |
| Tool | `message.part.updated` with `part.type:"tool"`, `part.tool`, `part.state.status` = `pending` → `running` (often several) → `completed` / `error`. `state.input` holds the arguments (from `running` on) |
| Skill | Tool `skill`, argument **`name`** (`state.input.name`) |
| Subagent | Tool **`task`** (`description, prompt, subagent_type`). The child session is a `session.created` with `parentID`, then its own `busy`/`idle`. `task.state.metadata` has `parentSessionId, sessionId` |
| Permission | **`permission.asked`** `{id, sessionID, permission, patterns, metadata, always, tool}`, then **`permission.replied`** `{sessionID, requestID, reply}`. The `permission.ask` hook was **not** called. `opencode run` auto-rejects |
| 429 / 500 from the provider | `session.status` `{type:"retry"}` before each retry (5 times, 1 s apart), then **`session.error`** `{error:{name:"APIError", data:{statusCode, message, isRetryable, responseHeaders, responseBody, metadata}}}` |
| Speed | A whole run with read + bash + skill + subagent took **1.7 s**: events arrive milliseconds apart |

Not seen in `run` mode: `question.asked` (no `question` tool in `run`), `permission.updated` (the 1.x typings name).
`MessageAbortedError` was not reproduced.

### 5.3 Failure behaviour [verified]

- **A hook that throws is not isolated.**
  - A throwing `tool.execute.before` makes **every tool call fail** ("Read notes.txt failed").
  - A throwing `event` hook prints a stack trace into the terminal output.
  - → The Office plugin uses **only the `event` hook**, with the whole body in `try/catch`, and never throws.
- A `fetch` to a closed port without awaiting it (timeout 500 ms) adds no time: 3.06 s against 3.02 s without a plugin
  (mean of 3 runs).

### 5.4 Decisions for the Office plugin

- Hooks: `event` only. Tools, skills and subagents come from `message.part.updated` tool parts.
- Skill name: `part.state.input.name`, and only that key.
- Subagent: `session.created` with `parentID`.
- Agent: `session.created.info.agent`, then the `agent` of user messages (`message.updated` role `user`).
- Errors:
  - `session.error` → `APIError.data.statusCode`, else `ERR`.
  - `session.status retry` → `error` with the first 4xx/5xx number found **locally** in `status.message`, else
    `ERR`. Only the number leaves. The `busy` between retries does not clear the bubble before its minimum time.
- Loading: a `"plugin"` entry in **our own** generated config, as a relative directory
  (`./plugins/fam-office`), next to the config file. This works the same for the WSL file and its Windows copy.

### 5.5 The Office plugin end to end [verified]

Checked on **2026-12-05**, OpenCode 1.19.6 (WSL, `opencode run`), isolated XDG directories, the scripted stub as
provider, and a test backend that generated the OpenCode config.

- The `plugin` arrays of the user's global config and of `OPENCODE_CONFIG` are **both loaded**: ours does not replace
  the user's plugins.
- Reached the stream: session start (with parent for a subagent), busy, tool start/end, skill, permission
  asked/replied, retry errors (429), the final error and idle.
- `opencode run` exits right after its last events: a 150 ms batching delay lost them. Idle, error, wait and session
  end are now sent at once.
- Time of a whole run, 4 runs each, in ms: server up 2831-3746, server down 2913-3246, `FAM_OFFICE=off` 2927-3683,
  no plugin 3255-3524. No measurable cost, and nothing printed with the server down.
- Not verified: OpenCode on Windows or Desktop, the TUI, `question.asked`, an Esc abort, OpenCode 2.x (no plugin
  entry is written for the v2 format).

## 8. OpenCode 2 (checked 2026-12-05 with 2.4.5)

- **[verified]** 2.4.5 (`opencode-linux-x64.tar.gz` from the GitHub release, run with its own HOME) loads a V1
  `provider` config and a native V2 `providers` config with the packages in `sections.py`. `opencode models` lists them.
  npm `opencode-ai` still points to 1.19.6.
- **[verified]** A V1 plugin (function export) is skipped with a warning and OpenCode keeps working. A default object
  with `id` and `setup` loads. `@opencode/plugin`'s `Plugin.define` returns its argument, so no dependency is needed.
- **[verified]** OpenCode 1.19.6 loads the object form through `server()`, and also calls `setup()` with a context
  without `event.subscribe` or `agent.list`.
- **[verified]** Events of a turn with a tool, a skill, a subagent, a 429, a 401 and a permission: see the table in
  ADR-026. There is no `session.status` busy/idle in a run; `session.created` of a session that started before the
  plugin is not delivered; `ctx.agent.list()` returns `{ data: [{ id, name, hidden, mode, ... }] }`.
- **[verified]** Built-in tool names in 2.4.5: edit, glob, grep, question, read, shell, skill, subagent, webfetch,
  websearch, write, execute. `read` takes `path` and `skill` takes `id`.
- **[docs]** https://opencode.ai/docs/migrate-v1, https://opencode.ai/docs/build/plugins/migrate-v1,
  https://opencode.ai/docs/build/plugins/server, https://opencode.ai/docs/providers (2026-12-05).

## 9. `opencode serve` for the Agents chat (checked 2026-12-09 with 1.19.6)

- **[verified]** `opencode serve --hostname 127.0.0.1 --port 0` with `OPENCODE_SERVER_PASSWORD` answers 401 without
  Basic auth (user `opencode`). `--port 0` picked 4096 when it was free. It prints
  `opencode server listening on http://127.0.0.1:<port>` on stdout. `GET /doc` is its OpenAPI.
- **[verified]** 1.19.6 serves both the classic API (`/session`, `/event`, `?directory=`) and the newer `/api/...` one.
  The chat uses the classic one: `GET /project`, `GET /session?directory=&roots=true`, `GET /session/status`,
  `GET /session/{id}/message`, `POST /session` (body `{title?}`), `POST /session/{id}/prompt_async`
  (body `{parts:[{type:"text",text}], agent?, model?:{providerID,modelID}}`), `POST /session/{id}/abort`, `GET /agent`,
  `GET /config/providers`, `GET /permission`, `POST /permission/{id}/reply` (`once|always|reject`).
- **[verified]** One server serves every project: sessions made by the TUI and Desktop in another process are listed and
  resumed (same database). `GET /global/event` streams `{directory, payload}` for all of them; payload is
  `{type, properties}` (`message.part.delta` carries `{sessionID, messageID, partID, field, delta}`).
- **[verified]** End to end with a scripted stub provider, a throwaway backend and the real runner: prompt, `bash`
  permission asked, answered once, command run, reply streamed, session back to idle; folder outside the list 403,
  "always" through Remote 403. Not verified: two processes writing the same session at once.

## 10. Claude Code in stream-json for the chat (checked 2026-12-09 with 2.1.340)

- `claude -p --input-format stream-json --output-format stream-json --verbose` keeps reading user messages
  (`{"type":"user","message":{"role":"user","content":[{"type":"text","text":…}]}}`) on stdin: one process serves many
  turns. `--include-partial-messages` adds `stream_event` frames (content_block_start/delta/stop) for live text.
- `--permission-prompt-tool stdio` sends `{"type":"control_request","request_id","request":{"subtype":"can_use_tool",
  "tool_name","input"}}`; the answer is `{"type":"control_response","response":{"subtype":"success","request_id",
  "response":{"behavior":"allow","updatedInput":…}|{"behavior":"deny","message":…}}}`.
- The client may send `control_request` too: `{"subtype":"set_permission_mode","mode":…}` and `{"subtype":"interrupt"}`.
- Modes: `default` (shown as "manual" by newer builds), `acceptEdits`, `plan`, `bypassPermissions`.
- Transcripts: `~/.claude/projects/<cwd with every non-alphanumeric char as "-">/<uuid>.jsonl`; useful lines are
  `user`, `assistant`, `summary`, `custom-title` and `agent-name`. `--session-id <uuid>` creates, `--resume <uuid>` continues.
- Started from inside another Claude Code session, the inherited `CLAUDE_CODE_*` / `CLAUDECODE` variables make the child
  fail with 401: strip them.

