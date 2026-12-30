#!/bin/bash
# Hidden launcher for the dedicated shopping Chrome profile (managed by com.hyf.dsh-shopping-chrome).
# Chrome is started in the background with -g -j; its window is minimized once at startup and its state is never polled afterwards.
set -u

PROFILE='/Users/huyunfei/.dsh/shopping-browser/profile'
ONCE='/Users/huyunfei/.dsh/shopping-browser/minimize-once.mjs'
NODE='/Users/huyunfei/.nvm/versions/node/v24.22.3/bin/node'

profile_running() {
  pgrep -f -- "--user-data-dir=$PROFILE" >/dev/null 2>&1
}

if ! profile_running; then
  # -g keeps the app in the background, -j hides it at launch; never activate a foreground window.
  /usr/bin/open -gj -na '/Applications/Google Chrome.app' --args \
    --remote-debugging-port=9222 \
    --user-data-dir="$PROFILE" \
    --no-first-run --no-default-browser-check \
    --window-size=1440,1000 about:blank >/dev/null 2>&1
  for _ in $(seq 1 30); do
    sleep 0.5
    profile_running && break
  done
  for _ in $(seq 1 30); do
    curl -s -m 1 http://127.0.0.1:9222/json/version >/dev/null 2>&1 && break
    sleep 0.5
  done
  if [ -x "$NODE" ] && [ -f "$ONCE" ]; then
    "$NODE" "$ONCE" >/dev/null 2>&1 || true
  fi
fi

# Keep the LaunchAgent job alive while this profile's Chrome lives; launchd restarts us when it exits.
while profile_running; do
  sleep 5
done
exit 0
