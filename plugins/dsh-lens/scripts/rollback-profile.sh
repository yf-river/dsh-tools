#!/usr/bin/env bash
# Restore a profile manifest and lockfile from a switch-profile.sh backup.
#
# Usage: rollback-profile.sh <profile-dir> <stamp>
#
# Rolls back to the exact bundle list and dependencies that ran before the
# switch, so the two upstream plugins serve again alongside their own config.
set -euo pipefail

PROFILE="${1:?usage: rollback-profile.sh <profile-dir> <stamp>}"
STAMP="${2:?usage: rollback-profile.sh <profile-dir> <stamp>}"

cd "$PROFILE"
[ -f "package.json.bak-$STAMP" ] || { echo "no package.json.bak-$STAMP in $PROFILE" >&2; exit 1; }

cp "package.json.bak-$STAMP" package.json
[ -f "pnpm-lock.yaml.bak-$STAMP" ] && cp "pnpm-lock.yaml.bak-$STAMP" pnpm-lock.yaml
pnpm install --ignore-scripts
echo "restored $STAMP. restart the DSH process serving this profile."
