#!/bin/sh
# Start the Team Hub. Configuration comes from teams.json beside this script
# unless TEAM_HUB_CONFIG points at another file.
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
cd "$HERE"

if [ ! -f "${TEAM_HUB_CONFIG:-$HERE/teams.json}" ]; then
  printf 'team-hub: %s is missing; copy teams.example.json to teams.json and edit it\n' \
    "${TEAM_HUB_CONFIG:-$HERE/teams.json}" >&2
  exit 1
fi

exec node server.mjs "$@"
