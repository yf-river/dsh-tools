# dsh-shopping-search

给 DSH 的只读购物调研与购买搜索插件：先在 B站、小红书、知乎调研真实评测和避坑内容，确定候选型号后，到淘宝、闲鱼、拼多多、什么值得买、转转搜索比价；内置 Steam 游戏索引手册，可按中英文名、别名或 AppID 查游戏是否存在、上架信息与参考价，名称不准确时给出纠正建议。所有平台访问通过 [OpenCLI](https://www.npmjs.com/package/@jackwener/opencli)（转转走官方 MCP），浏览器是一台 Mac 上独立 Chrome 配置目录的 Chrome，经 SSH 反向隧道连到服务器的 CDP 端口。

## 工具

| 工具 | 作用 |
| --- | --- |
| `shopping_channels` | 查看 CDP 隧道、各电商和调研渠道是否 ok / needs_login / needs_config |
| `shopping_login` | 在 Mac 专用 Chrome 打开指定平台登录页，把二维码截图作为图片附件返回给用户扫码；只读，不保存账号密码 |
| `shopping_research` | 只读调研：B站、小红书、知乎按关键词搜索内容，可抓取前几条的简介、高赞评论或知乎回答摘要 |
| `shopping_search` | 只读比价：淘宝、闲鱼、拼多多、什么值得买、转转按关键词查询并归一化 Offer |
| `shopping_game_index` | 只读 Steam 游戏索引手册：按中文名/英文名/别名/AppID 查是否在 PC Steam 上架、分类、参考价；名称有误时给出纠正建议；不填 query 列出全部条目 |
| `shopping_video` | 只读获取 B站视频的文字素材：支持 BV 号、bilibili.com 链接和 b23.tv 短链；优先站方字幕（需在专用 Chrome 登录 B 站），拿不到时下载音轨用本机 SenseVoice 转写，返回标题/作者/时长/带时间戳文字稿，按 BV 缓存 |
| `shopping_cua` | Mac Computer Use 只读通道：经本机 CUA 网关（默认 `http://127.0.0.1:18080/mcp`）列出工具、取 API 参考、或运行 `cua_run_code`；OpenCLI 超时/被风控/需要看页面时兜底，截图自动转成附件返回 |

插件同时注册了一个内置 skill `shopping-search`，告诉 Agent 完整闭环：澄清需求 → **B站优先调研**（用「品类 + 推荐」搜视频，读简介、高赞评论和文字稿）→ 收敛候选型号 → 按预算比价 → 给出带来源和取舍的结论。

### Steam 游戏索引手册

插件内置 `data/game-index.json`（结构化条目，含中文官方名、英文名、别名、Steam AppID、是否 PC Windows 可用、发售状态与日期、中国区人民币参考价快照、备注），通过 `lib/game-index.mjs` 查询。目前覆盖 3 个分类、16 个条目（三位一体 6 代为同系列独立条目）：

- **双人解密**：麻布仔大冒险（Sackboy: A Big Adventure，1599660）、泡姆泡姆（POPUCOM，2543180）、毛线小精灵 2（Unravel Two，1225570）、超级兔子人（Super Bunny Man，673750）、负鼠闹翻天（Pizza Possum，1951230）、三位一体 1–6（Trine Enchanted Edition 35700 / Trine 2 35720 / Trine 3 319910 / Trine 4 690640 / Trine 5 1436700 / Trine 6 2932260）。
- **开放世界打怪**：植物大战僵尸：和睦小镇保卫战（1262240）、我的世界：地下城（Minecraft Dungeons，1672970）、失落城堡 2（Lost Castle 2，2445690）。
- **肉鸽**：土豆兄弟（Brotato，1942280）、恶果之地（Juicy Realm，732370）。

查询规则：精确匹配中文官方名、英文名或别名优先；否则做子串匹配（「三位一体」会返回全系列）；再否则按编辑距离给出最相近的建议条目。名称纠错示例：用户说「负鼠大作战」会匹配到官方中文名「负鼠闹翻天」；说「多汁领域」或「恶果之地」都会匹配到 Juicy Realm（Steam 中国区商店当前显示「多汁领域」）。遇到网络上翻译不一致的名称，回答时给出 Steam 官方名或通行译名并说明差异，不要直接说「没有这款游戏」。

手册里的价格是 2026-12-23 中国区快照（含当时促销），只作速查；查实时价先用手册拿到 AppID，再调用 `mcp__steam_low_price__get_game_price({ appid, country: 'CN', lang: 'zh' })`（第三方 MCP 个别条目可能缓存稍旧，如土豆兄弟，重要报价用 Steam 官方 `https://store.steampowered.com/api/appdetails?appids=<id>&cc=CN` 复核）。

维护方式：编辑 `data/game-index.json` 后 `npm test` 会自动校验字段完整性和 Steam 链接格式；无需重启即可被新查询读到（模块加载时读取一次，若 DSH 进程常驻则重启生效）。

### 隐藏浏览器与实时页面预览

- **完全不显示窗口**：Mac 专用 Chrome 由 `com.hyf.dsh-shopping-chrome` 经 `mac/start-hidden-chrome.sh` 用 `open -gj -na` 在后台启动；启动后由 `mac/minimize-once.mjs` 只做一次最小化，之后不再轮询或改动窗口状态。插件创建登录页和工作标签全部通过 CDP `Target.createTarget({ background: true })` 后台建标签（`lib/mac-browser.mjs` 的 `createBackgroundTab()`），OpenCLI 固定操作一个工作标签，不会激活窗口、不触发系统动画、不改变前台应用。
- **登录页持续可看**：`shopping_login` 打开的登录页在任务返回后仍登记在内存中的待扫码列表（`lib/live-view.mjs` 的 `holdLogin`，默认保留 15 分钟，可由配置 `loginHoldMs` 调整）。HUD 空闲浮标会显示待扫码数量角标；点击浮标列出各平台，选中后持续实时显示该登录页，并提供适应窗口、放大/缩小（100%–300%）、点击画面在 1× 与 2.5× 间切换、放大后可拖动平移，方便手机扫描二维码。
- **收起与已扫码**：查看器里的「已扫码」只调用 `POST /plugin/dsh-shopping-search/live/login/release` 把该平台移出待扫码列表并关闭预览，不代表已验证登录；登录是否成功以 `shopping_channels` 为准。查看器的「收起」和 Esc 只关闭面板，仍有角标可再次打开。
- **无自动焦点和动画**：HUD 不调用 `focus()`，不自动展开面板，不使用循环动画；任务开始、结束只切换浮标/缩略图，不会把焦点从聊天输入框移走。

| 组件 | 位置 | 说明 |
| --- | --- | --- |
| 隐藏启动 | `mac/start-hidden-chrome.sh`、`mac/minimize-once.mjs` | 部署到 Mac `~/.dsh/shopping-browser/`，由 LaunchAgent 调用 |
| 后台标签与清理 | `lib/mac-browser.mjs` | `createBackgroundTab`、`ensureWorkerTab`、`openLoginPage`、`loginTabPlatform` |
| 实时预览与登录会话 | `lib/live-view.mjs` | `createLiveView`：当前任务抓帧、`holdLogin`、`listLoginTabs`、`capturePlatform`、`releaseLogin` |
| HTTP 路由 | `index.js` | `GET /live/status`、`GET /live/frame`、`GET /live/frame?platform=<id>`、`POST /live/login/release`（均仅 owner、`Cache-Control: no-store`） |
| Web 客户端浮窗 | `client.js` | `shell.overlay` slot：空闲浮标（带待扫码角标）/ 登录托盘 / 运行缩略图 / 任务面板 / 登录页查看器 |

预览只在工具运行期间抓取当前被操作的页面，以及用户正在查看的登录页；最小化/后台状态下由 CDP `Page.captureScreenshot` 提供 JPEG 帧。当前只读工具不发送鼠标输入，因此预览显示真实页面与静态状态点。

## 各渠道说明

| 渠道 | 适配器 | 数据 | 登录 | 备注 |
| --- | --- | --- | --- | --- |
| 淘宝 | OpenCLI `taobao` | 全新 | 已登录 | 天猫/B 店 SKU 规格价可能未核实，保留 `null` 不伪造 |
| 闲鱼 | OpenCLI `xianyu` | 二手 | 已登录 | 支持价格区间、省市筛选；成色常为空记为 `null` |
| 拼多多 | OpenCLI `pinduoduo search` | 全新 | 需登录 | H5 首屏，limit 最大 20；价格取页面展示价（可能是券后价） |
| 什么值得买 | OpenCLI `smzdm search` | 好价爆料 | 当前可用 | 只看爆料价，可能是需用券/限时价，不是实时全站最低价。OpenCLI 2.2.0 自带适配器已不适配 2026-12 新版卡片布局，插件附带修复版 `opencli-clis/smzdm/search.js` |
| 转转 | 官方 MCP `mcp.zhuanzhuan.com/zai/zai-transfer` | 二手 | 需 Bearer Token | 未配置 `zhuanzhuanToken` 时明确报 `needs_config`；配置后只调用只读 `search` |
| B站 | OpenCLI `bilibili` | 视频调研 | 匿名可搜索/看详情/评论 | 字幕、AI 总结需要登录；当前获取搜索、视频详情、评论 |
| 知乎 | OpenCLI `zhihu` | 问答/文章调研 | 需登录 | 搜索 + 问题回答摘要 |
| 小红书 | OpenCLI `xiaohongshu` | 笔记调研 | 需登录 | 搜索 + 笔记详情 |

频道状态：`ok`、`empty`、`needs_login`、`needs_config`、`blocked`、`rate_limited`、`unreachable`、`timeout`、`unconfigured`、`error`。单渠道失败不影响其他渠道，失败原因会列在输出里，不会当成没货。

## 只读边界

插件只调用：淘宝/闲鱼的 `search`、`sku`、`detail`、`item`、`whoami`，拼多多的 `search`，什么值得买的 `search`，B站的 `search`、`video`、`comments`，知乎的 `search`、`question`、`whoami`，小红书的 `search`、`note`，以及转转官方 MCP 的 `search`。不加入购物车、不下单、不发布、不评论、不发消息。

## 环境要求与配置

- DSH 运行在 Linux 服务器，Node.js ≥ 20；服务器装 OpenCLI（默认 `/root/.local/share/dsh-shopping/opencli/node_modules/.bin/opencli`，由 `opencliBin` 覆盖）。
- Mac 上独立 Chrome 配置目录启动并带 `--remote-debugging-port=9222`，经 SSH 反向隧道映射到服务器 `127.0.0.1:9222`。账号登录态保存在 Mac 的独立 Chrome 配置目录中，插件不保存 Cookie、密码或截图。
- 什么值得买的修复版适配器：把 `opencli-clis/smzdm/search.js` 放到 OpenCLI 用户适配器目录 `~/.opencli/clis/smzdm/search.js`（本机已放置）。该目录会覆盖 OpenCLI 内置的同名适配器。
- 转转 Token：在 [open.zhuanzhuan.com/mcp](https://open.zhuanzhuan.com/mcp) 登录后获取，填到插件配置 `zhuanzhuanToken`（或环境变量 `ZHUANZHUAN_MCP_TOKEN`）。不填则状态明确为 `needs_config`。

| 配置字段 | 默认值 | 说明 |
| --- | --- | --- |
| `opencliBin` | `/root/.local/share/dsh-shopping/opencli/node_modules/.bin/opencli` | OpenCLI 可执行文件 |
| `cdpEndpoint` | `http://127.0.0.1:9222` | 专用 Chrome 的 CDP 地址 |
| `platforms` | `['taobao','xianyu','pinduoduo','smzdm','zhuanzhuan']` | 默认比价渠道 |
| `researchPlatforms` | `['bilibili','xiaohongshu','zhihu']` | 默认调研渠道 |
| `zhuanzhuanToken` | 空 | 转转官方 MCP Token（可选） |
| `requestTimeoutMs` | `60000` | 单次 OpenCLI 调用超时 |
| `minIntervalMs` | `1500` | 相邻 OpenCLI 调用最小间隔 |
| `cacheTtlMs` | `600000` | 成功结果进程内缓存时长 |
| `loginWaitMs` | `7000` | 打开登录页后等待渲染的时间 |
| `loginHoldMs` | `900000` | 登录页在待扫码列表中的保留时长 |
| `videoTranscribeScript` | `/data/ida/tools/asr/transcribe.mjs` | 无站方字幕时的本机 SenseVoice 转写脚本 |
| `videoAsrThreads` | `16` | 转写线程数 |
| `cuaEndpoint` | `http://127.0.0.1:18080/mcp` | Mac CUA 网关（Mac Remote 的最小 CUA 方案）地址 |

## 已知限制

- **淘宝 SKU 价格可能未核实**：OpenCLI 2.2.0 对天猫/B 店商品返回 `price:null`，插件标记 `priceUnverified` / `variants[].priceUnverified`，不会拿列表价冒充规格价。
- 淘宝/拼多多列表价是搜索页展示价（拼多多可能是券后价或促销价），不是结算价；下单前以商品页为准。
- 什么值得买返回的是爆料好价，带「需用券」「原价」「标签」等提示，不是全站实时最低价，也不代表当前一定可买。
- 闲鱼/转转是二手价，成色、验机报告、卖家信用需另行判断。
- 所有 OpenCLI 调用共用同一个浏览器标签页，插件内全局串行排队并限速；结果有 10 分钟内存缓存。调研内容为平台公开内容摘录，未做事实核验，需交叉比对多个来源。
- **Computer Use 兜底**：`shopping_cua` 通过本机 Mac CUA 网关操作 Mac 桌面应用，仅在 OpenCLI 失败、被风控或需要查看真实页面时使用；它只做调研相关只读动作（截图、读窗口文本、读页面），截图作为附件返回，不保存到浏览器配置。CUA 网关不可达时会明确报错，不影响其他渠道。
- **B 站字幕依赖登录**：站方字幕/AI 总结只在专用 Chrome 已登录 B 站时可用；`shopping_channels` 会显示是否已登录。匿名时字幕接口返回空，`shopping_video` 自动退回本机 SenseVoice 转写（约 17 倍实时）。

## 开发与测试

```sh
npm test
```

单元测试不访问网络：覆盖各渠道字段归一化、错误分类、单渠道失败隔离、调研编排与回答/评论摘要整理，以及实时预览的目标选择、状态生命周期、路由鉴权、隐藏窗口与登录标签判定。真实环境验证记录见 [docs/mvp-opencli-verification.md](docs/mvp-opencli-verification.md) 与 [docs/hidden-hud-verification.md](docs/hidden-hud-verification.md)。