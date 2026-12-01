#!/usr/bin/env bash
# Registers @yf-river/dsh-lens as a local dsh profile plugin for development.
#
# Usage: register.sh [profile]   (default: web)
set -euo pipefail

PROFILE="${1:-web}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

if ! command -v dsh >/dev/null 2>&1; then
  dsh() { bunx @deepseek-ai/dsh "$@"; }
fi

# The merged plugin supplies both halves, so the upstream pair must not stay
# enabled alongside it: they would register the same slots and remote namespace.
dsh plugin --profile "$PROFILE" remove dsh-context || true
dsh plugin --profile "$PROFILE" remove dsh-cost-meter || true
dsh plugin --profile "$PROFILE" add .
