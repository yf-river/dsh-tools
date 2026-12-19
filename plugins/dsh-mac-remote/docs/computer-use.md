# Mac 接入服务器 DSH：一步配对清单

这份清单给 Mac 操作者。装一次 `@yf-river/dsh-mac-remote`，从服务器面板复制一段配对码，即可同时完成：Desktop 界面接服务器会话、工作区、PTC，以及让服务器会话调用 Mac 桌面（Computer Use）。

## 0. 分工

| 端 | 角色 | 插件负责什么 |
|---|---|---|
| 服务器 8080 | host | 生成配对码；LAN 监听；向 `mcpManager` 注册 `mac_cua` MCP 客户端 |
| Mac | client | 用配对码写入配置；一条 SSH 同时转发 LAN（`-L`）和 CUA 反向端口（`-R`）；托管内置网关与 `cua-mcp`，带健康检查与重连 |

网络前提：只有 Mac 能出站 SSH 到服务器；服务器只监听回环。

## 1. 服务器侧（只需做一次）

在服务器 8080 的 profile（`web`）确认已安装插件并开启 CUA，并填上 Mac 要用的 SSH 地址：

```yaml
- id: dsh-mac-remote
  config:
    enabled: true
    role: host
    lan:
      enabled: true
      bindAddress: 127.0.0.1
      port: 59290
      accessToken: <至少 16 位随机令牌>
    cua:
      enabled: true
      host:
        mcpServerName: mac_cua
        endpoint: http://127.0.0.1:18080/mcp
        sshTarget: root@9.134.129.162
        sshPort: 36000
```

说明：`sshTarget`/`sshPort` 是 Mac 用来连服务器的 SSH 地址与端口，只用于生成配对码，不会让服务器主动连 Mac。改完按既有流程重启 8080。

打开 DSH 设置 → 插件 → **DSH Mac Remote** → **一步配对 Mac** 卡片，点 **生成配对码** 并复制（也可以直接给 Mac 粘贴，或发给 Mac 执行 join）。配对码里包含访问令牌，只发给可信设备。

## 2. Mac 侧（新机器从零开始）

### 2.1 前置条件

| 项 | 要求 |
|---|---|
| DSH | 含 `@deepseek-ai/dsh-cua-mcp` 的版本（当前 0.2.3-alpha.4 已带）；`dsh` 在 PATH 中，或记下随包 CLI 绝对路径 |
| 权限 | 首次运行会准备 `DSH Computer Use.app`，需在“系统设置 → 隐私与安全性”里给“辅助功能”和“屏幕录制”授权 |
| SSH | Mac 能免密登录服务器（服务器 sshd 允许端口转发）；首次连接的主机指纹插件会自动接受并记住（`StrictHostKeyChecking=accept-new`） |

### 2.2 安装插件

```bash
dsh plugin --profile <你的 Desktop profile> add @yf-river/dsh-mac-remote
```

当前内测阶段如果还没发布到 npm，改用本地目录：

```bash
dsh plugin --profile <你的 Desktop profile> add link:/data/ida/ai/dsh-tools/plugins/dsh-mac-remote
```

### 2.3 粘贴配对码

任选一种：

1. 启动 DSH Desktop，打开 设置 → 插件 → DSH Mac Remote → **一步配对 Mac**，把配对码粘贴到“在 Mac 上”的输入框，点 **用配对码加入**，然后重启 Desktop。
2. 命令行（用 Desktop 随包 CLI 或其绝对路径）：

```bash
dsh-mac-remote join <配对码> --profile <你的 Desktop profile>
```

两者都会自动完成：

- 在 profile 的 `cordis.patch.yml` 写入 `role: client`、保存 Host（回环地址 + 令牌 + 身份指纹）；
- 开启 `cua.enabled`，写 `sshTarget`、`sshPort`、`cuaPort`，并把 LAN 端口 `forwardPort` 设为同一个 SSH 隧道里的 `-L`；
- 创建 `~/.dsh/profiles/cua-mcp/package.json`（如果不存在）；
- 自动记录本机 `dsh` 路径，默认带 `--profile cua-mcp`。

无需再手工编辑 `cordis.patch.yml`，也无需另开一个终端跑 `ssh -L`。

### 2.4 授权与重启

1. 重启 DSH Desktop。插件启动后会自动拉起内置网关与一条 SSH 隧道（同时带 `-L` 和 `-R`），在设置页 Computer Use 卡片里能看到网关、隧道和服务器注册状态。
2. 第一次打开桌面上出现的权限提示时，到“系统设置 → 隐私与安全性”给 `DSH Computer Use.app` 勾选“辅助功能”和“屏幕录制”。
3. 回到 DSH Desktop：侧栏 Remote DSH 里会出现已保存的 Host，点连接后直接进入远程模式，界面与网页端一致（自动恢复上次会话和最近工作区，不再停在选工作区的弹窗）；服务器 8080 的会话会自动拥有 `mcp__mac_cua__*` 工具。

## 3. 验收

1. 服务器设置页 **Computer Use 通道** 里，服务器侧显示 `connected` 且工具数为 3。
2. 在服务器 8080 任一会话里调用 `mcp__mac_cua__cua_get_api_reference`，应返回 CUA 说明。
3. 调用 `mcp__mac_cua__cua_run_code` 做一次只读动作（如读取当前桌面活动窗口标题），能返回结果即通过。

## 4. 排障

| 现象 | 处理 |
|---|---|
| 面板显示“等待配置 sshTarget” | 还没配对或配对失败：在 Mac 上重新粘贴配对码并重启 Desktop |
| 隧道反复退出（`tunnel exited 255`） | 检查 Mac 能否 `ssh -p <端口> user@host true`，以及服务器 sshd 是否允许端口转发 |
| 网关报 `cua-mcp exited` | 检查 `dshCommand`/PATH 里的 `dsh` 是否可执行；首次运行需等辅助程序准备完 |
| 服务器侧 `host.state` 为 `reconnecting` | Mac 侧网关或隧道还没起好，等健康检查通过后自动连接；长时间不恢复看 Mac 侧 Computer Use 卡片的最近输出 |
| 配对码失效/令牌轮换 | 服务器重新生成并发送新配对码，Mac 再 join 一次即可覆盖旧的同名入口 |
| 截图全部失败 | 确认 `DSH Computer Use.app` 已获得辅助功能和屏幕录制权限，重启 DSH Desktop |

## 5. 可选：不用插件托管时的手工命令

旧版手册里的手工步骤仍然有效（`20261217-Mac桌面接服务器DSH/README.md`），适合排查或不想让 DSH Desktop 常驻时使用。两条路径不要同时启动同一端口。

## 6. 安全边界

- 配对码包含访问令牌，等同密码，只通过可信渠道传给 Mac；不要提交进仓库或写到日志。
- 插件默认只绑回环地址，SSH 隧道只做 127.0.0.1 转发；`DSH_CUA_CONSENT=allow` 跳过逐次授权，`DSH_PERMISSION_MODE=danger-full-access` 让 Mac 侧 CUA 程序拥有完全访问权限（可读写工作区之外的路径），只连可信服务器。可在 `cua.client.gatewayEnv` 中覆盖为 `workspace-write` 收紧权限。
- 停用：把 profile 里的 `cua.enabled` 设为 `false`，或在插件设置里关闭该插件；隧道和网关会随插件停止一起退出。
