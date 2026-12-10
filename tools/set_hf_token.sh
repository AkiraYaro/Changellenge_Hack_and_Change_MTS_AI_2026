#!/usr/bin/env bash
# Записывает HF_TOKEN в локальный .env и в /srv/energytool/.env на сервере ccv-relay.
# Значение вводится скрытно и никуда не печатается.
set -euo pipefail
cd "$(dirname "$0")/.."
read -rsp "HF_TOKEN: " TOKEN; echo
[ -n "$TOKEN" ] || { echo "пусто"; exit 1; }
touch .env
grep -v '^HF_TOKEN=' .env > .env.tmp || true
printf 'HF_TOKEN=%s\n' "$TOKEN" >> .env.tmp && mv .env.tmp .env
printf 'HF_TOKEN=%s\n' "$TOKEN" | ssh ccv-relay \
  'cd /srv/energytool && touch .env && { grep -v "^HF_TOKEN=" .env; cat; } > .env.new && mv .env.new .env && chmod 600 .env'
unset TOKEN
echo "готово"
