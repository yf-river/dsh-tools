# 8080 Web 的最小 CUA 方案（不用 Remote DSH）

目标：服务器 8080 的 Web 会话能操作 Mac 桌面，但不用 Remote DSH、不需要 Mac DSH Desktop 常驻，也不依赖 DSH Desktop 应用本身。实际执行鼠标键盘的仍是 `cua-mcp` 和 `DSH Computer Use.app`，两者改为来自 npm 安装的 `@deepseek-ai/dsh` 包，由普通 Node.js 运行；本插件在这里只提供网关代码副本和排查参考。

## 组成

| 端 | 组件 | 作用 |
|---|---|---|
| Mac | `/Users/huyunfei/.local/libexec/dsh-cua/gateway-bin.js` | 从本插件 `packages/plugin/dist/gateway-bin.js` 复制的单文件 stdio→HTTP MCP 网关，约 8 KB，只依赖 Node 内置模块 |
| Mac | `/Users/huyunfei/.local/bin/dsh-cua-gateway` | 启动脚本；设置 `DSH_HOME`、`DSH_CUA_CONSENT=allow`、`DSH_CUA_WORKSPACE=/Users/huyunfei/dsh-cua-workspace`、`DSH_PERMISSION_MODE=danger-full-access`，用普通 Node 执行网关，子命令为 `/Users/huyunfei/.local/bin/dsh-cua-mcp`（`--profile cua-mcp`） |
| Mac | `/Users/huyunfei/.local/libexec/dsh-cua-node/node_modules/@deepseek-ai/dsh` | npm 安装的 DSH 0.3.0-rc.4，提供 `cua-mcp` profile 与 `DSH Computer Use.app`（在 `dsh-cua-macos` 包内，arm64 与 x64 各有签名好的应用） |
| Mac | `~/Library/LaunchAgents/com.hyf.dsh-cua-gateway.plist` | 常驻启动网关，监听 `127.0.0.1:18080`，`RunAtLoad` + `KeepAlive`，日志 `~/Library/Logs/dsh-cua-gateway.log` |
| Mac | `~/Library/LaunchAgents/com.hyf.dsh-cua-tunnel.plist` | 常驻 `ssh -N -T -o ExitOnForwardFailure=yes -o ServerAliveInterval=15 -o ServerAliveCountMax=3 -o StrictHostKeyChecking=accept-new -o BatchMode=yes -p 36000 -R 127.0.0.1:18080:127.0.0.1:18080 root@9.134.129.162`，日志 `~/Library/Logs/dsh-cua-tunnel.log` |
| 服务器 8080 | `web` profile 的 `cordis.patch.yml` 中 `mcp-mac-cua` 行 | DSH 自带 MCP 管理器直接连接 `http://127.0.0.1:18080/mcp`，注册工具前缀 `mcp__mac_cua__*` |
| Mac | `~/Library/LaunchAgents/com.hyf.dsh-cua-awake.plist` | 常驻 `caffeinate -d -i -m -s -u`，阻止息屏、空闲睡眠和系统睡眠，离开电脑后仍保持 CUA 可连接；`KeepAlive`，日志 `~/Library/Logs/dsh-cua-awake.log` |

Mac 不需要运行 DSH Desktop 的 Remote 功能，不需要 Desktop 本地 Host 常驻，也不需要安装 DSH Desktop 应用；只需要 Node.js 与 npm 安装的 `@deepseek-ai/dsh` 包。LaunchAgent 管理的网关和隧道独立运行；`cua-mcp` 由网关按需启动，是网关的子进程。

> 2026-12-23 起改为本方式：此前网关和 `cua-mcp` 都借道 `/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness`（`ELECTRON_RUN_AS_NODE=1`）运行；卸载 Desktop 应用后，`cua_run_code` 启动 Node worker 时因该二进制不存在报 `subprocess-local: command ... is not an executable file`，而网关、隧道和 `tools/list` 仍正常。改用 Node 后问题消失，无需重新给 `DSH Computer Use.app` 授权。

## 服务器配置

在 `/root/.dsh/profiles/web/cordis.patch.yml` 中（替换原来的 `dsh-mac-remote` 段）：

```yaml
- insert:
    - id: mcp-mac-cua
      name: '@deepseek-ai/dsh-mcp-manager/server'
      config:
        serverName: mac_cua
        transport: streamable-http
        url: http://127.0.0.1:18080/mcp
        toolCallTimeoutMs: 600000
        startupTimeoutMs: 30000
        toolLoading: eager
        reconnect:
          enabled: true
          maxDelayMs: 30000
```

并从 `/root/.dsh/profiles/web/package.json` 的 `dsh.profile.bundles` 和 `dependencies` 中移除 `@yf-river/dsh-mac-remote`。改完用 `/usr/local/bin/dsh-restart` 重启 8080，启动日志确认没有 `mcp-mac-cua` 连接错误。

## Mac 安装步骤

1. 安装 Node.js（要求 `^24.22.3 || >=26.13.1`，本次为 Node v24.22.3），用 npm 安装 DSH 到 `/Users/huyunfei/.local/libexec/dsh-cua-node`：

```sh
mkdir -p ~/.local/libexec/dsh-cua-node && cd ~/.local/libexec/dsh-cua-node
npm init -y
npm install @deepseek-ai/dsh@0.3.0-rc.4
# 确认 helper 应用到位（Intel 机器把 darwin-arm64 换成 darwin-x64）
ls node_modules/@deepseek-ai/dsh-cua-macos/native/bin/darwin-arm64/*/DSH\ Computer\ Use.app
```

2. 创建 `/Users/huyunfei/.local/bin/dsh-cua-mcp`（网关的子命令），路径写 `which node` 的实际输出，避免依赖终端 PATH：

```sh
#!/bin/sh
exec /usr/local/bin/node /Users/huyunfei/.local/libexec/dsh-cua-node/node_modules/@deepseek-ai/dsh/lib/bin.js --profile cua-mcp "$@"
```

3. 把 `packages/plugin/dist/gateway-bin.js` 复制到 `/Users/huyunfei/.local/libexec/dsh-cua/gateway-bin.js`。
4. 创建 `/Users/huyunfei/.local/bin/dsh-cua-gateway` 并执行 `chmod +x`（不需要 `ELECTRON_RUN_AS_NODE`）：

```sh
#!/bin/sh
export DSH_HOME="/Users/huyunfei/.dsh"
export DSH_CUA_CONSENT="allow"
export DSH_CUA_WORKSPACE="/Users/huyunfei/dsh-cua-workspace"
export DSH_PERMISSION_MODE="danger-full-access"
PORT="${1:-18080}"
exec /usr/local/bin/node "/Users/huyunfei/.local/libexec/dsh-cua/gateway-bin.js" --port "$PORT" -- /Users/huyunfei/.local/bin/dsh-cua-mcp
```

5. 在 `~/Library/LaunchAgents/` 创建两个 plist（`com.hyf.dsh-cua-gateway.plist` 和 `com.hyf.dsh-cua-tunnel.plist`），示例见本仓库 `docs/minimal-cua-setup.example/`。用 `plutil -lint` 检查后执行 `launchctl bootstrap gui/$(id -u) <plist>`。
6. 需要提前验证时，用 `dsh-cua-gateway 18081` 和隧道 `-R 127.0.0.1:18082:127.0.0.1:18081` 做临时 LaunchAgent，验证完后 `launchctl bootout gui/$(id -u) <label>` 并删除临时 plist。

## 验证

- Mac 本机 `curl -s http://127.0.0.1:18080/health` 返回 `{"ok":true,"pid":...}`。
- 服务器 `curl -s http://127.0.0.1:18080/health` 通过 SSH 反向隧道返回同样结果。
- 服务器向 `http://127.0.0.1:18080/mcp` 发送 MCP `initialize`、`tools/list` 应返回 `cua_get_api_reference`、`cua_run_code`、`cua_reset`；`tools/call cua_run_code` 可执行一个读写 `~/dsh-cua-workspace` 内外的文件并删除的测试程序。
- 8080 新会话里工具列表出现 `mcp__mac_cua__*`，让会话用 `mac_cua` 读取一张 Mac 截图或读窗口标题，返回真实 Mac 桌面结果。
- 最小验收：`cua_run_code` 执行 `await cua.getCapabilities()` 应返回 `platform: 'macos'`、`permissions.accessibility: true`、`permissions.screenRecording: true`、`sessionLocked: false`；再执行 `await cua.listApps()` 应列出 Mac 上正在运行的应用。

## 边界与排障

- 网关和隧道只绑定 `127.0.0.1`，不暴露公网。
- Mac 睡眠、关机或未登录图形桌面时不可用；重新登录后 LaunchAgents 自动启动。
- 排障提示：若网关 `/health`、`tools/list`、`cua_reset` 都正常，只有 `cua_run_code` 报 `worker-exit: subprocess-local: command ... is not an executable file`，说明 `cua-mcp` 为 `cua_run_code` 启动 Node worker 时使用的可执行文件不存在（常见于借道的桌面应用被卸载或升级）。检查 `/Users/huyunfei/.local/bin/dsh-cua-mcp` 与 `dsh-cua-gateway` 是否都指向仍存在的 Node 可执行文件；改完用 `launchctl kickstart -k gui/$(id -u)/com.hyf.dsh-cua-gateway` 重启网关。
- `DSH_PERMISSION_MODE=danger-full-access` 表示调用方可完全访问 Mac 文件与命令；要收紧时把 gateway plist 里的值改为 `workspace-write`，`DSH_CUA_CONSENT` 改为 `elicit`。
- 回滚：卸载两个 LaunchAgent；在服务器 `web` profile 的 `cordis.patch.yml` 删掉 `mcp-mac-cua` 插入块，重新安装 `@yf-river/dsh-mac-remote` 并恢复其 `dsh-mac-remote` 配置，然后重启 8080；Mac 上重新启用旧插件的网关和隧道（或手动启动）即可。旧插件源码和接线说明仍在仓库 `plugins/dsh-mac-remote/` 和 `docs/computer-use.md`。

## 日常维护

这套最小方案没有需要持续改代码的部分，日常只需要知道下面几件事。

### 各组件职责和更新方式

- 用户级技能 `/root/.dsh/skills/computer-use/SKILL.md`（技能名 `computer-use`）是入口：开头的「常见任务用哪个工具」判断表列出代码/服务器操作、网页搜索、Mac 屏幕观察、Mac 应用操作、Edge 自动化等场景分别该用本机工具还是 `mcp__mac_cua__*`；后面说明怎么调 `cua_run_code`、先观察再操作、截图用 `inspect(shot)`、默认后台不动指针。技能由 DSH 自动发现并热更新，新会话目录里直接可见，也可让用户手动点名加载。
- 路由规则写在服务器用户级指令 `/root/.dsh/AGENTS.md`：本机任务走服务器 Host；只有明确涉及 Mac 桌面、Mac 应用/窗口/网页、Mac 文件时才用 `mcp__mac_cua__*`。它随每个新会话第一次请求自动加载，改完后新会话生效（已有会话需新建或重新载入）。

- Mac 网关脚本（`gateway-bin.js`）是从旧插件复制出来的固定约 8 KB 文件，不随仓库更新。只有需要修改网关行为（端口、MCP 路由、健康检查）时才替换这个文件。
- 启动脚本 `~/.local/bin/dsh-cua-gateway` 和两个 LaunchAgent 默认一直运行，机器重启或用户重新登录后自动拉起。只有在改默认端口、SSH 目标地址/端口、日志路径或权限模式时才需要编辑 plist。
- 服务器 `mcp-mac-cua` 行是标准的 DSH MCP 客户端配置，正常情况下不需要改动。DSH 升级、重启后 MCP 管理器会自动重连；如果 Mac 侧长时间离线，重启 8080 或等 Mac 网关恢复后自动重连即可。
- 运行时只依赖 npm 安装的 `@deepseek-ai/dsh`（`~/.local/libexec/dsh-cua-node`）和系统 Node.js，不再依赖 DSH Desktop 应用；卸载 Desktop 不影响 CUA。升级 DSH 版本时在 `dsh-cua-node` 目录执行 `npm install @deepseek-ai/dsh@<版本>`，再 `launchctl kickstart -k gui/$(id -u)/com.hyf.dsh-cua-gateway` 重启网关。升级后若 `dsh-cua-macos` 自带的 `DSH Computer Use.app` 路径变化，到「系统设置 → 隐私与安全性」给新的应用重新勾选辅助功能与屏幕录制。
- `/Users/huyunfei/.local/bin/dsh-cua-gateway.bak-desktop` 是切到 Node 之前的旧启动脚本备份（借道 Electron 可执行文件）；保留它没有作用，确认新方式稳定后可删除。

### 定期检查和排查

- 查看 Mac 侧状态：`launchctl print gui/$(id -u)/com.hyf.dsh-cua-gateway`、`launchctl print gui/$(id -u)/com.hyf.dsh-cua-tunnel`。
- 查看日志：`~/Library/Logs/dsh-cua-gateway.log`、`~/Library/Logs/dsh-cua-tunnel.log`。
- 在服务器检查：`curl -s http://127.0.0.1:18080/health` 应返回 `{"ok":true,...}`；8080 启动日志没有 `mcp-mac-cua` 报错。
- 截图直接以图片内容返回给会话（在 `cua_run_code` 里对截图对象调用 `inspect(shot)`），不需要上传服务或临时端口。
- 默认的界面操作走后台窗口路由，不移动宿主鼠标指针、不抢焦点；只有显式 `mouseMove`、`hover` 的系统指针回退，或传入 `useSystemInput: true` 时才走系统鼠标/键盘。
- 手动重启单个 LaunchAgent：`launchctl kickstart -k gui/$(id -u)/com.hyf.dsh-cua-gateway`（隧道同理）。
- 防休眠状态：`pmset -g assertions` 中应看到 `com.hyf.dsh-cua-awake` 启动的 `caffeinate` 持有 `PreventUserIdleSystemSleep`、`PreventUserIdleDisplaySleep`、`PreventSystemSleep` 断言。

### 重启电脑后的行为

- 三个 LaunchAgent（gateway、tunnel、awake）都在当前用户登录图形桌面后才启动。重启后会停在登录界面，需要输入密码登录；没有配置自动登录时，登录前 CUA 不可用。
- 登录后 LaunchAgent 会自动拉起网关、隧道和 `caffeinate`，8080 的 MCP 客户端会自动重连，通常不需要手动操作。
- 如果希望重启后完全无人值守，需要在「系统设置 → 用户与群组 → 自动登录」开启自动登录；这需要 Mac 登录密码，助手没有也不应获取。
- 合盖会强制睡眠（除非接外接显示器且使用电源）；长时间离开时保持开盖并接通电源。

### 需要留意的单一故障点

- Mac 睡眠、休眠、关机或未登录桌面时 CUA 不可用，这是系统限制。需要长时间远程使用 Mac 时确保 Mac 不休眠、屏幕锁定但用户已登录。
- Mac 上如果修改密码、重装系统或更换 SSH 密钥，SSH 隧道会连不上服务器；此时需要重新建立免密登录并 `launchctl kickstart` 隧道。
- 服务器 web profile 的 `mcp-mac-cua` 不能和另一个同名的 MCP 注册冲突；如果重复添加同名服务器行，启动会报错，删除多余的一行即可。

### 卸载

- Mac：`launchctl bootout gui/$(id -u)/com.hyf.dsh-cua-gateway` 和 `launchctl bootout gui/$(id -u)/com.hyf.dsh-cua-tunnel`，然后删除 `~/Library/LaunchAgents/com.hyf.dsh-cua-*.plist`、`~/.local/libexec/dsh-cua`、`~/.local/bin/dsh-cua-gateway` 和日志。
- 服务器：从 `/root/.dsh/profiles/web/cordis.patch.yml` 删除 `mcp-mac-cua` 插入块，重启 8080。
