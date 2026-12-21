# @yf-river/dsh-session-seal

Seals a very long Session into a fresh volume: the new Session keeps the history
the model already sees, and the old log is retired as the previous volume of the
same conversation. The old log is never modified.

## Why

Compaction stops the model from seeing shadowed history, but the append-only log
keeps it forever. Opening, searching, and indexing a long Session pay for events
nobody reads. Sealing writes a new Session whose log is the current model-visible
surface, then archives the old one.

## Automatic sealing

When `autoSeal` is enabled, the Host scans live Sessions on a timer and also
checks a Session whenever its Agent becomes idle. A Session is sealed once its
stored log reaches `thresholdBytes`.

The threshold uses the **physical compressed log size** reported by session
persistence, not the decompressed size. JSONL logs compress to roughly a quarter
of their event size, so `8 MiB` here corresponds to about 30–40 MiB of events.

A Session is skipped when any of the following holds:

- it is archived;
- it is a subagent or side Session (`header.origin` is set);
- its Agent is running, has queued input, or holds an active goal;
- it is already being sealed, or it failed within the cooldown window;
- its log has no usable compaction summary (`NO_COMPACTION`, `NO_CHECKPOINT`,
  `NOTHING_TO_SEAL`); this is logged and retried after the cooldown.

Only live Sessions are scanned. A stored Session that is not loaded is not using
process memory, and scanning every stored log on disk would decompress large
artifacts for no benefit.

## Restart after a seal

A manual seal replaces the current volume, but the process keeps the old volume's
in-memory events until it exits. With `restartAfterSeal`, a successful automatic
seal schedules a Host exit after `restartDelayMs`. The supervisor relaunches the
process; without a supervisor (`systemd` or `pm2`), the exit is refused and only
logged.

The restart waits while any live Agent is running, has queued input, or holds an
active goal, and re-checks every `restartRetryMs`. It exits through the launcher's
`appExit`, so shutdown drains normally and the service's own `Restart=always`
policy brings the process back. When neither the restart-button plugin
(`restartControl`) nor a launcher `appExit` is available — for example the web
profile with restart-button disabled and official session-auto-resume enabled —
a systemd fallback schedules `systemctl restart dsh-web` on a transient timer
outside the Host cgroup (`DEFAULT: 500ms`).

A restart ends any running turn if one starts while the exit is pending, so the
wait is deliberately conservative. If the `restart-button` plugin is also
installed, its `SIGTERM` snapshot still runs; idle Sessions are not in that
snapshot, so an automatic restart normally resumes nothing.

Automatic-seal decisions are mirrored to the Host logger and appended to
`$DSH_HOME/storages/session-seal/journal.log` (default `~/.dsh`), because the
deployment's logger exporter may not print to the journal. Read that file to
confirm a scan, seal, skip, or restart after deployment.

## Configuration

```yaml
- id: session-seal
  name: '@yf-river/dsh-session-seal'
  config:
    autoSeal: true
    thresholdBytes: 8388608
    scanIntervalMs: 60000
    restartAfterSeal: true
    restartDelayMs: 5000
    restartRetryMs: 5000
    cooldownMs: 600000
```

| Field | Default | Meaning |
|---|---|---|
| `autoSeal` | `false` | Enable the automatic scan and seal |
| `thresholdBytes` | `8388608` (8 MiB) | Physical log size that triggers a seal |
| `scanIntervalMs` | `60000` | Time between background scans |
| `restartAfterSeal` | `true` | Exit after a successful automatic seal so a supervisor relaunches |
| `restartDelayMs` | `5000` | Wait after the seal before checking for an exit |
| `restartRetryMs` | `5000` | Wait before re-checking a deferred restart |
| `cooldownMs` | `600000` | Minimum interval between attempts for one Session |

Invalid configuration fails at load. Because profile patches replace the whole
`config` object, list every key you want to keep when overriding this entry.

Manual sealing stays available from the Session context menu and from
`POST /plugin/session-seal`, which accepts `{ sessionId, dryRun }`.

## Boundaries

- Sealing requires a compaction summary; a volume with no compaction yet is
  skipped until it reaches one.
- The new volume has `parentSession` pointing at the retired one and keeps its
  position, pin, workspace membership, and title. The retired volume is archived.
- A client showing the retired volume may stay on it after an automatic seal; a
  Host restart does not reload the page. The client-side session split plugin
  redirects panes to the successor volume when installed.

## Files

| File | Role |
|---|---|
| `index.js` | Host half: seal operation, HTTP route, and manual/auto entry points |
| `auto-seal.js` | Threshold scan, cooldown, restart scheduling |
| `test/seal-auto.test.mjs` | Policy unit tests |
| `seal-core.js` | Pure log fold and sealed-seed construction |
| `client.js` | Browser half: menu action and seal dialog |
| `cordis.patch.yml` | Inserts this bundle |

## License

MIT
