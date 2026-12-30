# 隐藏浏览器与实时页面预览验证记录（2026-12-23，第二版：静默 + 登录页查看器）

## 旧实现的问题与根因

- 旧版 `hidden-watch.mjs` 每 400ms 调用 `Browser.setWindowBounds(minimized)`，插件每个工具执行前后也调用 `ensureHidden()`；而新建标签使用 `/json/new`，Chrome 会恢复窗口并短暂激活，随后又被最小化，形成弹出/缩小动画并抢焦点。
- 旧版 `shopping_login` 返回截图后立即结束预览，HUD 随 `running=false` 收起，用户无法再点开登录页扫码。

## 新实现

- `mac/start-hidden-chrome.sh` 用 `open -gj -na` 后台启动 Chrome，随后 `mac/minimize-once.mjs` 只做一次最小化；没有轮询 watcher。
- `lib/mac-browser.mjs` 的 `createBackgroundTab()` 用浏览器级 CDP `Target.createTarget({ background: true })` 创建登录页和工作标签，不使用 `/json/new`。`ensureHidden`/`pickWindowState` 已删除。
- `lib/live-view.mjs` 新增 `holdLogin`/`listLoginTabs`/`capturePlatform`/`releaseLogin`；`index.js` 新增 `GET /live/status`、`GET /live/frame?platform=`、`POST /live/login/release`。
- `client.js` 新增带角标的空闲浮标、登录托盘、实时登录页查看器（100%–300% 缩放、点击 1×/2.5×、放大后可拖动）、已扫码/移除/收起；删除所有 `focus()` 调用与脉动动画。

## Mac 验证

- LaunchAgent `com.hyf.dsh-shopping-chrome` `state = running`，无 `hidden-watch` 进程，无 `hidden-watch.mjs` 文件。
- CoreGraphics 采样（`/tmp/cgwin` Swift 工具）：Chrome 启动完成即 `onscreen=0`，`front=Microsoft Edge`。
- 最小化状态下（无任何外部最小化调用）：`createBackgroundTab` → `openLoginPage` → 真实 `shopping_search(smzdm)` → `shopping_login(zhihu)`，全程 `Browser.getWindowBounds.windowState` 始终为 `minimized`，没有恢复正常状态；采样结果 `onscreen=0 front=Microsoft Edge`。
- 登录页截图为有效 PNG（约 58 KB）；后台状态服务返回 `loginTabs`，抓帧返回有效 JPEG（`ff d8`，46 KB）。

## 隔离 DSH HUD 验证（18097，Playwright）

- 空闲无登录：仅 44×44 浮标，无预览图。
- 注入 4 个待扫码登录页：浮标显示红色角标 4，`aria-label` 含等待数量；点击打开登录托盘列出 4 个平台。
- 打开京东查看器：头部显示平台名、「Waiting for scan」、页面标题与域名；图像持续刷新（每 1.2s）且状态轮询 `running:false` 时面板保持打开。
- 缩放：`+` 依次 150%、200%；「Fit」回到 100%；点击画面切到 250%，再次点击回到 100%；放大后 stage 可滚动（`scrollWidth` 3750? → 实际 1137/1516/1895 对比 `clientWidth` 758），新帧到达后保持面板打开。
- Esc 退回带角标的浮标（badge=4），已打开的登录会话不丢失。
- 任务运行期间打开任务面板，顶部出现 4 个登录平台切换按钮；切到知乎查看器后任务结束，查看器保持打开。
- 已扫码：POST release 失败（返回 ok:false）显示「Could not dismiss right now」并保留面板；返回 NO_LOGIN_TAB 显示对应提示；成功时面板关闭、角标从 4 变 3、对应平台从托盘消失。
- 登录页消失：显示「Login page closed」和「Remove」按钮。
- 焦点/动画：切换缩略图、展开、收起、任务结束、空闲状态全程无运行中动画（`document.getAnimations().length === 0`），无任何主动 `focus()`；布局 1440×900 与 390×844 均无横向溢出，除主动注入的 404 均无 console error。

## 真实链路（隔离进程内调用插件注册工具 + 真实 Mac Chrome）

- `shopping_login(jd)` → `/live/status` 返回 `loginTabs: [{platform:'jd',...}]` → `/live/frame?platform=jd` 返回 200、`passport.jd.com`、46 KB JPEG（`ff d8`）→ `POST /login/release {platform:'jd'}` 返回 200、`loginTabs: []`。
- `npm test`：50 项全部通过（含登录会话 TTL、目标消失、404、release 校验、路由 owner 权限等新增用例）。
