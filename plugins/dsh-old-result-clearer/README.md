# dsh-old-result-clearer

压缩期把最旧的工具结果替换成固定占位文本 `[Old tool result content cleared]`，保留最近 N 条。

逻辑一比一移植自 Claude Code `src/services/compact/microCompact.ts`（逆向源码 v2.1.76）。
上游刻意不做内容判断——不分析错误、不识别文件路径、不区分命令类型；任何启发式都会引入误删，
而误删的代价高于多留几条。

## 配置

| 键 | 默认 | 说明 |
|---|---|---|
| `enabled` | `true` | 总开关 |
| `keepRecent` | `5` | 保留最近多少条（下限 1，上游同） |
| `clearableTools` | 见源码 | 可清理的工具名 |

## 接入点

注册 `toolResultPruner` 服务，**顶替** `@deepseek-ai/dsh-compaction-tool-result-pruner`，两者只能启用一个。
只在 `dsh-compaction-basic` 判定需要压缩时被调用；逐轮清理会打断缓存前缀，本插件不做。

## 与上游的唯一差异

正文短于占位文本（33 字符）时跳过，避免清理反而放大上下文。上游无此守卫。
