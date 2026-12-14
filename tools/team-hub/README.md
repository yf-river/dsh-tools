# Team Hub：一个下拉框切换多个 DSH 团队

在一个页面上下拉选择「团队 A / 团队 B / 团队 C」，整页切换到该团队自己的 DeepSeek Harness 实例——包括它自己的插件、界面、默认模型、会话历史和凭据。

## 为什么必须是这一层

DSH 的浏览器界面是**按进程**组成（compose）的：Host 扫描自己启用的 Loader 行，把一份 `window.__DSH_BOOT__` 插件清单注入它服务的每个页面（`packages/client/modules/src/index.ts:710`）。所以「同一个页面、不同的人看到不同的插件集」在一个 DSH 进程内做不到——插件清单里没有「访问者」这个维度。

界面骨架也堵着：`root` 是 `single` 槽，低优先级注册只会把官方 `AppFrame` 顶掉；但槽的渲染权归声明者，被顶掉的 frame 声明的座位（`sidebar`、`main`）下游仍能注册进去、却没人渲染，而重新声明这些座位会直接抛错：

```
slot "sidebar" is already declared (by an entry in "root")
```

因此「切换团队」往上提一层：**一个 hub 进程管理多个 `dsh web` 子进程，每个子进程一个 `DSH_HOME`、一个端口、一套 profile**，下拉框切换的是页面嵌入哪个子进程。这一层只依赖 DSH 已公开的两件事：启动参数，以及它打印的那一行带 token 的 URL。

## 快速开始

```sh
cd tools/team-hub
cp teams.example.json teams.json   # 改成你自己的团队
./start.sh                         # 默认 http://127.0.0.1:8090/
```

打开页面，下拉框选择团队即可。首次启动会给每个 `enabled` 的团队拉起一个实例并等它就绪，切换时不再等冷启动。

## 配置

`teams.json`（或用 `TEAM_HUB_CONFIG=/path/to/other.json` 指定）：

| 字段 | 必填 | 含义 |
|---|---|---|
| `id` | 是 | 唯一标识，也是 API 路径里的名字 |
| `name` | 是 | 下拉框显示的名字 |
| `home` | 是 | 该团队的 `DSH_HOME`（会话、凭据、profile 都在这下面） |
| `port` | 是 | 该团队实例的监听端口，必须唯一 |
| `host` | 否 | 监听地址，默认 `127.0.0.1` |
| `cwd` | 否 | 子进程工作目录，默认等于 `home` |
| `env` | 否 | 追加给该子进程的环境变量 |
| `extraArgs` | 否 | 追加给 `dsh web` 的参数，例如 `["--trusted-host","x:8080"]` |
| `enabled` | 否 | 默认 `true`；设 `false` 则启动时不预热 |

进程级环境变量：`TEAM_HUB_PORT`（默认 8090）、`TEAM_HUB_HOST`（默认 127.0.0.1）、`TEAM_HUB_CONFIG`、`TEAM_HUB_DSH_BIN`（默认 `dsh`）、`TEAM_HUB_STARTUP_TIMEOUT_MS`（默认 120000）、`TEAM_HUB_MARKET_DIR`（默认 `market/`）、`TEAM_HUB_SHARED_MARKET`（默认开，设 `0` 关闭共享市场注入）。

## 每个团队怎么长得不一样

区别全部落在该团队的 `$DSH_HOME/profiles/web/`：

- **不同 UI / 插件集**：`package.json` 的 `dsh.profile.bundles` 增删 bundle，`cordis.patch.yml` 里 `disabled: true` 关掉不需要的行、插入自己的行。想让某团队换掉整个骨架，就关掉 `@deepseek-ai/dsh-client-ui-layout` 并插入自己的 layout 包（它向 `root` 注册并自行声明 `sidebar`、`main`、`rightbar` 等座位）。
- **不同模型**：`agent-default-model` 行的 `provider` / `model`；多供应商走 `llm-pi-ai` 段。
- **不同人格**：`system-prompt` 行的 `personaPrefix`。

实测差异：给团队 B 关掉 `ui-brand-official` 后，它的侧边栏从官方品牌变成 `DSH Local Build`，与团队 A 明显不同。

## 共享插件市场（共建）

团队之间 UI 可以完全不同，但插件市场**可以也建议共享**：各团队往同一个市场贡献插件，所有团队在下拉切换后的 Discover 页里看到同一份目录，各取所需装进自己的 profile。

这件事 DSH 原生就支持，不需要改内核。插件市场索引是一份 JSON（索引格式 1），DSH 的 `plugin-market` 服务读取用户配置的索引 URL，Discover 页和 `plugin_market` 工具都走它。所以"共享"= 所有团队指向同一个索引 URL。

Team Hub 把这一层做成了默认行为：

1. 各团队在自己的 `market/<team>.json` 里写片段，**只写自己那一个文件**，互不覆盖——这是能并行共建的原因，冲突由文件名隔离。
2. hub 把所有片段合并成一份索引，在 `http://<hub>/market/index.json` 提供。
3. 启动每个团队时自动生成 overlay 并通过 `--patch` 注入，团队自己的 profile 一行都不用改。

目录结构：

```
tools/team-hub/
  market/
    team-a.json        # 团队 A 贡献的插件
    team-b.json        # 团队 B 贡献的插件
```

片段格式：`{ "plugins": [ ... ] }`，其中每个插件按索引格式 1 写（`name`、`title`、`description`、`versions` 等）。参考 `market/team-a.json.example`。

```sh
cp market/team-a.json.example market/team-a.json   # 改成你的插件
```

新片段**无需重启**：hub 每次请求重新合并，团队刷新 Discover 即可看到。DSH 侧对索引文档有 `cacheTtlMs`（默认 10 分钟）缓存，`search` 传 `refresh: true` 可立即重读。

### 契约与边界

- **包名全局唯一**。两个团队声明同名插件时 hub 会直接报错并拒绝提供索引，不会静默合并——同一插件归属谁，得由人来决定。
- **片段是纯 JSON**，不能写注释（注释会让合并失败）。
- 市场只描述"有什么、怎么装"，安装仍走该团队自己的 `pluginManager.installBundle`，装进它自己的 profile。所以"共享目录、各自安装"是天然成立的。
- `TEAM_HUB_SHARED_MARKET=0` 可关掉自动注入，恢复每个团队自己维护市场的做法。

### 已验证的事实

两个团队实例、各自 profile 为空白模板、未做任何手工配置的前提下：两个团队都通过 hub 自动获得了 `plugin-market` 服务并指向同一索引；团队 B 往自己的片段加入一条后，团队 A 不重启就看到了 2 条；故意让两个片段声明同一个包名时，hub 报 `"dsh-cost-meter" is claimed by both team-a.json and team-c.json` 并拒绝服务。

## 隔离边界

`DSH_HOME` 必须分开，否则团队会共享会话和 API key——会话落在 `dshHomePath('sessions')`、凭据落在 `<DSH_HOME>/.credentials.yaml`，两者都只按 home 分，不按 profile 分。

## 安全约束

- hub 页面只应绑定 loopback。它把各子实例的带 token URL 发给页面，任何能读这个页面的人都能接管那些实例。要对外暴露，请在前面加一层自己控制的鉴权。
- 每次重启子实例都会生成新 token，旧 URL 立即失效；hub 会随之刷新 iframe 地址。
- 子实例仍是完整 DSH，鉴权、Host/Origin 围栏、sandbox 都保持不变，hub 不绕过任何一条。

## HTTP API

| 方法 | 路径 | 作用 |
|---|---|---|
| GET | `/api/teams` | 列出团队及状态（含子实例 URL） |
| GET | `/api/market` | 共享市场的目录、索引 URL、贡献片段与插件名 |
| GET | `/market/index.json` | 合并后的共享插件索引（各团队 Discover 指向它） |
| POST | `/api/teams/<id>/start` | 启动 |
| POST | `/api/teams/<id>/stop` | 停止 |
| POST | `/api/teams/<id>/restart` | 重启（换新 token） |
| GET | `/health` | 存活探测 |

## 已知限制

- 每个团队一个常驻进程，内存按团队数线性增长。
- 团队之间不共享会话与模型额度；要跨团队查看，需要另做（DSH 的 `remote-access` 只做方法级授权，不是多租户）。
- 改动某团队 profile 的插件组成后需要重启该实例；`link:` 插件改动同理。
- 子实例失败时页面会显示它最后 40 行日志，完整的在 hub 进程 stdout。
