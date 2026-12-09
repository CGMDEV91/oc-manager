#!/usr/bin/env bash
# Launches OpenCode with the app's models added, from whatever folder you are in.
set -euo pipefail
ROOT="$(cd "$(dirname "$(readlink -f "$0")")/.." && pwd)"
export OCH_API_TOKEN="$(grep -E '^(OCH|OCM|FAM)_API_TOKEN=' "$ROOT/.env" | head -1 | cut -d= -f2-)"
export OPENCODE_CONFIG="$HOME/.config/opencode-accounts-manager/opencode.json"
exec opencode "$@"
