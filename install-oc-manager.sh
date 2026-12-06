#!/usr/bin/env bash
# Installer for Linux / WSL / macOS. On Windows use install-oc-manager.cmd.
if ! command -v node >/dev/null; then
  printf '\n  x Node.js 18 or newer is missing. Install it before running the installer:\n'
  printf '      nvm install --lts          (https://github.com/nvm-sh/nvm)\n'
  printf '      or download it from https://nodejs.org\n'
  printf '    Then open a new terminal and run this installer again.\n\n'
  exit 1
fi
exec node "$(cd "$(dirname "$0")" && pwd)/scripts/install-oc-manager.mjs" "$@"
