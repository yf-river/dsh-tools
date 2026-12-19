# dsh-mac-remote

用原生 DSH Desktop 做界面，让会话、侧边栏、工作区和 PTC 落在服务器 Host，并由服务器会话调用 Mac 的 Computer Use。

本包 fork 自 [cjb1234567/dsh-desktop-remote](https://github.com/cjb1234567/dsh-desktop-remote)（MIT），包名改为 `@yf-river/dsh-mac-remote`，用于自有 DSH 插件集合。

## 组成

- **远端 Host 模式**：服务器（role: host）开启 LAN 监听，Mac（role: client）把本地 Host 的 RPC 网关切到服务器。
  - 监听默认关闭；只绑回环，由 Mac 主动 `ssh -L` 本地转发，不暴露公网。
  - 首连用共享 token 做 Noise IK 握手，之后业务走加密通道。
- **一步配对**：服务器面板生成配对码，Mac 粘贴一次（或执行 `dsh-mac-remote join <配对码>`），插件自动写入 client 配置、保存 Host 令牌与指纹、创建 `cua-mcp` profile、找到本机 `dsh` 路径。
- **远端插件界面**：连接后默认加载服务器 Host 的客户端插件（置顶会话、会话密封、重启按钮等），并把这些插件的 `/api/*`、`/plugin/*` 请求与插件包转发到服务器；断开或切回本地时恢复 Mac 本地插件图。配置项 `remotePlugins: false` 可关闭，只保留本机插件。两端 DSH 版本不一致时会跳过远端插件并保留本地界面。
- **保持清醒**：Mac 侧（role: client）默认用 `caffeinate -i -s` 阻止空闲休眠；配置项 `keepAwake: false` 可关闭，插件设置页可即时切换。
- **Computer Use 通道**：Mac 侧（role: client）自动托管内置 stdio→HTTP 网关和一条同时带 `-L`（LAN）与 `-R`（CUA）的 SSH 隧道，做健康检查和重连；服务器侧（role: host）自动向 `mcpManager` 注册 `mac_cua` 这个 streamable-http MCP 客户端，会话获得 `mcp__mac_cua__*` 工具。
最简操作见 [docs/computer-use.md](docs/computer-use.md)（Mac 侧清单）。如果只需要 8080 Web 操作 Mac、不需要 Remote DSH，见 [docs/minimal-cua-setup.md](docs/minimal-cua-setup.md)。

## 与上游的主要差异

- 修复 DSH 0.2.3-alpha.4 下启动失败：给插件 `ctx.inject` 补 `webServer` 注入（控制路由注册需要它）。
- 名称、控制路由前缀、设置命名空间改为 `dsh-mac-remote`。
- 新增一步配对（`pairing.code` / `pairing.join` 控制接口与 `dsh-mac-remote join` CLI）、内置 stdio→HTTP MCP 网关（`dist/gateway-bin.js`，不再依赖 supergateway/npx）、单一 SSH 隧道复用 LAN 与 CUA 转发、`cua-mcp` profile 自动创建。client 角色默认开启 CUA。

## 目录

- `packages/plugin/`：插件源码与构建产物（`dist/index.js`、`dist/client.js`、`dist/gateway-bin.js`），`src/cua/` 为 Computer Use 托管实现。
- `cordis.patch.yml`：bundle 入口，默认 `role: host`、LAN 关闭。

## 安装（测试 profile 示例）

```bash
dsh plugin --profile <profile> add link:/data/ida/ai/dsh-tools/plugins/dsh-mac-remote
```

然后在 profile 的 `cordis.patch.yml` 配 host/client 与 LAN 参数（见 `cordis.patch.yml` 示例）。

## 许可

MIT，保留上游 LICENSE 与作者署名。
