# Memory monitor

Samples the DSH Host's memory and shows it on a Settings page, so growth is
visible before the process reaches its heap limit and crashes.

## What it measures

| Field | Source | Why |
|---|---|---|
| `heapUsedBytes` / `heapTotalBytes` | `process.memoryUsage()` | The Node heap that OOM actually exhausts |
| `heapLimitBytes` | `v8.getHeapStatistics().heap_size_limit` | The real limit after `--max-old-space-size` |
| `rssBytes` | `process.memoryUsage()` | Host process resident memory |
| `cgroupCurrentBytes` / `cgroupPeakBytes` | `/sys/fs/cgroup/.../memory.current` and `memory.peak` | Total service memory, including children and page cache |
| `cgroupAnonBytes` / `cgroupFileBytes` | `memory.stat` | Distinguishes application memory from file cache |
| `childrenRssBytes` / `childrenCount` | `/proc/<pid>/task/<pid>/children` + each child's `VmRSS` | codebuddy workers and Playwright browsers can exceed the Host itself |

Status is derived from `heapUsedBytes / heapLimitBytes`:

- `warn` at `heapWarnRatio` (default 75%)
- `critical` at `heapCriticalRatio` (default 90%)

A level change writes one line to the Host logger and to the durable journal at
`$DSH_HOME/storages/memory-monitor/journal.log` (default `~/.dsh`, bounded to
1 MiB and truncated from the start when it grows past that). Status changes in
either direction are logged; unchanged samples are not, so the journal stays
small.

## Alerts

Writing a log is not enough when the operator is away from the Host, so a status
transition can also be pushed out:

- `warn` → `critical` → `recovered`, plus a manual test message.
- Repeating `warn` messages wait `cooldownMs` (default 30 minutes); a `critical`
  transition always sends immediately.
- A failing channel is logged and never blocks sampling.

Two channels are supported:

| Channel | How | Target |
|---|---|---|
| `wecom` | `wecom-cli message aibot send --json ...` with a markdown body | `chatId`: the authorized user's WeCom userid |
| `command` | `/bin/sh -c <command>` with the message in `DSH_ALERT_MESSAGE` | `command`: any script or webhook sender |

The `wecom` channel requires `wecom-cli` on the Host `PATH` and an authorized
CLI login (`wecom-cli auth show`). It sends as the configured WeCom bot to the
authorized user. The `command` channel is the escape hatch for any other
channel: an HTTP webhook, a mail command, a custom script.

Every alert names the level, the time, the heap used against its limit, RSS,
service total, child count, and for warn/critical the actions to take.

## Settings page

Settings → 内存监控 (or the plugin's detail page) shows the latest heap, RSS,
service total, child processes, uptime, and the last 20 samples. The page polls
every 5 seconds, has a "Sample now" button, shows whether alerts are enabled,
and has a "Send test alert" button that delivers a test notification through the
configured channel. Copy follows the active locale.

## Routes

| Method | Path | Returns |
|---|---|---|
| GET | `/plugin/memory-monitor` | `{ ok, config, latest, history, notify }` |
| POST | `/plugin/memory-monitor/sample` | `{ ok, latest, history, notify }` after one immediate sample and alert evaluation |
| POST | `/plugin/memory-monitor/notify-test` | `{ ok, result }` from one test notification; `409` when notifications are disabled |

Both routes use `auth: 'required'` and accept only the owner principal, matching
the session-seal and restart-button routes. Older hosts fall back to
`connection.admit({ headers })` when no admitted Peer is passed.

All routes use `auth: 'required'` and accept only the owner principal, matching
the session-seal and restart-button routes. Older hosts fall back to
`connection.admit({ headers })` when no admitted Peer is passed.

The Host also provides `memoryMonitor` with `snapshot()` and `sample()` for
other plugins or scripts.

## Configuration

```yaml
- id: memory-monitor
  name: '@yf-river/dsh-memory-monitor'
  config:
    enabled: true
    intervalMs: 60000
    historySize: 120
    heapWarnRatio: 0.75
    heapCriticalRatio: 0.9
    notify:
      enabled: true
      channel: wecom
      chatId: <authorized user's WeCom userid>
      cooldownMs: 1800000
      timeoutMs: 15000
```

| Field | Default | Meaning |
|---|---|---|
| `enabled` | `true` | Run the periodic sampler |
| `intervalMs` | `60000` | Sampling interval (minimum 1000) |
| `historySize` | `120` | Samples kept in memory for the page |
| `heapWarnRatio` | `0.75` | Heap-used ratio that logs a warning |
| `heapCriticalRatio` | `0.9` | Heap-used ratio that logs a critical line; must be ≥ the warning ratio |
| `notify.enabled` | `false` | Send status transitions to the alert channel |
| `notify.channel` | `wecom` | `wecom` or `command` |
| `notify.chatId` | — | WeCom userid or group chat id; required for `wecom` |
| `notify.command` | — | Shell command; required for `command`, message in `DSH_ALERT_MESSAGE` |
| `notify.cooldownMs` | `1800000` | Minimum interval between repeats of the same warning level |
| `notify.timeoutMs` | `15000` | Bound for one delivery attempt |

Invalid values fail at load, and an enabled channel with no target fails loud.
Profile patches replace the whole `config` object, so list every key you want
to keep when overriding.

## Boundaries

- Sampling only observes: it never restarts the process or seals Sessions.
- Alert delivery is best-effort: a failed send is logged in the journal and
  does not retry on its own; the next transition or cooldown expiry retries.
- The sampler has no durable time-series; history is process-local and resets on
  restart. The journal records only status transitions.
- Reading `/proc` and the cgroup is Linux-specific; on other platforms those
  fields are omitted and heap/RSS still work.
- `childrenRssBytes` counts direct children only, not grandchildren (e.g. a
  Playwright Node wrapper's Chromium process).

## Files

| File | Role |
|---|---|
| `index.js` | Host half: sampling lifecycle, journal, and HTTP route |
| `sampler.js` | Pure/observable sampling helpers and the monitor controller |
| `notifier.js` | Alert text, transitions, cooldown, and WeCom/command delivery |
| `client.js` | Settings page |
| `cordis.patch.yml` | Inserts this bundle |
| `test/sampler.test.mjs`, `test/notifier.test.mjs` | Unit tests |

## License

MIT
