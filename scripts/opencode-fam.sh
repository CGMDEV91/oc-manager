#!/usr/bin/env bash
# Launches OpenCode with the app's models added, from whatever folder you are in.
set -euo pipefail
ROOT="$(cd "$(dirname "$(readlink -f "$0")")/.." && pwd)"
export FAM_API_TOKEN="$(grep -E '^FAM_API_TOKEN=' "$ROOT/.env" | cut -d= -f2-)"
export OPENCODE_CONFIG="$HOME/.config/opencode-accounts-manager/opencode.json"
exec opencode "$@"
