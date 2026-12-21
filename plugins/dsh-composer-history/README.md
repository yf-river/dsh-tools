# dsh-composer-history

给 DSH 输入框加历史：**↑/↓ 回退发过的提示词**，`Ctrl+R` 搜索**所有会话**发过的提示词，`Alt+↑ / Alt+↓` 暂存与取回草稿。

## 为什么不是宿主功能

DSH 的输入框是 Lexical `contenteditable`，宿主只保留「当前草稿」的持久化，没有历史栈。这个插件全部通过公开扩展点实现，不改宿主代码：

| 能力 | 用到的扩展点 |
|---|---|
| 键盘手势 | 窗口级 `keydown` 捕获（`[data-composer-card]` 内才响应） |
| 写入草稿 | `inputActions.setDraft`（`conversation.input.overlay` 插槽的 session 标准 props） |
| 本会话历史 | `sessions.binding(id).eventSource` 里已加载的 `user/message` 事件 |
| 跨会话历史 | 插件自己的 Host 半边：监听 `session/event` + 启动时回填存储日志，写 `$DSH_HOME/storages/composer-history/prompts.json`，经 `/api/composer-history` 只读 |
| 暂存草稿 | 浏览器 `localStorage`（只在本设备，属于临时草稿不是历史） |

**不写任何 session 事件**。插件私有事件类型会让冷读会话失败（suggest-prompt issue #4 就是这么炸的），历史是派生数据，只落在插件自己的文件里。

## 手势

| 手势 | 行为 |
|---|---|
| `↑` | 光标位于草稿最开头时回退到上一条（草稿为空也算）；光标在第一行中间或更靠后时不接管，交给光标移动 |
| `↓` | 往回走到头后前进；越过最新一条时恢复进入前的草稿 |
| `Alt+↑` / `Alt+↓` | 立刻暂存当前草稿 / 取回最近一份（自动留底之外的即时手势） |
| `Ctrl+R`（macOS `Cmd+R`） | 打开搜索面板：草稿 → 本会话 → 全部会话，`↑↓` 选、`Enter` 填入、`Esc` 关闭 |

`@` / `/` 补全菜单打开时不接管方向键；输入法合成期间一律放行。真实输入（`input` 事件）或发送（草稿清空）会结束回退，下次 `↑` 从最新一条重新开始。

## 已知限制

- 回填是**纯文本**：带 `@文件` 或 `/命令` chip 的旧提示词回来是文字，不是 chip（`setDraft` 只接受文本）。
- 跨会话记录上限 5000 条 / 8 MB，超出按最旧丢弃；重复文本只保留最新一次。
- 草稿自动留底：停止输入 1.5 秒存一份，同一段连续输入只占一个槽位；草稿被清空或发送时也会留底。上限 100 份，存在浏览器 localStorage，换设备看不到。
- ↑ 的顺序：先草稿（从新到旧），再本会话提示词（从最新往回）；两者按文本去重。
- 只有 `@` / `/` 的草稿不留底：那是补全菜单的触发符，不是草稿。
- 回退恢复的文本，光标落在开头，便于继续按 ↑ 往返；刚输入的草稿若已被自动留底，第一次 ↑ 会跳过它本身，直接到上一条。
- 回填只在进程启动时做一次，运行期间靠 `session/event` 增量。

## 安装

```yaml
# profile 的 package.json
"dependencies": { "@yf-river/dsh-composer-history": "link:/data/ida/ai/dsh-skills/plugins/dsh-composer-history" }
"dsh": { "profile": { "bundles": [ ..., "@yf-river/dsh-composer-history" ] } }
```

然后 `pnpm install` 并重启 dsh（`cordis.patch.yml` 的 insert 行只在启动时读）。
