---
name: prompt-tuning
description: 安全地修改 DSH 提示词（主要是 dsh-prompt-overlay 的 prompts/*.md）并做隔离 A/B 测试、断言校验和生效验证。当用户说「某个小点要改提示词」「调一下提示词」「改 persona / tone / formatting 规则」「验证提示词改动有没有效」「跑提示词 A/B 测试」时使用。不用于改代码功能或写新 skill。
metadata:
  short-description: 提示词改动 + 隔离 A/B + 校验 + 生效验证
---

# 提示词调优（prompt-tuning）

给一个可复现的闭环：**先定位到具体规则 → 最小修改 → 静态断言 → 隔离 A/B → 8081 验证 → 8080 生效验证**。每一步都有证据，不靠印象。
- 用户只指出一个小点时，只动对应的那一两行规则，不顺手重写别的段落。
- 改前先备份；改后必须跑断言 + A/B；未验证前不要说「已生效」。

## 0. 先确认路径与载体（30 秒）

插件仓库 2026-12-21 从 `/data/ida/ai/dsh-tools` 迁到了 **`/data/ida/dsh-plugin/dsh-tools`**，旧手册里的路径已过时。

```bash
REPO=/data/ida/dsh-plugin/dsh-tools
OVL=$REPO/plugins/dsh-prompt-overlay
ls $OVL/prompts/                       # 要改的文件
grep -n 'expectSha256' $OVL/src/overrides.js   # 哪些 section 有漂移检测
```

常见载体：
- `prompts/persona-prefix.md`：行为契约（做事方式、计划、根因、语言）
- `prompts/persona-suffix.md`：回复风格（结论先行、格式、口吻）
- `prompts/tool-*.md`、`prompts/team-policy-extra.md`：追加到原生工具规则后面
- `src/overrides.js`：声明 replace / append / prepend / remove 以及哈希

只改提示词文本时不用动 `overrides.js`，除非要换覆盖方式或新增 section。**不要**把 `expectSha256` 改成自己算的假值：它校验的是原始（未覆盖）文本，不是你的文件；`verify-final.mjs` 会检查它是否为 64 位哈希。

## 1. 确定目标与小步修改

1. 读完整相关段落（不要只看关键词），确认要改的规则现在写在哪、有没有和别的规则冲突。
2. 先找到「现状为什么会产生这个问题」的证据：真实会话日志、用户截图、或已有 A/B 结果。没有证据时，先找 1–2 条真实例子再改。
3. 备份：

```bash
TS=$(date +%Y%m%d-%H%M%S)
cp -a $OVL/prompts/persona-suffix.md $OVL/prompts/persona-suffix.md.bak-<tag>-$TS
```

4. 只改对应的规则段落；旧规则与新规则冲突时删除旧规则，否则模型会随机遵守其中一条。
5. **注意上次的教训**：放宽限制（例如「不限制字数」）常常会让回复变长且粗体增多，改完要用 A/B 看副作用；反过来收紧也可能让内容变得干巴。

## 2. 断言校验（改完马上跑）

```bash
cd $REPO/plugins/dsh-prompt-overlay
node verify-final.mjs | tail -3     # 当前 72 条，必须全部通过
```

新增或修改规则时，在 `verify-final.mjs` 里加一条断言：包含新措辞的关键片段；如果替换了旧措辞，把旧断言改成 `!text.includes(...)`。不要改掉无关断言。仓库路径已迁移，`verify-final.mjs` 用的是相对 `./prompts`，直接跑即可。

## 3. 隔离 A/B 测试（必须做）

用 `scripts/ab_test.py`（与本 skill 同目录）。它会为每次运行新建临时 `DSH_HOME` 并只读挂载现成的 headless profile，**不会碰 8080 的会话与存储**。唯一变量是提示词目录。

1. 准备两个目录：
   - `old`：修改前的完整 prompts 快照（用备份或先 `cp -a prompts /tmp/prompt-old-<ts>`）
   - `new`：修改后的完整 prompts 目录（即 `$OVL/prompts` 当前内容）
2. 准备 3–5 道真实风格的任务题，每题一个 `.md`，覆盖：日常问答/建议类（最容易暴露格式与口吻）、技术排查类（最容易暴露事实准确性）。题目放在 `/tmp/prompt-ab-tasks/`。
3. 跑：

```bash
python3 $REPO/skills/prompt-tuning/scripts/ab_test.py \
  --prompts /tmp/prompt-ab-tasks --old /tmp/prompt-old-<ts> --new $OVL/prompts \
  --repeats 3 --workers 4 \
  --expect-new '<新规则里的唯一英文片段>' --expect-old '<被删掉的旧规则片段>' \
  --out /tmp/prompt-ab-<ts>
```

   - 默认模型取 `/data/ida/ai/ptc-bench/overlays/model-codebuddy-low.yml`（codebuddy/deepseek-v4.1-flash/low），也可用 `--provider/--model/--effort` 覆盖。
   - headless 下 patch 已设置 `failOnMissing: false`（缺 `ui:deliverable-file-references` 是 headless 的正常缺段）；`warnOnDrift` 在 headless 关掉，避免无关告警刷屏。
   - 脚本输出 `report.md`（每题每臂的均值±标准差：字符数、粗体开头数、bullet、标题、编号、段落数）和 `summary.json`。完整事件流在 `*.jsonl`，最终文本在 `*.json` 的 `text` 字段。
   - `--expect-new/--expect-old` 不是可选项：脚本会解压每次运行的 session 日志，确认系统提示里**真的装配了新措辞**（old 臂没有），输出 `sys_ok=True`；出现 `sys_ok=False` 或 `rc!=0` 时先排查环境，不要下结论。
   - 若 headless profile 的软链失效（报模块找不到），修复：`ln -sfn $REPO/plugins/dsh-prompt-overlay /data/ida/ai/ptc-bench/ab-home/profiles/ours/node_modules/@yf-river/dsh-prompt-overlay`，同理修 `dsh-token-optimizer`。

4. **判读结果（这一步最关键）**：
   - 先看数字：回复长度是否失控、粗体/列表是否变多、结构是否变好。
   - 再**读原文**：每题每臂至少各读 2 份，看规则是否照做、有没有为了遵守格式牺牲内容、有没有事实偏差。历史上有过数字好看但把 8080 误判为插件自己启动的情况。
   - n=3 是方向性证据，不是显著性结论。不要把均值差说成「统计证明」；样本太少时明确写「初步观察，需重复」。
   - 发现副作用时（例如清晰版变长且粗体增多），把副作用修成一条更具体的规则再重新跑同一组题对照，而不是凭感觉继续放宽。

## 4. 生效前验证（8081 → 8080）

1. 改 `.md` 后**必须重启**才生效：`loadPromptFiles` 在插件 apply 时一次性读取并缓存。
2. 先在 8081 测试实例（`dsh-superagent-test.service`）验证：重启后新建一个会话，确认日志里无 prompt-overlay 的 missing / 异常，系统提示包含新规则。验证方式：会话日志 `$DSH_HOME/sessions/.../session.v4.jsonl.zstd` 里找最近的 `system/message`，解压后 grep 新规则片段。
3. 8080 生产重启前**先征得用户确认**（会打断当前会话）。唯一入口是 `dsh_restart({delayMs})`（若可用）或 `/usr/local/bin/dsh-restart 3000 reason`；不要 `systemctl restart`/`kill`。重启后核对 systemd 是 active、端口可访问（未带 token 返回 401 即正常）、system/message 已更新。
4. 设置页或已有会话的历史 system/message 不会回改；生效只针对重启后新装配的请求。

## 5. 汇报格式

- 改了什么：文件、规则中文对照（一条一句），旧规则怎么处理。
- 校验：verify-final 结果；A/B 的表格（每题两臂字符数均值±标准差、明显的格式指标）＋ 一句「读原文后的内容判断」＋ 未验证的边界。
- 生效状态：8081/8080 是否已重启、system/message 里看到了什么新规则；没做就明说没做。

## 参考

- `references/lessons.md`：过去几轮改提示词的真实经验与踩过的坑（含 2026-12-07/14/18 的记录），改之前扫一眼。
- 操作手册（部分路径已过时，命令改指 `$REPO`）：`/data/ida/docs/tapd/20261203-Codex提示词研究/DSH提示词覆盖层-操作手册.md`
- 插件 README、`tools/record-hashes.mjs`（DSH 升级后跑 `--check` 看原生段落是否漂移）。
- 临时产物 `/data/ida/ai/ptc-bench/ab-home/` 可作参考，但不要在里面直接改生产 prompts。

## 不要做的事

- 不要只改文件不跑 A/B 就说「改好了」；不要只跑 A/B 不看原文。
- 不要把旧备份目录当作生产 prompts 目录，也不要在 A/B 之外改 Model overlay。
- 不要顺手重写与用户所提小点无关的规则，不要覆盖别人未提交的修改。
- 不要擅自 commit/push。
