/** Shopping comparison plugin: read-only Taobao/Xianyu search through OpenCLI on a dedicated Mac Chrome. */
import { normalizeConfig } from './lib/config.mjs'
import { createOpenCli } from './lib/opencli.mjs'
import { cdpStatus, openLoginPage } from './lib/mac-browser.mjs'
import { createLiveView } from './lib/live-view.mjs'
import { taobao } from './lib/adapters/taobao.mjs'
import { xianyu } from './lib/adapters/xianyu.mjs'
import { pinduoduo } from './lib/adapters/pinduoduo.mjs'
import { smzdm } from './lib/adapters/smzdm.mjs'
import { zhuanzhuan } from './lib/adapters/zhuanzhuan.mjs'
import { bilibili } from './lib/adapters/bilibili.mjs'
import { zhihu } from './lib/adapters/zhihu.mjs'
import { xiaohongshu } from './lib/adapters/xiaohongshu.mjs'
import { compareOffers } from './lib/compare.mjs'
import { researchTopic } from './lib/research.mjs'
import { findGames, listGames, getGame, GAME_INDEX } from './lib/game-index.mjs'
import { resolveBvid, fetchVideoMeta, fetchPublicSubtitle, downloadAudio, transcribeAudio, compactTranscript, formatSubtitleRows } from './lib/video.mjs'
import { callCuaTool, cuaStatus, cuaRunCode, cuaApiReference } from './lib/cua.mjs'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'


export const name = 'dsh-shopping-search'
export const inject = ['tools']

const ADAPTERS = { taobao, xianyu, pinduoduo, smzdm, zhuanzhuan }
const RESEARCH = { bilibili, zhihu, xiaohongshu }
const LOGIN_URLS = {
  taobao: 'https://login.taobao.com/member/login.jhtml', xianyu: 'https://www.goofish.com/login',
  pinduoduo: 'https://mobile.yangkeduo.com/login.html',
  bilibili: 'https://passport.bilibili.com/login', zhihu: 'https://www.zhihu.com/signin', xiaohongshu: 'https://www.xiaohongshu.com/explore',
}
const LABELS = { ...Object.fromEntries(Object.values(ADAPTERS).map((a) => [a.id, a.label])), ...Object.fromEntries(Object.values(RESEARCH).map((a) => [a.id, a.label])) }

const SHOPPING_TOOL = 'shopping-search'
const SHOPPING_SKILL = /shopping-search/
const SHOPPING_TEXT = /(买|推荐|比价|调研|帮挑|预算|淘宝|闲鱼|拼多多|什么值得买|转转|漫步者|高斯|绿联|装机|DIY|外设|音箱|键盘|商城|购物)/i

function shoppingContextOf(session) {
  if (!session) return false
  const preset = session.header?.agentPreset
  if (typeof preset === 'string' && SHOPPING_SKILL.test(preset)) return true
  const events = typeof session.snapshotEvents === 'function' ? session.snapshotEvents() : undefined
  if (!Array.isArray(events)) return false
  return events.some((event) => {
    if (!event || typeof event !== 'object') return false
    if (event.type === 'tool/call' && typeof event.data?.name === 'string' && event.data.name.startsWith('shopping_')) return true
    if (event.type !== 'user/message') return false
    const data = event.data
    if (data?.source?.kind !== 'user') return false
    const content = data?.content
    if (!Array.isArray(content)) return false
    return content.some((block) => block?.type === 'text' && typeof block.text === 'string' && SHOPPING_TEXT.test(block.text))
  })
}

/** Register one shopping tool set against a scoped tool service. */
export function registerShoppingTools(tools, definitions) {
  if (!tools || typeof tools.register !== 'function') return () => {}
  const disposers = definitions.map((definition) => tools.register(definition)).filter((dispose) => typeof dispose === 'function')
  return () => { for (const dispose of disposers.reverse()) dispose() }
}

/** Attach shopping tools to existing and newly created agents in a shopping context. */
export function mountShoppingTools(ctx, definitions) {
  const enabled = new Set()
  const enabledSessions = new Set()
  const attach = (agent) => {
    const id = agent?.id
    if (!id || enabled.has(id)) return
    if (!enabledSessions.has(id) && !shoppingContextOf(agent?.session)) return
    if (!agent.ctx?.tools || typeof agent.ctx.tools.register !== 'function') return
    enabled.add(id)
    const dispose = registerShoppingTools(agent.ctx.tools, definitions)
    if (typeof agent.ctx.effect === 'function') agent.ctx.effect(() => () => { enabled.delete(id); dispose() }, 'dsh-shopping-search: scoped tools')
  }
  const agents = typeof ctx.get === 'function' ? ctx.get('agents') : ctx.agents
  for (const agent of agents?.list?.() ?? []) attach(agent)
  if (ctx.tools && typeof ctx.tools.register === 'function' && typeof agents?.list !== 'function') registerShoppingTools(ctx.tools, definitions)
  const disposeCreated = typeof ctx.on === 'function'
    ? ctx.on('agent/created', ({ agent }) => { attach(agent) }, { global: true })
    : () => {}
  const disposeSessionEvent = typeof ctx.on === 'function'
    ? ctx.on('session/event', (session, event) => {
      if (event?.type === 'agent-preset/selected' && typeof event.data?.agentPreset === 'string' && SHOPPING_SKILL.test(event.data.agentPreset)) enabledSessions.add(session?.id)
      else if (event?.type === 'user/message' && shoppingContextOf({ snapshotEvents: () => [event] })) enabledSessions.add(session?.id)
      else return
      const agent = (typeof ctx.get === 'function' ? ctx.get('agents') : ctx.agents)?.get?.(session?.id)
      if (agent) attach(agent)
    }, { global: true })
    : () => {}
  return { attach, enable: (id) => enabledSessions.add(id), dispose: () => { disposeCreated(); disposeSessionEvent() } }
}


const readText = (file) => readFileSync(file, 'utf8')
const cacheReady = (transcriptFile, metaFile) => {
  try { return readFileSync(transcriptFile, 'utf8').trim().length > 0 && readFileSync(metaFile, 'utf8').trim().length > 0 } catch (error) { if (error.code === 'ENOENT') return false; throw error }
}
function fsWrite(dir, transcriptFile, transcript, metaFile, metaJson) {
  mkdirSync(dir, { recursive: true })
  writeFileSync(transcriptFile, transcript)
  writeFileSync(metaFile, metaJson)
}

const textOutput = {
  schema: { type: 'object', additionalProperties: true, properties: { text: { type: 'string' } }, required: ['text'] },
  render: (_args, value) => [{ type: 'text', text: String(value?.text ?? '') }],
}

function formatOffers(result) {
  const lines = []
  for (const [platform, rows] of Object.entries(result.byPlatform)) {
    const label = ADAPTERS[platform]?.label ?? platform
    if (!rows?.length) { lines.push(`${label}：无结果`); continue }
    lines.push(`${label}（${rows.length} 条）`)
    rows.forEach((offer, index) => {
      const price = offer.priceUnverified ? '价格未核实' : offer.price != null ? `¥${offer.price}` : '价格未知'
      const specTag = offer.specStatus === 'variant_matched' ? '规格命中' : offer.specStatus === 'title_match' ? '标题含规格词' : offer.specStatus === 'spec_not_found' ? '未找到匹配规格' : offer.specStatus === 'spec_unverified' ? '规格待核对' : null
      const priceText = offer.originalPrice != null && offer.price != null && offer.originalPrice > offer.price ? `${price}（原价 ¥${offer.originalPrice}）` : price
      const bits = [priceText, offer.shop, offer.sales, offer.condition, offer.location, offer.tags, specTag].filter(Boolean).join(' · ')
      lines.push(`  ${index + 1}. ${offer.title.slice(0, 46)} — ${bits} — ${offer.url}`)
      if (offer.variants?.length) {
        const priced = offer.variants.filter((variant) => variant.price != null)
        if (priced.length) {
          const lowest = priced.reduce((min, variant) => variant.price < min.price ? variant : min, priced[0])
          lines.push(`     ↳ 匹配规格 ${offer.variantsTotal ?? offer.variants.length} 个，可见规格价最低 ¥${lowest.price}（${lowest.spec ?? '未命名'}）`)
        } else {
          lines.push(`     ↳ 匹配规格 ${offer.variantsTotal ?? offer.variants.length} 个，但规格价格未能核实，需到商品页确认`)
        }
      } else if (offer.specStatus === 'spec_not_found') {
        lines.push('     ↳ 未找到匹配规格，需到商品页核对')
      } else if (offer.specStatus === 'spec_unverified') {
        lines.push('     ↳ 标题未含所需规格词，需到商品页核对')
      }
      if (offer.skuStatus && offer.skuStatus !== 'ok') lines.push(`     ↳ 规格核实失败：${offer.skuStatus}`)
      if (offer.priceUnverified) lines.push('     （该平台列表价为未验证锚点，需到商品页核对具体规格价）')
    })
  }
  return lines.join('\n')
}

export function apply(ctx, rawConfig = {}) {
  const config = normalizeConfig(rawConfig)
  const opencli = createOpenCli(config)
  const liveView = createLiveView({ cdpEndpoint: config.cdpEndpoint, holdMs: config.loginHoldMs })
  const definitions = []
  const register = (definition) => { definitions.push(definition) }

  register({
    name: 'shopping_channels',
    description: '查看购物比价与调研渠道状态：Mac 专用 Chrome CDP 是否可达，淘宝/闲鱼/拼多多/什么值得买/转转/ B站/知乎/小红书是否可用或需要登录。只读。',
    parameters: { type: 'object', properties: {} },
    output: textOutput,
    async execute() {
      try {
      const cdp = await cdpStatus(config.cdpEndpoint)
      const lines = [`Mac Chrome CDP：${cdp.status}${cdp.browser ? `（${cdp.browser}）` : ''}${cdp.message ? ` ${cdp.message}` : ''}`]
      const cua = await cuaStatus(config.cuaEndpoint, { timeoutMs: 6000 })
      lines.push(`Mac Computer Use：${cua.ok ? `可用（${cua.server}）` : `不可用（${cua.message}）`}`)
      const all = { ...ADAPTERS, ...RESEARCH }
      for (const platform of [...config.platforms, ...config.researchPlatforms.filter((p) => !config.platforms.includes(p))]) {
        const adapter = all[platform]
        if (!adapter) { lines.push(`${platform}：unknown platform`); continue }
        if (cdp.status !== 'ok') { lines.push(`${adapter.label}：unreachable（CDP 不可达）`); continue }
        const status = await adapter.status(opencli, config)
        lines.push(`${adapter.label}：${status.status}${status.message ? `（${status.message}）` : ''}`)
      }
      return { text: lines.join('\n') }
      } finally {}
    },
  })

  register({
    name: 'shopping_login',
    description: '在 Mac 专用 Chrome 打开指定平台的登录页，并把二维码截图返回给用户扫码。只读动作，不保存账号密码。',
    parameters: {
      type: 'object',
      properties: { platform: { type: 'string', enum: Object.keys(LOGIN_URLS), description: '平台：taobao 或 xianyu' } },
      required: ['platform'],
    },
    output: {
      schema: { type: 'object', additionalProperties: true, properties: { text: { type: 'string' }, image: { type: 'string' } } },
      render: (_args, value) => {
        const blocks = [{ type: 'text', text: String(value?.text ?? '') }]
        if (value?.attachment) blocks.push({ type: 'image', attachment: value.attachment })
        return blocks
      },
    },
    async execute(args) {
      const platform = String(args?.platform ?? '')
      const url = LOGIN_URLS[platform]
      if (!url) return { text: `不支持的平台：${platform}（可选：${Object.keys(LOGIN_URLS).join('、')}）` }
      const liveToken = liveView.begin({ tool: 'login', query: platform })
      try {
        const clickText = platform === 'pinduoduo' ? '扫码登录' : platform === 'xiaohongshu' ? '登录' : ''
        const shot = await openLoginPage(config.cdpEndpoint, url, { settleMs: config.loginWaitMs, clickText, onTargetReady: (id) => liveView.setTarget(id) })
        liveView.holdLogin(platform, shot.targetId, { label: LABELS[platform] ?? platform, title: shot.title })
        const text = `已在 Mac 专用 Chrome 打开 ${LABELS[platform] ?? platform} 登录页（${shot.title || url}），请用手机 App 扫码。扫码完成后调用 shopping_channels 确认状态。`
        const attachments = typeof ctx.get === 'function' ? ctx.get('attachments') : undefined
        if (attachments && typeof attachments.saveImage === 'function') {
          const attachment = await attachments.saveImage({ data: new Uint8Array(shot.png), mediaType: 'image/png', name: `${platform}-login.png` })
          return { text, attachment }
        }
        return { text: `${text}\n截图已生成但当前环境缺少附件存储，无法内嵌返回（${shot.png.length} bytes）。` }
      } catch (error) {
        return { text: `打开登录页失败：${String(error?.message ?? error).slice(0, 200)}` }
      } finally {
        liveView.end(liveToken)
      }
    },
  })

  register({
    name: 'shopping_cua',
    description: 'Mac Computer Use 只读通道：通过本机 Mac CUA 网关（默认 http://127.0.0.1:18080/mcp）观察或操作 Mac 上的桌面应用与浏览器窗口，用于 OpenCLI 失败或被风控时的兜底，例如小红书搜索超时后用浏览器窗口读页面、查看登录弹窗、核对商品页截图。支持 action=list（列出可用 CUA 工具）、action=api（取 CUA API 参考）、action=run（在 Mac 上运行一段使用全局 cua 对象的 TypeScript 程序，可截图 inspect(shot) 或读取窗口文本）。只做购物调研相关操作，不修改账号设置、不下单、不付款。',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'api', 'run'], description: 'list 列出工具；api 取 cua API 参考；run 运行 cua_run_code' },
        code: { type: 'string', description: 'action=run 时的 TypeScript 程序，可使用全局 cua 对象，如 cua.getApp(...)、app.getWindows()、window.getScreenshot()、inspect(...)' },
        description: { type: 'string', description: 'action=run 时的任务简述' },
        timeoutMs: { type: 'number', description: '可选：本次调用超时毫秒，默认 180000' },
      },
      required: ['action'],
    },
    output: {
      schema: { type: 'object', additionalProperties: true, properties: { text: { type: 'string' } } },
      render: (_args, value) => {
        const blocks = [{ type: 'text', text: String(value?.text ?? '') }]
        for (const attachment of Array.isArray(value?.attachments) ? value.attachments : []) blocks.push({ type: 'image', attachment })
        return blocks
      },
    },
    async execute(args, exec) {
      const action = String(args?.action ?? '')
      const endpoint = config.cuaEndpoint
      const timeoutMs = Number.isFinite(Number(args?.timeoutMs)) ? Math.max(5000, Math.min(Number(args.timeoutMs), 590000)) : 180000
      try {
        if (action === 'list') {
          const status = await cuaStatus(endpoint, { timeoutMs: 10000 })
          if (!status.ok) return { text: `Mac CUA 网关不可达（${endpoint}）：${status.message}` }
          const list = await callCuaTool('cua_get_api_reference', {}, { endpoint, timeoutMs: 15000 })
          const names = status.tools.join('、') || '（未列出）'
          return { text: `Mac CUA 网关可用（${status.server}）；工具：${names}${list.blocks.some((b) => b.type === 'text') ? '\napi_ref 可用' : ''}` }
        }
        if (action === 'api') {
          const result = await cuaApiReference({ endpoint, timeoutMs: 30000 })
          return { text: result.blocks.filter((b) => b.type === 'text').map((b) => b.text).join('\n').slice(0, 60000) || '无内容' }
        }
        if (action === 'run') {
          const code = String(args?.code ?? '').trim()
          if (!code) return { text: 'action=run 需要 code' }
          const result = await cuaRunCode({ code, description: String(args?.description ?? 'shopping research'), endpoint, timeoutMs, signal: exec?.signal })
          const texts = result.blocks.filter((b) => b.type === 'text').map((b) => b.text)
          const images = result.blocks.filter((b) => b.type === 'image')
          const attachments = []
          const attachmentsStore = typeof ctx.get === 'function' ? ctx.get('attachments') : undefined
          if (images.length && attachmentsStore && typeof attachmentsStore.saveImage === 'function') {
            for (const [index, image] of images.entries()) {
              try {
                const bytes = Buffer.from(image.data, 'base64')
                const mediaType = image.mimeType || 'image/png'
                const extension = mediaType === 'image/webp' ? 'webp' : mediaType === 'image/jpeg' ? 'jpg' : 'png'
                const ref = await attachmentsStore.saveImage({ data: new Uint8Array(bytes), mediaType, name: `cua-${Date.now()}-${index + 1}.${extension}` })
                attachments.push(ref)
              } catch (error) { texts.push(`[截图保存失败：${String(error?.message ?? error).slice(0, 120)}]`) }
            }
          } else if (images.length) texts.push(`[返回了 ${images.length} 张截图，但当前环境无法保存附件]`)
          const footer = result.isError ? '（CUA 返回错误）' : ''
          return { text: (texts.join('\n').trim() || '（无文本输出）') + footer, attachments }
        }
        return { text: `不支持的 action：${action}（可选 list、api、run）` }
      } catch (error) {
        return { text: `shopping_cua ${action} 失败：${String(error?.message ?? error).slice(0, 300)}` }
      }
    },
  })

  register({
    name: 'shopping_game_index',
    description: '只读 Steam 游戏索引手册：按中文名、英文名或别名查游戏是否在 PC Steam 上架、Steam AppID、分类、官方名与参考价（中国区人民币快照），名称不准确时给出纠正建议；也可列出全部条目。查实时价格时拿到 AppID 后再调用 mcp__steam_low_price__get_game_price。',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '游戏名称、别名或 Steam AppID；不填则列出全部手册条目' },
        category: { type: 'string', enum: ['coop-puzzle', 'open-world-action', 'roguelike'], description: '可选：按分类筛选（双人解密、开放世界打怪、肉鸽）' },
      },
    },
    output: textOutput,
    async execute(args) {
      const query = String(args?.query ?? '').trim()
      const category = args?.category || undefined
      const categoryName = (id) => GAME_INDEX.categories.find((c) => c.id === id)?.name ?? id
      const formatEntry = (entry) => {
        const price = entry.price ? `¥${entry.price.current}${entry.price.original > entry.price.current ? `（原价 ¥${entry.price.original}，-${entry.price.discountPct}%）` : ''}` : '暂无定价'
        const state = entry.steam.status === 'released' ? '已发售' : '即将发售'
        return `- ${entry.canonicalName}（${entry.englishName}）｜AppID ${entry.steam.appid}｜${categoryName(entry.category)}｜Steam PC ${entry.steam.exists ? '有' : '无'}｜${state} ${entry.steam.releaseDate}｜参考价 ${price}｜${entry.steam.url}${entry.note ? `\n  备注：${entry.note}` : ''}`
      }
      if (!query) {
        const { entries, categories } = listGames({ category })
        const lines = [`Steam 游戏索引手册（更新 ${GAME_INDEX.updatedAt}，${GAME_INDEX.region} 区，${GAME_INDEX.priceNote}）`]
        for (const cat of categories) {
          const rows = entries.filter((e) => e.category === cat.id)
          if (!rows.length) continue
          lines.push(`【${cat.name}】`)
          for (const entry of rows) lines.push(formatEntry(entry))
        }
        return { text: lines.join('\n') }
      }
      const direct = getGame(query)
      if (direct) return { text: [`手册找到：`, formatEntry(direct)].join('\n') }
      const { matches, suggestions } = findGames(query, { category })
      if (matches.length) return { text: [`手册找到 ${matches.length} 条：`, ...matches.map(formatEntry)].join('\n') }
      if (suggestions.length) {
        return { text: [`手册里没有精确匹配「${query}」，按名称相似度建议：`, ...suggestions.map(formatEntry), '如果仍不是你要找的游戏，请提供英文名或 Steam 链接中的 AppID；若为手册未收录的新游戏，可先用 Steam 商店搜索核对。'].join('\n') }
      }
      return { text: `手册里没有找到「${query}」。请核对名称（可试英文名），或提供 Steam 链接里的 AppID；手册当前共收录 ${GAME_INDEX.entries.length} 个条目。` }
    },
  })


  register({
    name: 'shopping_search',
    description: '在淘宝、闲鱼、拼多多、什么值得买、转转（只读）按关键词查商品并排展示报价；可限定规格与价格区间。转转需另配 Token，未配置会明确标注。渠道失败不影响其他渠道。',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '搜索关键词' },
        specs: { type: 'string', description: '可选：规格关键词，空格或逗号分隔（例如“黑色 三模”）' },
        platforms: { type: 'array', items: { type: 'string' }, description: '可选：电商平台列表（taobao、xianyu、pinduoduo、smzdm、zhuanzhuan），默认全部' },
        limit: { type: 'number', description: '可选：每个平台返回条数，默认 10（淘宝最多 40，闲鱼最多 60）' },
        minPrice: { type: 'number', description: '可选：最低价（闲鱼服务端筛选；其余平台按列表价过滤）' },
        maxPrice: { type: 'number', description: '可选：最高价（闲鱼服务端筛选；其余平台按列表价过滤）' },
        province: { type: 'string', description: '可选：省份（仅闲鱼）' },
        city: { type: 'string', description: '可选：城市（仅闲鱼）' },
        sort: { type: 'string', enum: ['default', 'sale', 'price'], description: '可选：淘宝排序（仅淘宝）' },
        verifySku: { type: 'boolean', description: '可选：核实淘宝前几条商品的 SKU 规格（较慢；天猫/B 店的 SKU 价格可能无法核实）' },
        skuTopN: { type: 'number', description: '可选：verifySku=true 时核实前几条淘宝商品，默认 2，最多 5' },
      },
      required: ['query'],
    },
    output: textOutput,
    async execute(args, exec) {
      const query = String(args?.query ?? '').trim()
      if (!query) return { text: '缺少 query' }
      const requested = Array.isArray(args?.platforms) && args.platforms.length ? args.platforms : config.platforms
      const platforms = [...new Set(requested.filter((p) => ADAPTERS[p]))]
      if (!platforms.length) return { text: `没有可用平台：${requested.join('、')}（支持：${Object.keys(ADAPTERS).join('、')}）` }
      const liveToken = liveView.begin({ tool: 'compare', query })
      try {
      const cdp = await cdpStatus(config.cdpEndpoint)
      if (cdp.status !== 'ok') {
        return { text: `Mac Chrome CDP 不可达（${config.cdpEndpoint}）：${cdp.message ?? ''}。请先确认 Mac 上专用 Chrome 与隧道在运行。` }
      }
      const { byPlatform, channels } = await compareOffers({ query, options: { ...(args ?? {}), config }, adapters: ADAPTERS, opencli, platforms, signal: exec?.signal })
      const failed = channels.filter((channel) => !['ok', 'empty'].includes(channel.status))
      const header = `查询：${query}（${new Date().toLocaleString('zh-CN', { hour12: false })}）`
      const footer = failed.length ? `渠道状态：${failed.map((channel) => `${LABELS[channel.platform] ?? channel.platform}=${channel.status}${channel.status === 'needs_login' ? '（可用 shopping_login 登录）' : channel.status === 'needs_config' ? '（需配转转 Token）' : ''}`).join('，')}` : ''
      return { text: [header, formatOffers({ byPlatform }), footer].filter(Boolean).join('\n') }
      } finally {
        liveView.end(liveToken)
      }
    },
  })

  register({
    name: 'shopping_research',
    description: '买前调研（只读）：从 B站、小红书、知乎按关键词搜索真实用户的评测/推荐/避坑内容，并抓取前几条的简介、评论或回答摘要。调研后再用 shopping_search 按预算比价。',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '调研关键词或候选型号，例如“人体工学椅 选购”或“西昊 M57 评测”' },
        platforms: { type: 'array', items: { type: 'string', enum: Object.keys(RESEARCH) }, description: '可选：调研平台，默认全部（bilibili、xiaohongshu、zhihu）' },
        limit: { type: 'number', description: '每个平台返回条数，默认 6，最多 20' },
        enrichTop: { type: 'number', description: '对每个平台前几条抓取详情/评论/回答摘要，默认 2，最多 4；设为 0 只返回列表' },
        sort: { type: 'string', description: '可选：小红书排序（comprehensive/latest/most-liked/most-commented/most-collected）' },
        type: { type: 'string', description: '可选：知乎结果类型（all/answer/article/question）' },
      },
      required: ['query'],
    },
    output: textOutput,
    async execute(args, exec) {
      const query = String(args?.query ?? '').trim()
      if (!query) return { text: '缺少 query' }
      const requested = Array.isArray(args?.platforms) && args.platforms.length ? args.platforms : config.researchPlatforms
      const platforms = [...new Set(requested.filter((p) => RESEARCH[p]))]
      if (!platforms.length) return { text: `没有可用调研平台：${requested.join('、')}（支持：${Object.keys(RESEARCH).join('、')}）` }
      const liveToken = liveView.begin({ tool: 'research', query })
      try {
      const cdp = await cdpStatus(config.cdpEndpoint)
      if (cdp.status !== 'ok') return { text: `Mac Chrome CDP 不可达（${config.cdpEndpoint}）：${cdp.message ?? ''}。请先确认 Mac 上专用 Chrome 与隧道在运行。` }
      const { byPlatform, channels } = await researchTopic({ query, options: args ?? {}, adapters: RESEARCH, opencli, platforms, signal: exec?.signal })
      const lines = [`调研：${query}（${new Date().toLocaleString('zh-CN', { hour12: false })}）`]
      for (const platform of platforms) {
        const label = RESEARCH[platform].label
        const items = byPlatform[platform] ?? []
        const channel = channels.find((c) => c.platform === platform)
        if (!items.length) { lines.push(`${label}：无结果${channel && !['ok', 'empty'].includes(channel.status) ? `（${channel.status}）` : ''}`); continue }
        lines.push(`${label}（${items.length} 条）`)
        items.forEach((item, index) => {
          const metrics = item.metrics ?? {}
          const statBits = platform === 'bilibili' ? [`播放 ${metrics.plays ?? '?'}`, `赞 ${metrics.likes ?? '?'}`, `收藏 ${metrics.favorites ?? '?'}`] : platform === 'xiaohongshu' ? [`赞 ${metrics.likes ?? '?'}`, `藏 ${metrics.collects ?? '?'}`, `评 ${metrics.comments ?? '?'}`] : [`赞同 ${item.votes ?? '?'}`]
          const meta = [item.author, ...statBits, item.detailStatus && item.detailStatus !== 'ok' ? `详情:${item.detailStatus}` : '', item.commentsStatus ? `评论:${item.commentsStatus}` : ''].filter(Boolean).join(' · ')
          lines.push(`  ${index + 1}. ${String(item.title).slice(0, 60)} — ${meta} — ${item.url}`)
          if (item.description) lines.push(`     ↳ 简介：${item.description.replace(/\s+/g, ' ').slice(0, 180)}`)
          if (item.topComments?.length) lines.push(`     ↳ 高赞评论：${item.topComments.slice(0, 2).map((c) => `“${String(c.text).replace(/\s+/g, ' ').slice(0, 70)}”(赞${c.likes ?? 0})`).join('；')}`)
          if (item.answerExcerpts?.length) lines.push(`     ↳ 回答摘要：${item.answerExcerpts.slice(0, 2).map((a) => `“${String(a.excerpt).replace(/\s+/g, ' ').slice(0, 90)}”(赞${a.votes ?? 0})`).join('；')}`)
        })
      }
      const failed = channels.filter((c) => !['ok', 'empty'].includes(c.status))
      if (failed.length) lines.push(`渠道状态：${failed.map((c) => `${LABELS[c.platform] ?? c.platform}=${c.status}${c.status === 'needs_login' ? '（可用 shopping_login 登录后重试）' : ''}`).join('，')}`)
      lines.push('提示：以上为平台公开内容的检索摘录，未做事实核验；请交叉比对多个来源，再据候选型号和预算调用 shopping_search。')
      return { text: lines.join('\n') }
      } finally {
        liveView.end(liveToken)
      }
    },
  })

  register({
    name: 'shopping_video',
    description: '只读获取 B站视频的文字素材，用于快速总结/调研：接受 BV 号、bilibili.com 链接或 b23.tv 短链。优先取站方字幕；匿名取不到字幕时自动下载音轨并用本机 SenseVoice 转写（约 17 倍实时，20 分钟视频约 1 分钟），返回标题、作者、时长、带时间戳的文字稿和获取方式。同一视频二次调用直接读缓存。',
    parameters: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'B站视频链接（含 b23.tv 短链）或 BV 号' },
        full: { type: 'boolean', description: 'true 返回完整文字稿；默认压缩到约 12000 字以节省上下文' },
      },
      required: ['url'],
    },
    output: textOutput,
    async execute(args) {
      const input = String(args?.url ?? '').trim()
      if (!input) return { text: '缺少 url（B站视频链接或 BV 号）' }
      const bvid = await resolveBvid(input)
      if (!bvid) return { text: `无法从输入解析出 BV 号：${input.slice(0, 120)}` }
      const dir = join(tmpdir(), 'dsh-shopping-video', bvid)
      try {
        const meta = await fetchVideoMeta(bvid)
        const cacheFile = join(dir, 'transcript.txt')
        const cacheMeta = join(dir, 'meta.json')
        let transcript = ''
        let source = ''
        let elapsed = 0
        let saved = null
        if (cacheReady(cacheFile, cacheMeta)) { transcript = readText(cacheFile); saved = JSON.parse(readText(cacheMeta)); source = `${saved.source}（缓存）`; elapsed = Number(saved.elapsed) || 0 }
        // Logged-in site subtitles are authoritative and instant; refresh a cached ASR transcript once they become available.
        const refreshingFromAsr = saved && saved.quality !== 'subtitle'
        if (!saved || refreshingFromAsr) {
          const loggedIn = await opencli.run('bilibili', ['subtitle', bvid], { timeoutMs: 30000 }).catch(() => null)
          const loggedInText = loggedIn?.ok ? formatSubtitleRows(loggedIn.data) : ''
          const subtitle = loggedInText ? null : await fetchPublicSubtitle(meta).catch(() => null)
          if (loggedInText) {
            transcript = loggedInText
            source = '站方字幕（OpenCLI 登录态）'
            elapsed = 0
            fsWrite(dir, cacheFile, transcript, cacheMeta, JSON.stringify({ source, elapsed, quality: 'subtitle' }))
          } else if (subtitle?.text) {
            transcript = subtitle.text
            source = `站方字幕 ${subtitle.lan}`
            elapsed = 0
            fsWrite(dir, cacheFile, transcript, cacheMeta, JSON.stringify({ source, elapsed, quality: 'subtitle' }))
          } else if (!saved) {
            const audio = await downloadAudio(bvid, meta, dir)
            const asr = transcribeAudio(audio, { transcribeScript: config.videoTranscribeScript, threads: config.videoAsrThreads })
            transcript = asr.text
            elapsed = asr.seconds
            source = '本机 SenseVoice 语音转写（未登录拿不到站方字幕）'
            fsWrite(dir, cacheFile, transcript, cacheMeta, JSON.stringify({ source, elapsed, quality: 'asr' }))
          }
        }
        const minutes = Math.floor((Number(meta.duration) || 0) / 60)
        const seconds = String(Math.round((Number(meta.duration) || 0) % 60)).padStart(2, '0')
        const text = args?.full ? transcript : compactTranscript(transcript, { maxChars: 12000 })
        const lines = [
          `视频：${meta.title}`,
          `作者：${meta.owner} · 时长 ${minutes}:${seconds} · ${bvid}`,
          `文字来源：${source}${elapsed ? ` · 转写耗时 ${elapsed.toFixed(0)} 秒` : ''}`,
          args?.full ? '文字稿（完整）：' : '文字稿（压缩版，可传 full:true 取完整版；原稿已缓存，二次调用很快）：',
          text,
        ]
        return { text: lines.join('\n') }
      } catch (error) {
        return { text: `获取视频文字素材失败：${String(error?.message ?? error).slice(0, 300)}` }
      }
    },
  })

  const mount = mountShoppingTools(ctx, definitions)
  if (typeof ctx.effect === 'function') ctx.effect(() => () => { mount.dispose() }, 'dsh-shopping-search: scoped tool mount')

  ctx.inject(['webServer'], (host) => {
    const webServer = host.webServer
    const sendJson = (response, status, body) => {
      const payload = JSON.stringify(body) + '\n'
      response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': String(Buffer.byteLength(payload)) })
      response.end(payload)
    }
    const readJsonBody = async (request) => {
      let text = ''
      for await (const chunk of request) { text += chunk; if (text.length > 1024) return { error: 'TOO_LARGE' } }
      if (!text.trim()) return {}
      try { return JSON.parse(text) } catch (error) { if (error instanceof SyntaxError) return { error: 'BAD_JSON' }; throw error }
    }
    const unregister = webServer.register({
      kind: 'prefix', path: '/plugin/dsh-shopping-search',
      handler: async (request, response, peer) => {
        if (peer !== undefined && peer.principal?.kind !== 'owner') { sendJson(response, 403, { ok: false, error: 'FORBIDDEN' }); return }
        const parsed = new URL(request.url || '/', 'http://x')
        const pathname = parsed.pathname.replace(/\/+$/, '')
        const method = request.method
        if (pathname === '/plugin/dsh-shopping-search/live/status') {
          if (method !== 'GET') { sendJson(response, 405, { ok: false, error: 'METHOD_NOT_ALLOWED' }); return }
          sendJson(response, 200, { ok: true, running: liveView.isRunning(), loginTabs: liveView.listLoginTabs() })
          return
        }
        if (pathname === '/plugin/dsh-shopping-search/live/frame') {
          if (method !== 'GET') { sendJson(response, 405, { ok: false, error: 'METHOD_NOT_ALLOWED' }); return }
          const platform = parsed.searchParams.get('platform')
          try {
            if (platform !== null && platform !== '') {
              const result = await liveView.capturePlatform(platform)
              if (result.error === 'NO_LOGIN_TAB') { sendJson(response, 404, result); return }
              sendJson(response, 200, result)
            } else {
              sendJson(response, 200, await liveView.capture())
            }
          } catch (error) { sendJson(response, 500, { ok: false, error: 'PREVIEW_FAILED', message: String(error?.message ?? error).slice(0, 160) }) }
          return
        }
        if (pathname === '/plugin/dsh-shopping-search/live/login/release') {
          if (method !== 'POST') { sendJson(response, 405, { ok: false, error: 'METHOD_NOT_ALLOWED' }); return }
          const body = await readJsonBody(request)
          if (body?.error) { sendJson(response, body.error === 'TOO_LARGE' ? 413 : 400, { ok: false, error: body.error }); return }
          const platform = String(body?.platform ?? '').trim()
          if (!platform) { sendJson(response, 400, { ok: false, error: 'MISSING_PLATFORM' }); return }
          const released = liveView.releaseLogin(platform)
          if (!released) { sendJson(response, 404, { ok: false, error: 'NO_LOGIN_TAB' }); return }
          sendJson(response, 200, { ok: true, loginTabs: liveView.listLoginTabs() })
          return
        }
        if (pathname === '/plugin/dsh-shopping-search/enable') {
          if (method !== 'POST') { sendJson(response, 405, { ok: false, error: 'METHOD_NOT_ALLOWED' }); return }
          const body = await readJsonBody(request)
          if (body?.error) { sendJson(response, body.error === 'TOO_LARGE' ? 413 : 400, { ok: false, error: body.error }); return }
          const id = String(body?.sessionId ?? '').trim()
          if (!id) { sendJson(response, 400, { ok: false, error: 'MISSING_SESSION_ID' }); return }
          const agent = (typeof ctx.get === 'function' ? ctx.get('agents') : ctx.agents)?.get?.(id)
          if (!agent) { sendJson(response, 404, { ok: false, error: 'NO_AGENT' }); return }
          mount.enable(id)
          mount.attach(agent)
          sendJson(response, 200, { ok: true })
          return
        }
        sendJson(response, 404, { ok: false, error: 'NOT_FOUND' })
      },
    })
    host.effect(() => () => { unregister() }, 'dsh-shopping-search: routes')
  })

  if (typeof ctx.inject === 'function') {
    ctx.inject(['skills'], (sub) => {
      const skills = typeof sub.get === 'function' ? sub.get('skills') : sub.skills
      if (!skills || typeof skills.register !== 'function') return
      const raw = readFileSync(new URL('./skills/shopping-search/SKILL.md', import.meta.url), 'utf8')
      const content = raw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '').trim()
      skills.register({
        name: 'shopping-search',
        description: '买任何东西前的完整闭环：先调研（优先 B站「xxx 推荐」关键词，抓视频简介、高赞评论和文字稿，再看小红书、知乎的真实评测和避坑），再按预算到淘宝、闲鱼、拼多多、什么值得买、转转搜索比价，最后给出带来源和取舍的购买建议。用户说想买、推荐买、比价、调研某商品、帮挑、预算多少买什么时使用。',
        content: content + '\n',
        source: 'bundled',
      })
    })
  }
}
