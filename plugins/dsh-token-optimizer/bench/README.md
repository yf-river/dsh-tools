# token-optimizer bench

衡量 token-optimizer（及对照插件）是否真的省 token 的外部题库。与插件源码同仓维护，但不进 npm 发布包（`package.json` 的 `files` 不含 `bench/`）。

## 题库与来源

| 套件 | 题数 | 来源（版本 / 许可） | 判分 |
|---|---|---|---|
| `ops/` | 10 | dsh-ops 0.5.8（MIT，`github.com/T-Auto/dsh-ops`，commit 99c5cec） | 上游 `verify.mjs`：文件相等/行匹配/内容哈希/命令检查，期望值由 fixture 生成器确定 |
| `office/` | 13（O01–O08、P01–P05） | dsh-flash-presets 0.4.2（MIT，`github.com/LarryE135/dsh-flash-presets`，commit cd0f698） | 公开包只有结构校验：`tools/check_office.mjs`（整包完整性）与 `tools/grade_office.mjs`（交付文件、表头、主键唯一、整数列）。**数值真值在私有仓库，公开包不能判对错** |
| `live-fill/` | 1 套 31 轮会话 | dsh-live-compact 1.1.22（MIT，`github.com/Tranquillitatis-Lab/dsh-live-compact`，commit d4dce53） | 复用上游 `score.parse_turn`（证据解析）与 `rubric.py` 答案语法（WARN/NOTICE 计数、跨轮回忆、配置/文档落地）+ 规则行为检查 |

未收录：dsh-flash-presets 自报的 DSH-Bench 110 题、dsh-live-compact 的 WebUniverse 20 题——上游仓库只有统计和图表，没有题面数据。

## 文件

- `catalog.json`：统一题目清单（由 `tools/build_catalog.py` 生成）
- `tools/run_suite.py`：统一跑测入口（ops / office / live-fill；臂定义与 `ptc-bench` 一致）
- `tools/gen_ops.mjs`、`tools/grade_ops.mjs`：ops 题的 fixture 生成与判分（期望值写到工作区之外）
- `tools/check_office.mjs`、`tools/grade_office.mjs`：office 整包校验与单题结构判分
- `live-fill/{manifest.json,prompts.json,mkfx.py,contract.py,rubric.py,command_audit.py,score.py}`：上游冻结件原样拷贝
- `ops/{*.task.json,fixtures/,verify.mjs}`、`office/{base-v1,addendum-v1,grading}`：上游题目原样拷贝

## 运行

```bash
cd /data/ida/ai/dsh-tools/plugins/dsh-token-optimizer/bench
# ops，两臂
python3 tools/run_suite.py --suite ops --arms ptc,ours-v2 --run-dir /data/ida/ai/ptc-bench/runs/ops1 --workers 6 --timeout 300
# office
python3 tools/run_suite.py --suite office --arms ptc,ours-v2 --run-dir /data/ida/ai/ptc-bench/runs/office1 --workers 6 --timeout 600
# live-fill：每臂 1 组 × 31 轮（可加 --rounds N 只跑前 N 轮冒烟，--groups N 多组）
python3 tools/run_suite.py --suite live-fill --arms base,ours-v2 --run-dir /data/ida/ai/ptc-bench/runs/live1 --rounds 31 --timeout 180
```

臂：`base`（原生工具）、`ptc`、`ours-v5`（v0.5 推荐配置：推理剥离 + 溢出可恢复截断 8000 + PTC 文档压缩 160 + 预算规则）、`ours-v5-nobudget` / `ours-v5-nosdk` / `ours-v5-notrunc` / `ours-v5-noreason`（单模块消融）、`ours-ptc`、`ours-v2`（v0.3/v0.4 历史臂）、`lean-v3`、`ops`、`live`；profile 与 overlay 来自 `/data/ida/ai/ptc-bench`（`DSH_HOME=/data/ida/ai/ptc-bench/dsh-home`，可用 `--dsh-home` 覆盖）。

## 口径与限制

- 费用：按未命中 ¥1.0/M、命中 ¥0.1/M、输出 ¥4.0/M 估算（与 ptc-bench 同一占位价，不是真实账单）。
- office 的 `pass` 只表示结构有效，不表示数值正确；比较 token 时以同题同口径的 token/费用为准。
- live-fill 只跑一组、单臂评分：不用上游的配对比较（`compare`）和预注册流程；上游的固定工具证据检查（要求原生 read/grep/bash）在 PTC 臂上不适用，因此 `pass` 只取答案正确性与行为规则。
- 上游对「NOTICE 的原文行：NONE」这种加了「的」的自然写法会误判，本 runner 在判分前把「NOTICE 的原文行」规范为「NOTICE 原文行」（一处字符串替换，不改上游文件）。
- 结果表统一由 `tools/summarize.py` 从各次的 `_summary.json` 生成：`python3 tools/summarize.py --out bench/results/<name>/summary.json RUN/_summary.json ...`。
- `--suite` 支持逗号分隔（如 `ops,office`）；默认臂为 `ptc,ours-v5`。
- 每臂每题 1 次，模型输出有随机性；重复跑用不同的 `--run-dir`。

## 首轮结果

见 `results/README.md`：ops 10/10、office 13/13、live-fill 27/31 轮（填空 23/23），三套题上 `ours-v2` 通过率与官方 PTC 持平，估算费用分别低 26.3% / 13.5% / 9.4%。
