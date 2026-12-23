# dsh-tools

DeepSeek Harness 的技能与插件集合。

| 目录 | 内容 | 给谁用 |
|---|---|---|
| `skills/` | Markdown 文档，任务匹配时加载进 agent 上下文 | 只有 agent |
| `plugins/` | 可运行代码，注入浏览器或 Host；小到单个 UI 插件，大到完整产品 bundle | 人 + agent |
| `forks/` | 上游开源项目的源码快照（如 OpenViking 服务端），供二次开发与追溯 | 开发者 |

两者解决的是不同问题：技能让 agent **知道怎么做**，插件**提供运行时能力**。

## 安装

### 技能

```bash
cp -r skills/* ~/.dsh/skills/
```

技能以 `SKILL.md` 的 frontmatter 为入口，`name` 必须与目录名一致：

```yaml
---
name: my-skill
description: "何时使用这个技能。这段描述决定 agent 会不会加载它。"
---
```

`description` 是唯一的选择依据——写触发场景，不写内容摘要。

### 插件

```bash
# 本地开发：用 plugin_manager 装本地目录
# dsh 插件管理器会自动写入 profile 的 bundles 列表
```

插件需要 `package.json` 携带 `dsh.bundle.patch` 与 `dsh.client`，通过 `cordis.patch.yml` 插入 Loader。

---

## skills/

### [dsh-ui-plugin-dev](./skills/dsh-ui-plugin-dev/SKILL.md)

开发与调试 dsh 客户端 UI 插件时的约定。收录的每一条都来自真实事故：

- **内置图标**：`dsh-client-ui-primitives` 提供图标组件，自写 SVG 与宿主不一致
- **插槽优先级**：数值小者先渲染，`-1` 才盖得住内置的 `0`；同值直接抛错
- **子插槽不可转授**：接管一个插槽必须整份复制原组件，连 `children` 一起搬
- **React 元素**：`jsx('i', null)` 在 dev 运行时会抛错，导致整个插槽空白
- **拖放语义**：`dragover` 期间 `getData()` 返回空串；`preventDefault` 不调就不派发 `drop`
- **验证流程**：离线单测通不过不代表能用，必须读真实渲染结果

---

## plugins/

### [dsh-pinned-sessions](./plugins/dsh-pinned-sessions/README.md)

在侧边栏最上方加一个「置顶会话」区：跨工作区汇总所有置顶会话，支持自定义排序、自定义分组、折叠，并按状态区分行（运行中转圈 / 等你回答整行高亮 / 已完成淡绿 / 空闲）。

**为什么是复制的内置组件**：侧边栏浏览区是一个 `single` 插槽，它没有留出置顶区的座位。唯一的办法是把那个区域整个接管下来，所以本插件内含一份 `ui-workspace` 的浏览器副本，只加了置顶区这一处改动。代价是内置插件升级时需要重新复制。

**与工作区共用一个滚动条**：置顶会话多起来会挤掉工作区，所以两者被放进同一个滚动容器，置顶标题吸附在顶部。

### [dsh-agent-eyes](./plugins/dsh-agent-eyes/README.md)

让 agent 能读到页面的真实渲染结果。注册一个 inspect provider，暴露四个只读方法：

| 方法 | 回答什么 |
|---|---|
| `errors` | 有没有报错，堆栈是什么 |
| `dom` | 实际画出了什么，按所属插件的类名前缀归组 |
| `events` | 交互事件流，含 `defaultPrevented` |
| `probe` | 在页面里执行任意只读表达式 |

**为什么需要它**：agent 跑在 Host，插件跑在浏览器，两者之间只有结构化查询通道。所有「数据对、结构对、画面错」的 bug 在那边完全不可见。

### [chainweaver-bundle](./plugins/chainweaver-bundle/README.md)

ChainWeaver 的完整产品 bundle：独立发展的 Superagent（任务、来源、执行、提示词面板）、账号与个人运行空间、项目与卷管理、Docker 运行时编排。

含三个子包：`platform`（服务端与编排）、`runtime`（容器运行时）、`superagent`（DSH 插件本体，60+ 测试、8 篇设计文档）。

**体积说明**：仓库只收录源码、测试与文档（约 4MB）。`node_modules/`、`lib/`（构建产物）、`.artifacts/`（浏览器验证录像）按项目自身的 `.gitignore` 排除。

### [dsh-suggest-prompt](./plugins/dsh-suggest-prompt/README.dsh-tools.md)

每个 agent 回合完成后，在输入框里垫一行浅灰幽灵文字预测下一句，按 `Tab` 采纳进草稿。fork 自 [`studyzy/dsh-suggest-prompt`](https://github.com/studyzy/dsh-suggest-prompt)。

**边界**：只发最后一轮的用户输入与 AI 最终回答，不读工具调用与推理过程；发送前脱敏，输出做净化与语义过滤；不写会话日志。代价是每个完成回合多一次有界辅助调用。

### [dsh-memory-monitor](./plugins/dsh-memory-monitor/README.md)

在「设置」里增加一个「内存监控」页面：定期采样 Host 进程的堆内存、常驻内存、服务 cgroup 总内存和子进程内存，显示最近采样历史；堆使用率越过阈值时记录状态变化，并通过企业微信等告警渠道主动通知。堆上限提升后仍会持续增长，这个插件用来在 OOM 之前提前看到趋势。

### [dsh-profile-guard](./plugins/dsh-profile-guard/README.md)

在「设置」里增加一个「Profile 配置体检」页面：把 profile 中保存的 agent preset 与当前 DSH 内置模板逐项比对，发现缺失行、包名改名或配置项丢失时，通过企业微信邮件或自定义命令告警。避免升级后 preset 静默降级（例如 PTC 缺少 `tool-registry-ptc` 后悄悄退回原生工具）。

### [dsh-restart-button](./plugins/dsh-restart-button/README.md)

在 设置 → 插件 增加一个「重启」页面。点击后由守护进程重新拉起 dsh，页面等待服务恢复并自动重载。

**为什么需要守护进程**：进程无法重启自己，只能退出。是否有东西把它拉回来，完全取决于谁启动了它。所以 Host 侧会先检测 `systemd`/`pm2`，没有守护时拒绝执行——否则这个按钮就成了关机按钮。

**什么时候真的需要它**：多数插件变更不用重启（HMR 会增量重载）。只有 `plugin_manager` 报告 `restart-required`，或改动涉及进程本身（端口、绑定地址）时才用得上。

### [dsh-teamai](./plugins/dsh-teamai/README.md)

把 TeamAI 装到 DSH 并自动纳管工作区：`dsh-teamai setup` 用 curl 下载官方 ClawPro 安装流程，替换 token/endpoint 后按 `dsh` 执行；同时补齐 DSH hook bridge、写入 hook 配置，并在新工作区创建会话时用 `bind-project --skip` 自动登记，不猜测 ClawPro 项目。

### [dsh-token-optimizer](./plugins/dsh-token-optimizer/README.md)

DSH token 优化插件（v0.2）：五个可独立开关的模块——请求边界剥离历史 assistant 推理块（带签名 thinking 保留，会话日志不动）、旧工具结果成块遮蔽、超长工具结果头尾裁剪（默认排除 read/edit/apply_patch/todo_write）、按 agent 裁剪低频工具面（工具到提示段映射）、压缩 PTC 系统提示里的 JSDoc 文案；并写请求级账本（configName、剥离/遮蔽/截断计数、真实 usage）。默认只开历史推理剥离与工具结果上限 8000，其余按档位开启。

### [dsh-claudecode-prompt](./plugins/dsh-claudecode-prompt/README.md)

Claude Code 提示词覆盖层插件：在 `system-prompt/assemble` 把 `deployment:persona-prefix` 换成 Claude Code 行为提示词，按 agent scope 覆盖常用工具 description，并把与工具说明重复的 `tool:*` 提示词段置空。不改挂载的工具，默认关闭，`enabled: true` 即生效。

### [dsh-mac-remote](./plugins/dsh-mac-remote/README.md)

用原生 DSH Desktop 做界面，让会话、侧边栏、工作区和 PTC 落在服务器 Host，并由服务器会话调用 Mac 的 Computer Use。服务器（role: host）只开 LAN 监听并注册 `mac_cua` MCP 客户端，Mac（role: client）把本地 Host 的 RPC 网关切到服务器，同时托管内置 stdio→HTTP 网关和一条同时带 `-L`（LAN）与 `-R`（CUA）的 SSH 隧道。支持一步配对与自动重连，不改 DSH 源码。

### [dsh-openviking-memory](./plugins/dsh-openviking-memory/README.md)

OpenViking 的 DSH 记忆插件：自动召回、会话采集、`viking://` URI 保护和 OpenViking MCP 工具面。fork 自 [`volcengine/OpenViking`](https://github.com/volcengine/OpenViking) 的 `examples/dsh-memory-plugin`，包名改为 `@yf-river/dsh-openviking-memory`，作为本仓库二次开发的起点。

---

## forks/

### [forks/openviking](./forks/openviking/README.md)

[`volcengine/OpenViking`](https://github.com/volcengine/OpenViking) 的源码快照（AGPL-3.0，第三方代码），对应上游 `main` 的 `887bc79b0`（2026-12-23）。分支 `yf-river/fork` 的本地工作区在 `/data/ida/ai/openviking-fork`；上游没有 push 权限，所以在这里留一份可追溯的源码快照：同步上游时在本地快进后，用 `git archive HEAD | tar -x -C forks/openviking` 覆盖本目录再提交。这个目录不是 DSH 插件，不进 profile 的依赖；`plugins/dsh-openviking-memory` 是从 `forks/openviking/examples/dsh-memory-plugin` 抽出来的插件 fork。

---

## 写作约定

适用于本仓库的技能与插件：

- 注释写「为什么」，不写「是什么」
- 每条约定附上违反后的**具体症状**，否则读者不知道为什么要遵守
- 不写「必须小心」这类没有操作性的告诫
- 插件只用主题 token 着色，并提供 `prefers-reduced-motion` 降级