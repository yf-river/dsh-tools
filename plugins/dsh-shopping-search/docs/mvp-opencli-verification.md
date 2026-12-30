# 购物比价插件 MVP：验证记录

日期：2026-12-23。环境：DSH 0.3.0-rc.3（Linux 服务器，Node v24.22.3）+ Mac 上的独立 Chrome 与 OpenCLI。所有检查均为只读命令（`search` / `sku` / `detail` / `item` / `whoami`），没有加购物车、下单、发布或发消息。

## 架构

- 服务器上的 DSH 插件通过 OpenCLI 调淘宝、闲鱼；OpenCLI 设置 `OPENCLI_CDP_ENDPOINT=http://127.0.0.1:9222`，连接回连到服务器的 SSH 反向隧道，实际浏览器是 Mac 上的独立 Chrome 配置目录 `~/.dsh/shopping-browser/profile`。
- Mac 上由两个 LaunchAgent 保活：`com.hyf.dsh-shopping-chrome`（独立 Chrome，CDP 9222）和 `com.hyf.dsh-shopping-cdp-tunnel`（`ssh -R 127.0.0.1:9222:127.0.0.1:9222` 反向隧道）。不操作用户日常 Edge/Chrome，不注入鼠标键盘。
- 插件是唯一对外入口：`shopping_channels`（CDP 与两个站点登录状态）、`shopping_login`（打开登录页并把二维码截图作为图片附件返回）、`shopping_search`（同时查淘宝和闲鱼、归一化 Offer、按规格标注）。
- 登录只保存在 Mac 独立 Chrome 配置目录里；插件不读取、不打印 Cookie，也不把二维码截图写入插件目录或日志。

## 实测结果

| 项目 | 结果 |
| --- | --- |
| 未登录时淘宝/闲鱼搜索 | `ok:false`，`error.code=AUTH_REQUIRED`，退出码 77；插件映射为 `needs_login` |
| 扫码登录后 `whoami` | 淘宝、闲鱼均 `logged_in:true` |
| 淘宝搜索「机械键盘」`--limit 5` | 5 条，含标题、价格（如 ¥219 / ¥251.1）、店铺、销量、链接 |
| 淘宝搜索「显示器」`--sort sale --limit 3` | 3 条 |
| 闲鱼搜索「机械键盘」`--limit 5` | 5 条，含价格、地区、链接；`condition` 常为空，适配器记为 `null`，不猜测成色 |
| 闲鱼带筛选 `--min-price 100 --max-price 300 --province 广东 --limit 5` | 5 条，价格 148/109.88/189/182/158，地区在广州/深圳/东莞 |
| 闲鱼 `item 1035235027539` | 返回标题、价格 ¥55、品牌、分类、地区、卖家、想要/浏览数、状态 |
| 淘宝 `sku 848890288922` | 返回各规格库存与规格名，但 `price` / `sub_price` 为 `null`（见下） |
| 插件 `shopping_channels`（隔离 profile 内启动 DSH 后） | CDP `ok`（Chrome/159.0.8154.113），淘宝 `ok`，闲鱼 `ok` |
| 插件 `shopping_search`（隔离 profile 内启动 DSH 后） | 淘宝 5 条、闲鱼 5 条，全部由真实 OpenCLI 返回 |
| 插件 `shopping_login`（隔离 profile 内启动 DSH 后） | 返回 `{type:'text',text}` + `{type:'image',attachment}`；附件经 DSH 附件服务存为 JPEG（122 KB，2571×1630），测试后已关闭新开的标签页 |
| 重启 Mac 独立 Chrome 后 | 淘宝、闲鱼登录态保持，重新查询仍成功 |
| 单元测试 `node --test test/*.test.mjs` | 16 项通过（价格解析、规格匹配、SKU 空价标记、错误分类、OpenCLI 输出解析、并发编排、单渠道失败隔离） |

## 隔离 profile 的集成方式

没有改动生产 8080 的 `~/.dsh/profiles/web/`。集成测试在临时 `DSH_HOME=/tmp/dsh-shopping-home` 下创建全新的 web profile，把本插件以 `link:` 方式加入该 profile 的依赖和 `dsh.profile.bundles`，用 `dsh/lib/profile-boot.js` 实际启动 profile 后，通过工具注册表拿到注册后的 `shopping_channels`、`shopping_login`、`shopping_search` 并真实调用。测试未启动完整浏览器 UI 会话，也没有让模型通过这些工具发起调用；工具定义、注册、执行和输出渲染均由 DSH 运行时实际加载验证。临时 home 内含测试附件，仅用于验证，不属于交付物。

## 已知限制

- **淘宝 SKU 价格未核实**：对天猫/旗舰店（B 类卖家）商品，OpenCLI 2.2.0 的 `taobao sku` 返回 `price:null`、`sub_price:null`（`taobao detail` 里对应「价格状态：天猫页面价格未核实」）。适配器保留 `null` 并标 `priceUnverified:true`，`shopping_search(verifySku:true)` 会显示「规格价格未能核实」，不会用列表价冒充具体规格价。要拿到确定到手价，需要在商品页人工核对，或后续接入能验证天猫规格价的来源。
- 淘宝搜索列表价是该商品默认展示价，不一定等于所选规格价；销量是页面展示的区间（如「2万+人付款」），不是精确数字。
- 闲鱼为二手/个人卖家，成色字段经常为空；价格是卖家标价，不含真伪、运费和议价结果。
- 淘宝搜索支持 `--sort default|sale|price` 和 `--limit`（最大 40）；价格区间、省份、城市只对闲鱼生效。闲鱼 `--limit` 最大 60。
- OpenCLI 的站点命令共用同一个浏览器标签页，并发调用会互相踩标签；插件内的所有 OpenCLI 调用都走同一个先进先出队列并在调用间留间隔，结果有 10 分钟内存缓存。
- `shopping_search` 中出现风控/验证码、未登录、超时时，对应渠道显示失败状态而另一渠道照常返回；全部渠道失败时也只会看到渠道状态，不会显示成「没有商品」。
- 本阶段只做了淘宝、闲鱼两个渠道；什么值得买、转转、京东、拼多多、价格历史、降价监控和 UI 不在本次范围内。

## 复现命令

```sh
cd /data/ida/dsh-plugin/dsh-tools/plugins/dsh-shopping-search
node --test test/*.test.mjs
# 真实查询（需 Mac 隧道与已登录的专用 Chrome）
OPENCLI_CDP_ENDPOINT=http://127.0.0.1:9222 \
  /root/.local/share/dsh-shopping/opencli/node_modules/.bin/opencli taobao search '机械键盘' --limit 5 -f json
```
