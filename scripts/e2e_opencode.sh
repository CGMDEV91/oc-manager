#!/usr/bin/env bash
# End-to-end: real OpenCode -> proxy -> Gemini for every model defined in accounts.local.json.
# Keys never pass through this script's output.
set -euo pipefail
cd "$(dirname "$0")/.."
set -a; . ./.env; set +a
API=http://127.0.0.1:8787; ADM=(-H "Authorization: Bearer ${OCH_ADMIN_TOKEN:-${FAM_ADMIN_TOKEN:-}}" -H "content-type: application/json")

echo "== import accounts"
python3 scripts/import_accounts.py "${1:-accounts.local.json}"

echo "== connection test per account"
curl -s "${ADM[@]}" $API/api/aliases | python3 -c '
import json,sys; seen={}
for a in json.load(sys.stdin):
    if a["enabled"]: seen.setdefault(a["account_id"], a["upstream_model"])
print(" ".join(f"{k}:{v}" for k,v in seen.items()))' | tr ' ' '\n' | while IFS=: read -r id model; do
  [ -n "$id" ] || continue
  echo "account $id ($model): $(curl -s "${ADM[@]}" -X POST "$API/api/accounts/$id/test?model=$model" | python3 -c 'import json,sys; d=json.load(sys.stdin); print("ok" if d["ok"] else "FAIL", d["error_class"] or "", d["latency_ms"], "ms")')"
done

CFG=$HOME/.config/opencode-accounts-manager/opencode.json
echo "== /models in OpenCode"
OPENCODE_CONFIG=$CFG opencode models free-accounts
ALIASES=$(OPENCODE_CONFIG=$CFG opencode models free-accounts | sed 's#^free-accounts/##')

WORK=$(mktemp -d); trap 'rm -rf "$WORK"' EXIT; cd "$WORK"
printf 'the secret code is ALBATROS-42\n' > note.txt; printf 'second part: ZETA-7\n' > note2.txt
for alias in $ALIASES; do
  echo "== agentic run via $alias"; rm -f result.txt
  OPENCODE_CONFIG=$CFG timeout 240 opencode run --pure -m "free-accounts/$alias" \
    "Read note.txt, then read note2.txt (one tool call at a time), then create result.txt containing both codes. Finally reply with only the two codes." 2>&1 | tail -4 || true
  echo "result.txt: $(tr '\n' ' ' < result.txt 2>/dev/null || echo MISSING)"
done
cd - >/dev/null

echo "== usage events (alias -> account)"
curl -s "${ADM[@]}" "$API/api/usage/events?limit=200" | python3 -c '
import json,sys,collections
ev=json.load(sys.stdin); c=collections.Counter((e["alias_id"],e["account_id"],e["http_status"],e["error_class"]) for e in ev)
for k,v in sorted(c.items(), key=str): print(v, "x", k)
print("tool_calls:", sum(e["tool_calls"] for e in ev), " estimated:", sum(e["estimated"] for e in ev), " tokens in/out:", sum(e["input_tokens"] for e in ev), sum(e["output_tokens"] for e in ev))'
