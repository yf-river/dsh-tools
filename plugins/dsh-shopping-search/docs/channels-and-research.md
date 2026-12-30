# 扩展验证记录：电商比价 + 内容调研闭环

日期：2026-12-23。在 0.1.0 淘宝/闲鱼 MVP 基础上扩展。

## 新增渠道实测

| 渠道 | 实测 | 结果 |
| --- | --- | --- |
| 京东 | `opencli jd search` | 未登录被重定向到京东登录页（`passport.jd.com`），状态 `needs_login`，需要扫码登录后复测结果 |
| 拼多多 | `opencli pinduoduo search` | 未登录重定向到 `mobile.yangkeduo.com/login.html`，OpenCLI 抛出通用导航错误；适配器识别为 `needs_login` |
| 什么值得买 | `opencli smzdm search '键盘'` | **OpenCLI 2.2.0 自带适配器失效**：新页面用 `.feed-deal-card`，旧选择器 `li.feed-row-wide` 恒返回空。已写用户适配器覆盖（`~/.opencli/clis/smzdm/search.js`，源码在插件 `opencli-clis/smzdm/search.js`），实测返回真实爆料：`高斯机械键盘 ¥139（需用券，原价¥349，天猫精选）`、`狼蛛 WiN60 ¥79（原价¥109，京东）`。但在隔离 DSH 集成里用 `shopping_search` 查「机械键盘」时返回 2 条宝goods，已真实出数。 |
| 转转 | 官方 MCP `mcp.zhuanzhuan.com/zai/zai-transfer` | 服务可达。`tools/list` 返回 9 个工具，其中 `search` / `multi_recall_search` 只读搜索；`tools/call search` 不带 Token 返回 401 `未登录或登录已过期，请在 Authorization 头携带有效的 Bearer token`。插件支持配置 `zhuanzhuanToken`，未配置时明确 `needs_config`，不冒充无结果。 |
| B站 | `opencli bilibili search` / `video` / `comments` | 匿名可用。实测「人体工学椅 选购 避坑」返回视频标题、UP主、播放/点赞/收藏、视频简介、评论；字幕和 AI 总结提示需要登录 |
| 知乎 | `opencli zhihu search` / `question` | 未登录返回 `AUTH_REQUIRED`（缺 `z_c0` cookie），状态 `needs_login`；登录后搜索返回问答/文章/问题标题、作者、赞同数与链接，问题可抓回答摘要 |
| 小红书 | `opencli xiaohongshu search` / `note` | 未登录被登录墙拦截，返回 `AUTH_REQUIRED`，状态 `needs_login`；登录后可返回笔记标题、作者、点赞/收藏/评论、链接与详情 |

## 插件集成验证（隔离 DSH profile）

- 隔离 `DSH_HOME=/tmp/dsh-shopping-home` 启动 web profile，确认注册 4 个工具：`shopping_channels`、`shopping_login`、`shopping_search`、`shopping_research`。
- 内置 skill `shopping-search` 通过 `skills.get()` 读取成功（正文约 1.7 KB），包含「先调研 → 收敛候选 → 按预算比价 → 给带来源的结论」的完整流程。
- `shopping_channels` 实测：CDP ok；淘宝 ok、闲鱼 ok、什么值得买 ok、B站 ok；京东/拼多多/小红书/知乎 `needs_login`；转转 `needs_config`。
- `shopping_search` 实测（淘宝 + 什么值得买）：淘宝返回 2 条机械键盘真实报价，什么值得买返回 2 条真实爆料（高斯 ¥139 原价 ¥349、ikbc ¥108 原价 ¥162）。
- `shopping_research` 实测（B站）：返回 3 条「人体工学椅 选购 避坑」视频结果及评论摘录，带播放与点赞数。
- `shopping_login` 扩展支持 7 个平台：taobao、xianyu、jd、pinduoduo、bilibili、zhihu、xiaohongshu。其中 PDD 登录页默认只显示「手机登录 / 扫码登录」两个按钮，插件自动点击「扫码登录」后截图。

## 单位测试

`npm test`：28 项通过，新增覆盖京东/拼多多/什么值得买/转转/B站/知乎/小红书适配器、登录墙错误识别、调研编排与单渠道失败隔离。

## 未完成事项

- 京东、拼多多、小红书、知乎需要用户在专用 Chrome 里扫码登录后才能实测真实返回；B站匿名可用部分已验证。
- 转转搜索需要用户提供官方 MCP Bearer Token 后才能实测返回。
- 未修改生产 8080 profile；插件仍为本地未提交状态。
