#!/usr/bin/env bash
# Switch a DSH profile from the two upstream plugins to @yf-river/dsh-lens.
#
# Usage: switch-profile.sh <profile-dir> [--dry-run]
#
# The two upstream bundles are replaced by the merged plugin in one step, so the
# profile never loads dsh-context and dsh-cost-meter alongside dsh-lens (both would
# register the same slots and the same remote namespace). A backup of the profile
# manifest and lockfile lands beside them before anything changes.
set -euo pipefail

PROFILE="${1:?usage: switch-profile.sh <profile-dir> [--dry-run]}"
DRY="${2:-}"
LENS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
STAMP="$(date +%Y%m%d-%H%M%S)"

cd "$PROFILE"
[ -f package.json ] || { echo "no package.json in $PROFILE" >&2; exit 1; }

if [ "$DRY" != "--dry-run" ]; then
  cp package.json "package.json.bak-$STAMP"
  [ -f pnpm-lock.yaml ] && cp pnpm-lock.yaml "pnpm-lock.yaml.bak-$STAMP"
  echo "backup: package.json.bak-$STAMP"
fi

node - "$PROFILE" "$LENS_DIR" "$DRY" <<'NODE'
const fs = require('node:fs')
const [profile, lensDir, dry] = process.argv.slice(2)
const path = `${profile}/package.json`
const pkg = JSON.parse(fs.readFileSync(path, 'utf8'))
const bundles = pkg.dsh?.profile?.bundles
if (!Array.isArray(bundles)) throw new Error('profile has no dsh.profile.bundles')

pkg.dependencies['@yf-river/dsh-lens'] = `link:${lensDir}`
const at = bundles.findIndex(name => name === 'dsh-context')
const kept = bundles.filter(name => name !== 'dsh-context' && name !== 'dsh-cost-meter')
const next = [...kept.slice(0, at < 0 ? kept.length : at), '@yf-river/dsh-lens', ...kept.slice(at < 0 ? kept.length : at)]
pkg.dsh.profile.bundles = next

console.log('removed:', ['dsh-context', 'dsh-cost-meter'].filter(n => bundles.includes(n)).join(', ') || '(none)')
console.log('added:   @yf-river/dsh-lens')
if (dry === '--dry-run') { console.log('dry run: package.json not written'); process.exit(0) }
fs.writeFileSync(path, `${JSON.stringify(pkg, null, 2)}\n`)
console.log('written:', path)
NODE

if [ "$DRY" = "--dry-run" ]; then exit 0; fi
pnpm install --ignore-scripts
echo "done. restart the DSH process serving this profile."
