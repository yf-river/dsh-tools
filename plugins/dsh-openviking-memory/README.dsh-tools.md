# dsh-openviking-memory

OpenViking Context for DeepSeek Harness：给 DSH 提供 OpenViking 自动召回、会话采集、`viking://` URI 保护和 OpenViking MCP 工具面。

上游：[`volcengine/OpenViking`](https://github.com/volcengine/OpenViking) 的 `examples/dsh-memory-plugin`（`@openviking/dsh-memory-plugin` 1.0.12，Apache-2.0）。本目录是 fork，包名改为 `@yf-river/dsh-openviking-memory`，`cordis.patch.yml` 的插件名同步改掉，收进本仓库做二次开发。

**与上游的同步方式**：上游插件依赖 `examples/memory-plugin-shared/sync.mjs` 生成 `shared/` 与 `skills/`。fork 里这两块是生成产物，已随源码一起放在本目录，可直接 `npm ci && npm test`。同步上游时，在 OpenViking 仓库执行 `node examples/memory-plugin-shared/sync.mjs` 后，把 `examples/dsh-memory-plugin` 的内容拷回本目录，再改回包名并补跑测试。

**当前已验证**：`node --test *.test.mjs` 67 项全部通过（含包名、bundle、doctor、URI guard、召回与 MCP 测试）；`npm run check` 通过。

完整使用说明见 [README.md](./README.md)。本地 OpenViking 源码工作区在 `/data/ida/ai/openviking-fork`（分支 `yf-river/fork`，跟到上游 `main` 的 887bc79b0），插件原样在 `examples/dsh-memory-plugin`；同一提交的完整源码快照也收在仓库的 [`forks/openviking`](../../forks/openviking/README.md)。