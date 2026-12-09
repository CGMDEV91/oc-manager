#!/usr/bin/env bash
# Creates .env with random secrets. Never overwrites an existing one.
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f .env ] && { echo ".env already exists: left untouched"; exit 0; }
rand() { head -c 32 /dev/urandom | base64 | tr '+/' '-_'; }
umask 077
sed -e "s|^OCH_MASTER_KEY=.*|OCH_MASTER_KEY=$(rand)|" \
    -e "s|^OCH_API_TOKEN=.*|OCH_API_TOKEN=och-$(rand | tr -d '=')|" \
    -e "s|^OCH_ADMIN_TOKEN=.*|OCH_ADMIN_TOKEN=adm-$(rand | tr -d '=')|" .env.example > .env
echo ".env created. Back up OCH_MASTER_KEY somewhere safe: without it, stored keys and backups are unreadable."
