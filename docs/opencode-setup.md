# Connecting OpenCode

> The recommended setup is the installer (see the README). The steps below are the manual alternative on WSL/Linux.

## 1. Start the backend
```bash
scripts/init_env.sh && node scripts/oc-manager.mjs start   # creates .env, then Docker Compose (loopback only)
```

## 2. Add your accounts
One entry per Google account (one API key each, from different projects); every entry in `models` becomes one model in OpenCode's `/models`, with the name you choose:

```bash
cp accounts.example.json accounts.local.json   # gitignored
# edit: provider (gemini|anthropic|openai), name, api_key, project_id, tier (Gemini only), legitimacy_ack (free Gemini),
#       models[] = [{model, display_name}] — list a key's models first with POST /api/accounts/provider-models
python3 scripts/import_accounts.py
```

- The project ID is shown in https://aistudio.google.com/apikey ("Project" column), e.g. `gen-lang-client-0123456789`.
- Re-running the import is safe: existing accounts/models are skipped. Add a new entry and run it again to add an account.
- Keys are stored encrypted in the backend; `accounts.local.json` holds them in clear, so delete it after importing if you don't need it.
- The dashboard offers the same thing as a form.

## 3. Launch OpenCode with the app's config
The app writes **its own** file, `~/.config/opencode-accounts-manager/opencode.json`, and never touches your `opencode.json`. OpenCode merges it on top of your global config:

```bash
scripts/opencode-fam.sh        # exports FAM_API_TOKEN and OPENCODE_CONFIG, then runs opencode
```

Notes (verified on OpenCode 1.19.6, see `research.md` §1):

- **Restart OpenCode after each sync.** OpenCode does not hot-reload this file, and it doesn't call `/v1/models`: the catalog is the `models` map in the config. Reopening `/models` is not enough.
- `enabled_providers` is **replaced**, not merged. If your global config restricts providers, the generated file includes your list plus `free-accounts`, `fam-claude` and `fam-openai` (the ones that have models). If you change your list, run "Sync now" again (`POST /api/opencode/sync`).
- Format: V1 (`provider`) for OpenCode 1.x, V2 (`providers`) for 2.x. Detected with `opencode --version`, or forced with `FAM_OPENCODE_FORMAT`. OpenCode 2 also reads the V1 format (checked with 2.4.5), so when the version cannot be detected (for example inside Docker) V1 is a safe choice for both.
- If `opencode run` hangs right after `init`, try `--pure`. In Phase 0 the hang was caused by an external plugin.

## 4. Limit errors in the TUI
OpenCode retries 429s by itself. So:

- **Per-minute limit**: the app returns `429` + `retry-after`. OpenCode waits and retries **on the same model**. Meanwhile the proxy answers from its own state, without calling Gemini.
- **Daily or monthly limit**: the app returns `403` (configurable with `FAM_LIMIT_ERROR_STATUS_LONG`). OpenCode shows the message right away, for example:

  `Gemini Flash (Personal) has reached its daily limit (RPD). Recovers at 09:00 (Europe/Madrid). Other models in your dashboard still have quota: Gemini Flash (Work) (free-accounts/gemini-flash-work). To keep working, select one with /models. Daily quotas refill every 24 h at 09:00 Europe/Madrid (midnight Pacific time).`

  Switching models is up to you: use `/models` and pick the alternative.

## 5. Quota limits and notifications (management API)
All calls need `Authorization: Bearer $FAM_ADMIN_TOKEN`. The dashboard offers the same.

- Configure a known limit (check the current values at https://aistudio.google.com/rate-limit):
  `PUT /api/accounts/{id}/limits` with `{"model": "gemini-3.5-flash-lite", "dimension": "rpd", "limit": 1000}` (`"limit": null` removes it).
- See consumption (local estimate) and limits: `GET /api/accounts/{id}/limits`.
- Notifications: `GET /api/notifications?unread=true`, `POST /api/notifications/read-all`.
- Alternatives for a model: `GET /api/aliases/{id}/alternatives`.

## 6. Dashboard
```bash
oc-manager start                # backend on 127.0.0.1:8787, dashboard on http://oc-manager.localhost:8788
```
```bash
oc-manager password             # once; asks for a password
```
Then open http://oc-manager.localhost:8788. For frontend development: `cd frontend && npm install && npm run dev` (proxies `/api` to the backend); tests: `npm test`.
