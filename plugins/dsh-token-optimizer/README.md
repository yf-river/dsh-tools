# @yf-river/dsh-token-optimizer

DSH token optimizer (v0.5): request-boundary and prompt-boundary reductions that keep the durable session transcript and tool capabilities intact. v0.5 keeps only the modules that were measured to pay off; the defaults are the recommended profile.

## Modules

| 模块 | 配置项（默认） | 做法 | 作用 |
| --- | --- | --- | --- |
| 历史推理剥离 | `stripHistoricalReasoning`（true） | 在 LLM 请求边界把历史 assistant 的 reasoning 块去掉，并同步 `replayState.blocks`；带签名/redacted 的 thinking 块保留 | 历史推理每步重发；去掉只影响本次请求，会话日志保留完整原文 |
| 工具结果上限（可恢复） | `toolResultMaxChars`（8000）、`toolResultHeadChars`（4000）、`toolResultTailChars`（1200）、`toolResultExcludeTools`（默认 read/edit/apply_patch/todo_write） | `tools/post-execute`：超限时先把全文写入 DSH 会话溢出存储（`ctx.spillStore.saveText`），再保留头尾并在中间插入含省略字数、全文位置与取回提示的标记 | 超长输出从产生那一步起就不进后续上下文；需要中段时模型可按 locator 用 read/grep 取回。溢出服务不可用或保存失败时降级为不可恢复的头尾截断（提示让模型重跑更窄的命令） |
| PTC SDK 压缩 | `compressPtcSdkDocs`（true）、`ptcSdkDocMaxChars`（160） | 在 `system-prompt/assemble` 里压缩 `tools:sdk` 段的 JSDoc，并把 `ToolOutputMap` 里重复出现的同一对象类型提成共享命名类型、只声明一次，其余成员引用别名；解析失败原样返回，变换幂等且逐字节稳定 | PTC 系统提示的大头是 JSDoc 文案和重复的输出类型；非 PTC 模式下无该段，不生效 |
| 回合与输出预算规则 | `outputBudgetRules`（true） | `system-prompt/assemble` 追加一条固定文本 section（`optimizer:budget-rules`，order 10100，interpolate false） | 六条精简规则：按回合预算、先探针后动手、最小满足产物、限制转储、一次验收、两次失败换路。静态文本，不随步骤变化，不破坏前缀 |
| 前缀复用观测 | `cacheTelemetry`（true） | 在每次主请求（无 purpose 的 prepared 行）算 system+tools 的哈希与逐条消息指纹，和同会话上一次请求比对 | `prepared` 行多出 `firstRequest`/`headStable`/`prefixReusedMessages`/`prefixReuseRatio`/`cacheBreak`；`usage` 行多出 `hitRate` = cacheRead/(input+cacheRead+cacheWrite)。只读观测，不改请求 |

`statsFile` 非空时写请求级账本（JSONL，只记尺寸、计数和用量，不记文本内容）：

- `phase: "prepared" | "direct"`：每次请求一行，含 `config`、`sessionId`、`provider`、`model`、`purpose`、`messages`、`reasoningBlocks`、`droppedMessages`、`charsBefore`、`charsAfter`；主请求在 `cacheTelemetry` 开启时还会有 `firstRequest`、`headStable`、`prefixReusedMessages`、`prefixReuseRatio`、`cacheBreak`。
- `phase: "budget-rules"`：预算规则 section 被追加一次时记一行 `chars`。
- `phase: "usage"`：每次流结束一行，含 `inputTokens`（未命中）、`outputTokens`、`cacheReadTokens`、`cacheWriteTokens`、`reasoningTokens`、`totalTokens`、`hitRate`。
- `phase: "post-execute"`：每次截断一行，含 `tool`、`charsBefore`、`charsAfter`、`removedChars`、`spilled`（true 表示全文已写入溢出存储）。
- `phase: "ptc-sdk"`：每次压缩一行，含 `changedDocs`、`sharedTypes`（被别名替换的输出成员数）、`charsBefore`、`charsAfter`、`removedChars`。

`configName` 用于区分同一 stats 文件里不同配置的行。

## 默认即推荐配置

不传任何配置时：`stripHistoricalReasoning: true`、`toolResultMaxChars: 8000`（头 4000 / 尾 1200）、`compressPtcSdkDocs: true`（160）、`outputBudgetRules: true`、`cacheTelemetry: true`。在 DSH 0.3.x PTC + codebuddy deepseek-v4.1-flash low 上的两轮全量题库里，这组默认相比官方 PTC 正确率不变、估算费用更低。

需要更保守时逐项关闭即可，例如只要无损两项：`outputBudgetRules: false`。

## 已移除的能力

- 工具面裁剪（`denyTools`、`dropPromptSectionsForDeniedTools`）与配套的提示段删除已删除：从未在实测配置中启用，且需要禁用工具时用 DSH 配置层更直接。
- 历史推理的 `keepRecentReasoning` 与 `reasoningSkipProviders` 已删除：要么整体剥离，要么关闭该模块。
- 旧工具结果遮蔽（`maskOldToolResults` 等）在 v0.3 已移除（实测断前缀缓存，费用 +20%~25%）。
- 旧配置里的这些键会被静默忽略，不会报错。

## 安装

```json
{
  "dependencies": {
    "@yf-river/dsh-token-optimizer": "link:/data/ida/ai/dsh-tools/plugins/dsh-token-optimizer"
  },
  "dsh": { "profile": { "bundles": ["...", "@yf-river/dsh-token-optimizer"] } }
}
```

包的 `cordis.patch.yml` 默认启用推荐配置；其它模块组合用 profile patch 或 `--patch` overlay 覆盖。

## 配置示例

```yaml
- id: token-optimizer
  config:
    configName: v05-slim
    enabled: true
    stripHistoricalReasoning: true
    toolResultMaxChars: 8000
    toolResultHeadChars: 4000
    toolResultTailChars: 1200
    compressPtcSdkDocs: true
    ptcSdkDocMaxChars: 160
    outputBudgetRules: true
    cacheTelemetry: true
    statsFile: /path/to/optimizer-stats.jsonl
```

## 单测

```bash
cd /data/ida/ai/dsh-tools/plugins/dsh-token-optimizer
node --test test/*.test.js
```

## 已知边界与设计来源

- 只改请求出口、系统提示装配与工具结果出口；不改会话日志。任何模块关掉即恢复原行为。
- 工具结果截断只在超限时触发，默认排除 read/edit/apply_patch/todo_write（结果即交付物）。溢出成功时模型拿到 `full output: <locator> <retrievalHint>`；溢出不可用或失败时降级为不可恢复的截断，不影响工具调用本身。
- 带签名/redacted 的 reasoning 块不会被剥。
- 设计来源：dsh-ops（工具面收敛、结果引用思路）、dsh-flash-presets（裁剪阈值、前缀稳定纪律、精简预算规则）、billion-context-dsh（原文保留、可恢复）、dsh-live-compact（成块切、前缀不动）。


## 评测题库（bench/）

`bench/` 收编了三家参考插件的可复跑题：dsh-ops 10 题（原题 + 判分器）、dsh-flash-presets 办公题 13 题（结构判分）、dsh-live-compact live-fill 1 套 31 轮长会话（答案语法 + 行为规则）。统一入口 `bench/tools/run_suite.py`，臂与 `/data/ida/ai/ptc-bench` 一致。来源、许可、口径见 `bench/README.md`。`bench/` 不在 npm 发布文件里。
