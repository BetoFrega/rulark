#!/usr/bin/env bash
# Starts PostgreSQL and the Rulark server when a Claude Code cloud session opens on
# the Rulark repository, so the plugin's MCP server answers on 127.0.0.1:8787.
# Elsewhere (another repository, a laptop) it does nothing.
set -euo pipefail

repo="${CLAUDE_PROJECT_DIR:-$PWD}"
[ "${CLAUDE_CODE_REMOTE:-}" = "true" ] || exit 0
[ -f "$repo/scripts/cloud-up.sh" ] || exit 0
exec "$repo/scripts/cloud-up.sh" >&2
