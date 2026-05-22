#!/usr/bin/env bash
set -euo pipefail

: "${PIONEER_API_KEY:?Set PIONEER_API_KEY before sourcing this helper}"

export ANTHROPIC_BASE_URL="${ANTHROPIC_BASE_URL:-https://api.pioneer.ai/v1}"
export ANTHROPIC_API_KEY="$PIONEER_API_KEY"
export CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY="${CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY:-1}"

printf 'Pioneer Claude Code env ready: ANTHROPIC_BASE_URL=%s, model discovery=%s\n' \
  "$ANTHROPIC_BASE_URL" "$CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY"
