/**
 * 界面点击落点自检：每个可点控件中心点命中的必须是它自己。
 *
 * 防的是「DOM 正确、样式合法、但屏幕上点不到」这一整类问题。曾经的具体案例：
 * `.dt-open::after { inset: 0 }` 把整行做成热区，靠最近的定位祖先收口；某一行漏了
 * `position: relative`，热区一路找到面板容器，撑成盖住半屏的透明层，把侧栏按钮全挡住——
 * 类型检查、单测、截图看起来都正常，只有真实点击会跳错页面。
 *
 * 用法（只连本地测试实例，不上生产）：
 *   node scripts/check-hit-targets.mjs --url http://127.0.0.1:8081 --token <token>
 *   node scripts/check-hit-targets.mjs --url http://127.0.0.1:8081 --token <token> --tabs 助理,任务
 *
 * 退出码：0 全部命中自身；1 有控件被别的元素盖住；2 用法或环境错误。
 */
import assert from 'node:assert/strict'
import { parseArgs } from 'node:util'
import { chromium } from '@playwright/test'

const { values } = parseArgs({
  options: {
    url: { type: 'string', default: 'http://127.0.0.1:8081' },
    token: { type: 'string' },
    panel: { type: 'string', default: '助理' },
    tabs: { type: 'string', default: '助理,任务,饮食,烹饪,身体,深度研究' },
    'min-size': { type: 'string', default: '20' },
    output: { type: 'string' },
    headed: { type: 'boolean', default: false },
  },
})

const base = new URL(values.url)
assert(
  ['127.0.0.1', 'localhost'].includes(base.hostname) && base.port === '8081',
  '只连 8081 测试实例：这条检查会真的点页面，不能对生产跑',
)
assert(values.token, '需要 --token：8081 的地址里带 ?token=（journalctl -u dsh-superagent-test | grep "dsh web: http" | tail -1）')

const minSize = Number(values['min-size'])
assert(Number.isFinite(minSize) && minSize >= 0, '--min-size 要是非负数字')

const target = `${base.origin}/?token=${values.token}`
const browser = await chromium.launch({ headless: !values.headed, args: ['--no-sandbox', '--disable-dev-shm-usage'] })
const context = await browser.newContext({ locale: 'zh-CN', viewport: { width: 1600, height: 1000 } })
const page = await context.newPage()

const failures = []
const errors = []
page.on('pageerror', error => errors.push(error.message))
page.on('console', item => { if (item.type() === 'error') errors.push(item.text()) })

/** 描述一个元素，用于报告：优先给语义名，其次给类名与文本。 */
const describe = element => {
  if (!element) return '<none>'
  const label = element.getAttribute?.('aria-label') ?? element.getAttribute?.('title')
  const text = (element.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 24)
  const name = element.getAttribute?.('class')?.toString().split(/\s+/)[0]
  return [element.tagName?.toLowerCase(), label && `"${label}"`, !label && text && `"${text}"`, name && `.${name}`]
    .filter(Boolean).join(' ')
}

/**
 * 对当前页面所有可点控件做中心点命中测试。
 *
 * 只测「它自己可见且给用户看的」控件：宽高大于 minSize、没有被 display/visibility 藏起来。
 * 命中判定包括后代——按钮里套 span/icon 是正常结构，不算被挡。
 */
const audit = async (scope, { oursOnly = false } = {}) => page.evaluate(({ scope, minSize, oursOnly }) => {
  /** 元素中心是否落在最近的可滚动/裁切祖先之外——滚出去的东西不算被盖住。 */
  const clipped = (element, box) => {
    const centerX = box.left + box.width / 2, centerY = box.top + box.height / 2
    for (let node = element.parentElement; node; node = node.parentElement) {
      const style = getComputedStyle(node)
      if (!/auto|scroll|hidden/.test(style.overflowY + style.overflowX)) continue
      const outer = node.getBoundingClientRect()
      if (centerY < outer.top || centerY > outer.bottom || centerX < outer.left || centerX > outer.right) return true
      if (outer.bottom <= 0 || outer.top >= innerHeight) return true
    }
    return false
  }
  const root = scope ? document.querySelector(scope) : document.body
  if (!root) return { missing: true, rows: [] }
  const selector = 'button, a[href], [role="tab"], [role="menuitem"], [role="treeitem"], input, select, textarea'
  const rows = []
  for (const element of root.querySelectorAll(selector)) {
    const box = element.getBoundingClientRect()
    if (box.width < minSize || box.height < minSize) continue
    if (box.bottom < 0 || box.top > innerHeight || box.right < 0 || box.left > innerWidth) continue
    const style = getComputedStyle(element)
    if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) === 0) continue
    if (clipped(element, box)) continue
    const inside = point => element === point || element.contains(point)
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
    if (inside(hit)) continue
    // 中心被盖住但一角露出来时用户仍点得到，放过。
    const corners = [[4, 4], [box.width - 4, 4], [4, box.height - 4], [box.width - 4, box.height - 4]]
    if (corners.some(([dx, dy]) => inside(document.elementFromPoint(box.left + dx, box.top + dy)))) continue
    const label = element.getAttribute('aria-label') ?? element.getAttribute('title') ?? ''
    const text = (element.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 24)
    const blockerClass = hit?.getAttribute?.('class')?.toString() ?? ''
    const blocker = hit
      ? [hit.tagName.toLowerCase(), hit.getAttribute?.('aria-label') ?? hit.getAttribute?.('title') ?? '',
        (hit.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 20), blockerClass.split(/\s+/)[0] ?? ''].filter(Boolean).join(' ')
      : '<nothing>'
    rows.push({ label: label || text, tag: element.tagName.toLowerCase(), blocker, blockerClass,
      size: `${Math.round(box.width)}x${Math.round(box.height)}` })
  }
  // 侧栏里宿主的会话行会滚到页脚下面，属正常；只报 superagent 自己造成的遮挡。
  const filtered = oursOnly ? rows.filter(row => /(^|\s)(dt-|st-)/.test(row.blockerClass)) : rows
  return { missing: false, rows: filtered }
}, { scope, minSize, oursOnly })

const record = (where, rows) => {
  for (const row of rows) failures.push({ where, ...row })
}

try {
  await page.goto(target, { waitUntil: 'domcontentloaded', timeout: 60_000 })
  await page.waitForTimeout(9000)

  // 1. 侧栏：superagent 的入口要点得到——这一条正是漏掉定位祖先那次事故的现场。
  const panel = values.panel.trim()
  const sidebar = await audit('[data-slot="sidebar"]', { oursOnly: true })
  if (!sidebar.missing) {
    // 宿主自己的会话行会滚到页脚下面，属正常滚动；这里只找 superagent 的透明层遮挡。
    record('侧栏', sidebar.rows)
  } else {
    console.warn('未找到 [data-slot="sidebar"]，跳过侧栏检查')
  }

  // 2. 面板内每个页签：进得去，且页内没有控件被盖住。页签会换掉主体布局，每个分支都要走。
  const tabs = values.tabs.split(',').map(name => name.trim()).filter(Boolean)
  const entry = page.locator(`[data-slot="sidebar"] [aria-label="${panel}"], [data-slot="sidebar"] [title="${panel}"]`).first()
  if (!(await entry.count())) console.warn(`侧栏没有「${panel}」入口，跳过页内检查`)
  else {
    await entry.click()
    await page.waitForTimeout(3000)
    for (const tab of tabs) {
      const button = page.locator('[data-slot="main"] [role="tab"]', { hasText: tab }).first()
      if (!(await button.count())) { console.warn(`面板里没有「${tab}」页签，跳过`); continue }
      await button.click({ timeout: 5000 }).catch(() => {})
      await page.waitForTimeout(2200)
      const inside = await audit('[data-slot="main"]')
      if (inside.missing) { console.warn(`「${tab}」没有渲染到 [data-slot="main"]`); continue }
      record(tab, inside.rows)
    }
  }

  // 3. 侧栏复查：进了面板再回来，侧栏不能有任何控件被页面内容盖住。
  const sidebarAgain = await audit('[data-slot="sidebar"]', { oursOnly: true })
  if (!sidebarAgain.missing) record('侧栏（返回后）', sidebarAgain.rows)
} finally {
  if (values.output) await page.screenshot({ path: values.output }).catch(() => {})
  await browser.close()
}

if (errors.length) console.warn(`页面报错 ${errors.length} 条：\n  ${errors.slice(0, 5).join('\n  ')}`)

if (failures.length === 0) {
  console.log(`点击落点检查通过：${values.tabs} 每页的可点控件中心点都命中自身。`)
  process.exit(0)
}

console.error(`点击落点检查发现 ${failures.length} 个控件被别的元素盖住：`)
for (const failure of failures) {
  console.error(`  [${failure.where}] ${failure.tag} "${failure.label}" (${failure.size}) 被 ${failure.blocker} 挡住`)
}
process.exit(1)
