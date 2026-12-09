#!/usr/bin/env bash
# Brings up Rulark inside a Claude Code cloud container: PostgreSQL 16 from the image,
# the rulark database, dependencies, migrations, and the server on 127.0.0.1:8787.
# Safe to run again; it skips what is already up. The container is ephemeral, so the
# database starts empty in each new container.
set -euo pipefail
cd "$(dirname "$0")/.."

url="postgres://postgres:postgres@127.0.0.1:5432/rulark"
mcp_up() { curl -s -o /dev/null -X POST http://127.0.0.1:8787/mcp; }

if mcp_up; then echo "rulark: already running"; exit 0; fi

if ! pg_isready -q -h 127.0.0.1 -p 5432; then
  pg_ctlcluster 16 main start
  for _ in $(seq 20); do pg_isready -q -h 127.0.0.1 -p 5432 && break; sleep 0.5; done
fi
su postgres -c "psql -q -c \"alter user postgres password 'postgres'\""
su postgres -c "psql -tAc \"select 1 from pg_database where datname = 'rulark'\"" | grep -q 1 \
  || su postgres -c "createdb rulark"

[ -d node_modules ] || npm ci --no-audit --no-fund
DATABASE_URL="$url" npm run --silent db:migrate

DATABASE_URL="$url" setsid nohup node_modules/.bin/tsx src/entry/node-main.ts >>/tmp/rulark.log 2>&1 &
for _ in $(seq 40); do mcp_up && { echo "rulark: running on http://127.0.0.1:8787/mcp (log: /tmp/rulark.log)"; exit 0; }; sleep 0.5; done
echo "rulark: server did not start; see /tmp/rulark.log" >&2
exit 1
