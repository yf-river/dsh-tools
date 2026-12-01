import { chromium } from '/data/ida/ai/superagent/node_modules/.pnpm/playwright@1.58.2/node_modules/playwright/index.mjs'
const url = process.argv[2]
const browser = await chromium.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage'] })
const ctx = await browser.newContext({ locale: 'zh-CN', viewport: { width: 1600, height: 1000 } })
const page = await ctx.newPage()
const errors = []
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
page.on('pageerror', e => errors.push(String(e)))
await page.goto(url, { waitUntil: 'networkidle', timeout: 45000 })
await page.waitForTimeout(2500)
// 先点侧栏 Assistant 进入助理面板
let assist = page.locator('text=Assistant').first()
if (!(await assist.count())) assist = page.locator('text=助理').first()
if (await assist.count()) { await assist.click(); await page.waitForTimeout(2000) }
// 再点深度研究 tab（中英文都试）
let tab = page.locator('[role="tab"]', { hasText: '深度研究' })
if (!(await tab.count())) tab = page.locator('[role="tab"]', { hasText: 'Deep research' })
if (await tab.count()) { await tab.first().click(); await page.waitForTimeout(1800) }
await page.screenshot({ path: '/tmp/research-tab.png' })
// 点第一条报告
const row = page.locator('.dt-research-row').first()
if (await row.count()) { await row.click(); await page.waitForTimeout(2500); await page.screenshot({ path: '/tmp/research-report.png' }) }
console.log('errors:', errors.length ? errors.slice(0,5) : 'none')
console.log('rows:', await page.locator('.dt-research-row').count())
console.log('tables in drawer:', await page.locator('.dt-prose-table').count())
console.log('grip:', await page.locator('.dt-sheet-grip').count())
console.log('bold rendered:', await page.locator('.dt-report strong').count())
console.log('links rendered:', await page.locator('.dt-report a').count())
await browser.close()
