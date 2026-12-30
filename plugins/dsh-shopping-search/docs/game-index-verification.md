# Steam 游戏索引手册与 shopping-search 更名验证记录（2026-12-23）

- 插件更名为 `@yf-river/dsh-shopping-search`，目录 `plugins/dsh-shopping-search`，工具 `shopping_search`（原 `shopping_compare`），内置 skill `shopping-search`，HTTP 前缀 `/plugin/dsh-shopping-search`，HUD 命名空间同步更新。
- 新增 `data/game-index.json`（16 条、3 个分类）与 `lib/game-index.mjs`（精确、别名、子串、模糊建议），注册工具 `shopping_game_index`。
- 别名纠正：`负鼠大作战` → 负鼠闹翻天（Pizza Possum，1951230）；`多汁领域`/`恶果之地` → Juicy Realm（732370）；`三位一体` 返回 1–6 全套（35700/35720/319910/690640/1436700/2932260，其中 6 代未定价、2027-03-04 发售）。
- 名称纠错：`土豆兄第` 无精确匹配时按编辑距离建议 `土豆兄弟（Brotato）`。
- 价格快照：2026-12-23 中国区 Steam 官方 `appdetails`；土豆兄弟以官方 ¥13.20（-40%）为准，MCP 缓存当时为 ¥9.90（-50%）。
- 测试：`npm test` 54 项全部通过，新增 `test/game-index.test.mjs` 5 项（数据结构、别名/模糊匹配、分类列举、工具输出、旧工具名移除）。
- 生产 profile 已切换依赖、bundle 列表与 `cordis.patch.yml` 配置（转转 Token 保留），运行时工具列表实测 `shopping_search`、`shopping_game_index` 可用、`shopping_compare` 已消失，`shopping_search` 拼多多真实搜索与索引查询正常，HUD 探测正常。
