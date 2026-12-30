---
name: dsh-restart
description: 重启 DSH Host（生产 8080）的统一方式。用于任何需要让代码/配置生效、或主动重启 DSH 的场景：优先调用 `/usr/local/bin/dsh-restart`（自动选择可用入口）；启用了 restart-button 时 Agent 也可直接调用 dsh_restart 工具。禁止直接 systemctl restart/stop、kill 或自建脚本重启。
---

# 重启 DSH（统一入口）

生产 8080 由 systemd 的 `dsh-web.service`（`Restart=always`）守护。统一入口是 `/usr/local/bin/dsh-restart`，它按当前启用的续跑插件自动选择路径：

1. **restart-button 插件已启用**（旧路径）：`dsh-restart` 用 `/tmp/dsh-launch-token.txt` 向 `POST /plugin/restart/request` 发请求；插件退出前同步写快照（续跑会话、排队输入、active goal、未读提醒），经 `appExit` 正常退出，由 systemd 拉起。Agent 也可以直接调用 `dsh_restart` 工具（默认 `delayMs: 3000`，参数 `reason`、`delayMs`）。页面设置页的 Restart 按钮走同一路由。
2. **只启用了官方会话续跑**（当前状态，restart-button 已禁用）：`/plugin/restart/request` 返回 404，`dsh_restart` 工具不存在；`dsh-restart` 自动回退为 `systemd-run` 临时定时器（在 Host cgroup 之外）延迟执行 `/bin/systemctl restart dsh-web`，不会随调用者被杀。官方续跑插件靠持续打标记恢复被中断的会话。

## 先判断要不要重启

动手前按这张清单定性，定性完就照做，不用逐项手查端口、单元；只在确认目标实例和续跑模式时各查一次。

- **不用重启**：改的是纯静态文件（文档、HTML、md、只属于前端且会被浏览器直接读取的资源），刷新或重新打开页面即可。
- **需要加载才生效**：改的是运行期代码或配置，按本 skill 走重启或对应重载；能热加载的先热加载（插件管理器启用/重载、link 插件热重载）。
- **不用重启**：依赖或 bundle 变更走插件热应用，由插件管理器应用即可。
- **目标实例**：默认先在 8081 测试实例验证，通过后再同步到 8080 生产；8082/8090 不在常规范围。动手前先查一次哪个端口是生产、哪个是测试，不要凭记忆猜。当前核对结果：8080 是 `dsh-web.service`（生产），8081 是 `dsh-superagent-test.service`（测试）。
- **需要重启时**：先按下面「重启前/后会发生什么」说明对在跑会话的影响，再走统一入口 `/usr/local/bin/dsh-restart`。

## 怎么调用

```bash
/usr/local/bin/dsh-restart 0 reason          # 立即重启（毫秒延迟，第二个参数写日志原因）
/usr/local/bin/dsh-restart 3000 reason      # 3 秒后重启，适合 Agent 让本轮回复先写完
/usr/local/bin/dsh-restart 0                 # 仅延迟，原因默认 cli
```

需要从其他进程探测/触发时，先确认当前模式：

```bash
grep -n 'session-auto-resume\|restart-button' /root/.dsh/profiles/web/package.json   # 看 bundles 里启用了哪个
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8080/plugin/restart/request/status   # 404=restart-button 未启用
```

## 重启前/后会发生什么

- **restart-button 模式**：退出前写 `$DSH_HOME/storages/restart-resume/state.json`，重启后延迟 `startDelayMs`（当前 15 秒）恢复：续跑会话、回填排队输入、重新 arm goal、还原未读提醒。
- **官方会话续跑模式**：不写快照，靠 `session_auto_resume` 存储域里的会话标记恢复；默认 `policy: resume` 自动续跑被中断的回合（不重新激活 goal，不恢复排队输入和未读提醒）；上次进程运行不足 60 秒（崩溃循环）时默认转 `ask`，在页面右上角恢复卡片里等人确认。
- 被中断的 Turn 会以 interrupted 关闭，续跑是开启**新的一轮**，不会接着跑原 Turn。

## 禁止

- 不要在回复里让用户手动执行 `systemctl restart dsh-web` / `systemctl stop dsh-web` / `kill`：统一走 `/usr/local/bin/dsh-restart`。
- 不要用 `systemd-run --on-active=3s ... systemctl restart` 自己拼定时器；入口脚本已经处理了 cgroup 外调度。
- 不要直接改 profile 配置文件后不发信号：改完 `package.json` bundles 或 `cordis.patch.yml` 需要重载/重启才生效（bundle 开关由插件管理器热应用，无需重启）。

## 相关插件与降级

- 会话封卷插件 `session-seal` 在自动封卷后需要重启时：若 restart-button 已挂载走 `restartControl`；否则先看是否有 `appExit`，都没有时（当前 web profile）通过 `systemd-run` 延迟 `systemctl restart dsh-web`，不依赖 Agent 工具。
- 记忆监控 `memory-monitor`、个人助理等插件不主动重启 Host。

## 验证（固定收尾清单）

一次按顺序跑完，跑通即收尾；只有出现异常才展开细查（journal、日志、会话状态），不要拆成多轮零散确认。

1. **改动文件**：JS 先 `node --check <改动文件>`；再检查行尾与括号一致性（LF/CRLF 统一、括号配对）；有对应单测就跑相关单测。
2. **单次重启 8081（需重启时）**：只走统一入口。入口默认指向 8080；重启 8081 时用环境变量指向测试实例（先按上一节确认端口归属）：

   ```bash
   DSH_WEB_URL=http://127.0.0.1:8081 DSH_WEB_UNIT=dsh-superagent-test.service /usr/local/bin/dsh-restart 0 reason
   ```

   8081 验证通过后再同步 8080 生产，8080 同样只重启一次、只冒烟一次。
3. **冒烟一次**：接口或页面二选一跑一次。接口返回 200/401 都正常（401 是未带登录态）；页面打开后无 console 报错。例如 `curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8081/`。
4. **看状态**（保留原有的续跑与进程检查）：

```bash
systemctl status dsh-web --no-pager | head -5       # MainPID、启动时间
tail -30 /root/.dsh/storages/restart-resume/journal.log   # 仅 restart-button 模式有记录
cat /root/.dsh/storages/session_auto_resume.json    # 官方续跑：settled 标志、running 标记、runs 报告
```

重启后检查 8080 能访问（返回 401 是未带登录态的正常结果），再继续操作。
