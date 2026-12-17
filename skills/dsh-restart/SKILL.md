---
name: dsh-restart
description: 重启 DSH Host（生产 8080）的唯一方式。用于任何需要让代码/配置生效、或主动重启 DSH 的场景：Agent 自己调用 dsh_restart 工具，人工绕过 UI 时调用 `/usr/local/bin/dsh-restart` 或 POST `/plugin/restart/request`。禁止使用 systemctl restart、systemd-run 定时器、kill 或其它自建脚本重启。
---

# 重启 DSH（统一入口）

**只有一条重启路径**：`restart-button` 插件暴露的统一入口。
它在退出前同步写快照（续跑会话 + 未读提醒），通过启动器的 `appExit` 正常退出，由 systemd 拉起；重启后自动恢复。

## 三种调用方式（等价，都走同一个 `restartControl.requestRestart`）

1. **Agent 自己**：调用 `dsh_restart` 工具。
   - 默认 `delayMs: 3000`，让本轮回复先写完再退出。
   - 参数：`reason`（写入 journal）、`delayMs`（0–15000）。
   - 返回 `{ ok, scheduled, delayMs, supervisor }`；没有 supervisor 时返回 `ok: false`。
2. **人工/脚本**：`/usr/local/bin/dsh-restart [delayMs] [reason]`。
   - 用本机启动 token（`/tmp/dsh-launch-token.txt`）向 `http://127.0.0.1:8080/plugin/restart/request?delayMs=...` 发 POST。
   - 不依赖 cookie，适合从 shell/定时任务里调用。
3. **页面**：设置页或插件详情页的 Restart 按钮（POST `/plugin/restart/request`）。

## 禁止

- `systemctl restart dsh-web` / `systemctl stop dsh-web`（绕过统一入口，虽然 SIGTERM 也能写快照，但不会经过统一校验与 journal 记录；且 `ptc-switch-remaining.sh` 这类 stop→改配置→start 的脚本会让正在跑的会话在无快照的空档被丢）。
- `systemd-run --on-active=3s ... systemctl restart dsh-web` 之类的临时定时器。
- 任何插件自己调 `process.exit` / `appExit`：除 `restart-button` 外不应再有退出实现（`session-seal` 已改为调用 `restartControl`）。

## 重启前/后会发生什么

- 退出前（在真正 `exit` 的定时回调里）写 `$DSH_HOME/storages/restart-resume/state.json`：
  `sessions`（运行中 Turn / active goal / 排队输入）与 `reading`（未读完成提醒）。
- 重启后 `startDelayMs` 后恢复：续跑会话、回填排队输入、重新 arm 目标、还原未读提醒。
- 被中断的 Turn 会以 interrupted 关闭，插件发一条续跑通知开启**新的一轮**，不会接着跑原 Turn。

## 何时用哪种 delay

- Agent 在回复里要求重启：用 `dsh_restart`（默认 3 秒），回复先写完。
- 人工立即重启：页面按钮或 `dsh-restart 0 reason`（150ms 后退出）。
- 不要在回复里说「请手动 systemctl restart」——直接调用统一入口。

## 验证

```bash
curl -s http://127.0.0.1:8080/plugin/restart/request/status   # supervisor / pid / resume
tail -30 /root/.dsh/storages/restart-resume/journal.log        # restart requested / restarting / restored
```
