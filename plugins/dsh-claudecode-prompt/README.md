# @yf-river/dsh-claudecode-prompt

Overlay plugin that swaps DSH system-prompt sections and tool descriptions for
the Claude Code prompt, ported from `killher1/dsh-claude-preset` (MIT).

## 为什么不直接做预设

`dsh-claude-preset` 是一个 agent preset：它重新声明整套插件（工具、压缩等），切换预设会改变挂载的工具集，也要复制 profile 接线。本插件是覆盖层：不改挂载的工具，只在 `system-prompt/assemble` 替换提示词文本，并在每个 agent 的 scope 里临时覆盖工具 description。`enabled: false` 即可恢复原样（默认关闭）。

## 做了什么

- `deployment:persona-prefix` 替换为 Claude Code 行为提示词（`prompts/claude-code.md`，23 KB）。
- `tool:read`、`tool:write`、`tool:edit`、`tool:bash`、`tool:pwsh`、`tool:web_fetch`、`tool:web_search` 七个提示词段置空，对应指引改由工具 description 承载，避免同一份说明付两次 token。
- 新增 `claude-code:search-guidance`（`prompts/search-guidance.md`）承载 glob/grep 使用纪律。
- 通过 `agent/created` 在 `agent.ctx.tools.register` 覆盖 read/write/edit/bash/pwsh/todo_write/ask_user_question/subagent/subagent_fork/web_fetch/web_search 的 description（`appendToolDescriptions: true` 时保留原 description 再追加 Claude 文案）。

## 配置

```yaml
- id: claudecode-prompt
  config:
    enabled: true
    rewriteToolDescriptions: true
    rewriteToolSections: true
    appendToolDescriptions: true
    toolNames: []        # 空 = 全部内置映射
    failOnMissing: false
    promptDir: ''        # 默认包内 prompts/
```

## 与真实 Claude Code 提示词的差异

原文内的 Claude Code 工具名（Read/Edit/Bash/Task 等）在本插件里由 `dsh-claude-preset` 的适配版替换成了 DSH 工具名和说明；`prompts/claude-code.md` 直接来自该适配版，未再改写。

## 测试

```bash
cd /data/ida/ai/dsh-tools/plugins/dsh-claudecode-prompt
node --test test/*.test.js
```

## 来源与许可

- 提示词与工具描述：`https://github.com/killher1/dsh-claude-preset`（MIT）。
- 覆盖层结构参照仓库内 `dsh-prompt-overlay`。
