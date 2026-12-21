# Restart button

Adds a **Restart** page under Settings and on this plugin's detail page in
Plugins. One button asks the Host to exit; the supervisor relaunches the
process; the page waits for the origin to answer and then reloads itself.

## Install

```bash
dsh plugin --profile web add @yf-river/dsh-restart-button
```

Or from this repository directly:

```bash
dsh plugin --profile web add github:yf-river/dsh-tools#plugins/dsh-restart-button
```

## Why a supervisor is required

A process cannot restart itself. It can only exit, and whether anything comes
back is decided entirely by whoever started it. So the button is only safe when
a supervisor with `Restart=always` owns the process — otherwise it is a stop
button wearing a restart label.

The Host checks this before accepting a request:

| Detected | Signal used | Result |
|---|---|---|
| systemd | `INVOCATION_ID` is set | Restart accepted |
| pm2 | `PM2_HOME` is set | Restart accepted |
| none | neither | **409, refused** |

The page also probes `/plugin/restart/request/status` on mount and disables the
button with an explanation when no supervisor is present.

## Routes

| Method | Path | Purpose |
|---|---|---|
| GET | `/plugin/restart/request/ping` | Liveness probe while the page waits |
| GET | `/plugin/restart/request/status` | `{ supervisor, pid }` for the enabled state |
| POST | `/plugin/restart/request` | Reply 202, then exit for the supervisor |

The 202 is written before the exit and flushed deliberately: if the socket dies
first the browser reports a network error, and the page would never reach its
"restarting" state.

`POST /plugin/restart/request` uses WebServer's `auth: 'required'` route policy:
the Host verifies the browser credential and passes the admitted Peer before the
handler runs, and the handler accepts only the owner principal. Older hosts that
do not support route authentication fall back to the direct
`connection.admit({ headers })` check. The `/ping` probe is `auth: 'anonymous'`
so the page can detect the server coming back before authentication is involved.

## The page

1. Click **Restart now** → confirmation dialog (mentions sessions disconnect but
   no data is lost).
2. Confirm → POST; the connection usually drops mid-request, which is expected
   and treated as success rather than as a failure.
3. The page polls `/ping` every 800 ms for up to 30 s, then reloads.
4. If the origin never returns, it shows the failure instead of hanging.

## What does *not* need this

Most plugin work does not:

- Editing `client.js` — `client-hmr` polls the bundle and the browser reloads it.
- Installing, removing, enabling, or disabling a bundle — `plugin_manager` calls
  the HMR profile reconcile, so the change applies in place.

Reach for this button when `plugin_manager` reports `restart-required`, or when
a change touches the process itself (port, host bind, composition that HMR
cannot recompose).

## Resuming work across the restart

A restart closes any running Turn as `interrupted`, and that Turn cannot be
replayed. The goal, however, survives — but a resumed Session always starts
`disarmed`, so the round driver will not continue on its own.

This half closes that gap. Two moments matter:

| Moment | Action |
|---|---|
| Before exiting (and on `SIGTERM`) | Snapshot every Session that is running a Turn, holds an `active` goal, or has input queued behind a Turn; also snapshot the Host's Session reading records |
| After `appReady`, delayed | For whitelisted Sessions: reopen, re-arm the goal, queue one notice when a Turn was cut, and put queued input back in order; restore the reading reminders |

Queued input needs this because disposal clears the inbox with a `canceled`
splice: without the snapshot a prompt the user queued behind a running Turn is
durably dropped by the restart itself. Restored messages keep their original
order and identity; the first one re-enters through `followup` because an
inbox append alone never wakes an idle Agent.

Reading reminders need this because `@deepseek-ai/dsh-client-ui-session-status`
keeps `completedTurn`, `readTurn`, `manualUnread` and `failed` only in process
memory. A Session that finished while the user was looking elsewhere shows a
green "completed, unread" row from `completedTurn > readTurn`; a restart clears
that record, so the reminder silently disappears before anyone opened it. The
snapshot copies those records and writes them back through the service's own
record map and `publish`, so the green row survives the restart.

`config.sessions` decides which of the snapshotted Sessions reopen. `*` matches
every Session; exact ids and `prefix*` patterns narrow it when a deployment wants
only some to resume; an empty list records the snapshot and resumes nothing.
Only Sessions that were running a Turn, holding an `active` goal, or holding
queued input at exit are in the snapshot, so an idle Session is never woken.

```yaml
- id: restart-button
  name: '@yf-river/dsh-restart-button'
  config:
    sessions:
      - '*'
    startDelayMs: 15000
```

| Field | Default | Meaning |
|---|---|---|
| `sessions` | `[]` | Which snapshotted Sessions resume: `*`, exact ids, or `prefix*` |
| `dir` | `$DSH_HOME/storages/restart-resume` | Snapshot, archives, and journal |
| `startDelayMs` | `4000` | Delay after readiness before reopening Sessions |
| `maxAgeMs` | `1800000` | A snapshot older than this is archived without resuming |
| `keepArchives` | `20` | Processed snapshots retained |

The snapshot is claimed by renaming it to `processed-<time>.json` before any
Session is touched, so consecutive restarts never resume twice. Every Session
is isolated: a missing Session, a held writer, or an exhausted goal round cap
is journaled and skipped, and nothing here can keep the application from
starting.

Only `active` goals are touched — `paused`, `blocked`, and `complete` stay as
they are. `GET /plugin/restart/request/status` reports `resume.sessions` (how
many whitelist entries) and `resume.pending` (whether a snapshot is waiting).

Observability does not depend on the logging exporter: read
`$DSH_HOME/storages/restart-resume/journal.log`.

## Files

| File | Role |
|---|---|
| `index.js` | Host half: supervisor detection, three routes, restart snapshot and resume pass. |
| `client.js` | Browser half: the settings page and its state machine. |
| `cordis.patch.yml` | Inserts this bundle; disables nothing. |

## License

MIT. See [LICENSE](../../LICENSE) at the repository root.

---

在「设置」里和本插件在「插件」页的详情页里各有一个重启页面：请求 Host 退出，由守护进程重新拉起，页面在服务恢复后自动刷新。

---

## 重启后连「完成未读」的绿色提醒一起保留（2026-12-17）

会话跑完但人还没点开时，置顶看板那一行会带绿色背景（`psb-row-done`）。它来自 Host 的 `sessionStatus` 服务：`completedTurn > readTurn`（或手动标了未读）。这份阅读记录只存在进程内存里。

### 行为

- 退出前：除了会话快照，还把 `sessionStatus.records` 里**非空**的阅读记录一并写进 `state.json` 的 `reading` 字段（`completedTurn`、`readTurn`、`manualUnread`、`failed`）。
- 启动后：在恢复会话之后，把这些记录写回 `sessionStatus.records` 并调用 `publish`，已读/未读状态原样恢复。已读的（`readTurn === completedTurn`、`manualUnread === false`）写回后不会变绿。
- 只有 reading 记录、没有会话需要续跑时也会处理：`claimAndRestore` 不会因为 `sessions` 为空就跳过。
- 幂等且不覆盖新状态：`state.json` 处理前已 rename 归档；恢复时如果本进程已经有该会话的记录（说明重启后用户点开过、或又完成了一轮），保留新记录、不用旧快照覆盖。
- 这个 Host 没有 `sessionStatus` 服务、或它的记录不是 `Map` 时，只在 journal 记一条 warn 跳过，不影响会话续跑。

### 验证（隔离实例 `DSH_HOME=/root/.dsh-restart-reading-test`，端口 18124，生产未重启）

1. 跑完一轮 → `sessionStatus/mark` 标未读 → 重启 → 置顶看板行 `class="psb-row psb-row-done"`，背景 `color(srgb 0.133 0.773 0.369 / 0.08)`（绿色回来了）。
2. 再标已读 → 重启 → 快照 `readTurn:1, manualUnread:false` → 行变成 `psb-row`（不再绿），没有误还原。
3. journal：`recorded sessions 0 session(s) | reading 1`、`restored reading reminders 1 session(s)`。
4. 单元测试 `node --test test/reading.test.mjs` 9/9 通过。

### 范围

只保留 `sessionStatus` 这类「完成未读」提醒。`pendingInteraction`（等待审批/回答）由正在运行的 Turn 派生，重启后 Turn 已按 interrupted 关闭，本来就没有待回答项可留。附件仍不在覆盖范围内。


## 统一重启入口（2026-12-17）

所有重启都收束到这一个插件的主机端 `restartControl`，不再各走各的退出：

- `POST /plugin/restart/request`（设置页/插件详情页的 Restart 按钮）——可带 `?delayMs=` 和 `{"reason"}`。
- `dsh_restart` Agent 工具——默认 `delayMs: 3000`，让本轮回复先写完；参数 `reason`、`delayMs`（0–15000）。
- `/usr/local/bin/dsh-restart [delayMs] [reason]`——本机 shell 用启动 token 换 cookie 后调同一路由。
- `session-seal` 的自动重启改为调用 `restartControl.requestRestart('session-seal')`，不再直接拿 `appExit`。

统一行为：快照在真正的退出定时回调里写（不是接受请求时），所以延迟重启拍到的是退出那一刻的会话状态；退出走启动器 `appExit`，没有 supervisor 时拒绝。

禁止：`systemctl restart dsh-web`、`systemd-run --on-active=...` 定时器、`kill`、以及任何插件自己退出。skill：`/root/.dsh/skills/dsh-restart/SKILL.md`（仓库内 `skills/dsh-restart/SKILL.md`）。
