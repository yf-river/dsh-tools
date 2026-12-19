/**
 * walk_design 的无头浏览器交互走查测试：
 *   node test/test-walk.mjs
 * 解析步骤、格式化清单；本机有 Chrome / Edge 时真开一个带按钮 / 弹窗 / 输入框 / 报错按钮 / 无反应按钮的页面，
 * 验证点了有变化的通过、没变化的失败并附截图、期望文字/选择器/消失的判断、输入与按键、元素清单、工具层返回。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parseSteps, formatWalk, walkScreen } from '../lib/walk.js'
import { baselinePath } from '../lib/visual.js'
import { createBrowser, findBrowser } from '../lib/browser.js'
import { createHub } from '../lib/serve.js'
import { walkTool, studio } from '../lib/index.js'

let pass = 0
let fail = 0
function check(name, ok, extra = '') {
  if (ok) { pass++; console.log('✓ ' + name) } else { fail++; console.log('✗ ' + name + ' ' + extra) }
}
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-walk-')))

{
  const a = parseSteps([{ action: 'click', selector: '#ok' }, { action: 'type', selector: '#q', text: 'abc' }, { action: 'click' }, { action: 'bogus' }, { action: 'key', key: 'Escape' }])
  check('parseSteps：只保留已知动作，缺 selector 的 click 保留给后面报找不到元素', a.steps.length === 4 && a.steps[0].selector === '#ok' && a.steps[0].action === 'click' && a.steps[2].action === 'click' && !a.steps[2].selector && a.steps[3].action === 'key')
  check('parseSteps：超过 40 步截断并给 more', parseSteps(Array.from({ length: 45 }, () => ({ action: 'wait' }))).more === 5)
  const text = formatWalk([{ key: 'a.html', results: [{ n: 1, action: 'click', target: '#ok', ok: true, note: '通过（页面文字变了）', expect: '', errors: [] }, { n: 2, action: 'click', target: '#dead', ok: false, note: '操作后页面没有任何变化', expect: '', errors: ['boom'] }] }], {})
  check('formatWalk：逐步列出通过 / 失败 / 报错', text.includes('走查 2 步：通过 1，有问题 1') && text.includes('✓ 1. click #ok') && text.includes('✗ 2. click #dead') && text.includes('页面报错：boom'))
}

const bin = findBrowser()
if (!bin) {
  console.log('（这台电脑上没有 Chrome / Edge，跳过真浏览器走查那几项）')
  fs.rmSync(tmp, { recursive: true, force: true })
  process.exit(fail ? 1 : 0)
}

const site = path.join(tmp, 'site')
fs.mkdirSync(site)
fs.writeFileSync(path.join(site, 'home.html'), `<!doctype html><html><head><meta charset="utf-8"><meta name="dsh-design" content="web 800x600"><title>走查</title>
<style>body{font:14px sans-serif;margin:20px}.modal{display:none;position:fixed;inset:0;background:#0006}.modal.open{display:block}.modal .box{background:#fff;margin:80px auto;width:240px;padding:20px}</style></head><body>
<h1 id="title">未点击</h1>
<button id="ok">确认</button>
<button id="dead">没反应</button>
<button id="open">打开弹层</button>
<button id="boom">会报错</button>
<button id="disabled" disabled>禁用按钮</button>
<input id="q" placeholder="搜索"><button id="go">搜索</button>
<div id="result"></div>
<div class="modal" id="modal"><div class="box"><h2>弹层标题</h2><button id="close">关闭</button></div></div>
<script>
document.getElementById('ok').addEventListener('click', () => { document.getElementById('title').textContent = '已点击' })
document.getElementById('dead').addEventListener('click', () => {})
document.getElementById('open').addEventListener('click', () => { document.getElementById('modal').classList.add('open') })
document.getElementById('close').addEventListener('click', () => { document.getElementById('modal').classList.remove('open') })
document.getElementById('boom').addEventListener('click', () => { throw new Error('boom-error') })
document.getElementById('go').addEventListener('click', () => { document.getElementById('result').textContent = '结果：' + document.getElementById('q').value })
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') document.getElementById('modal').classList.remove('open') })
</script></body></html>`)
const hub = createHub({ parents: () => [] })
const entry = await hub.open({ kind: 'file', root: site })
const screen = { key: 'home.html', label: 'home.html', url: entry.origin + '/home.html' }
const b = createBrowser({ bin })
try {
  const inv = await walkScreen(b, { screen, w: 800, h: 600, steps: [] })
  check('元素清单：不给 steps 时列出可见可交互元素（跳过禁用标记）', Array.isArray(inv.inventory) && inv.inventory.some((x) => x.selector === '#ok') && inv.inventory.some((x) => x.selector === '#open') && inv.inventory.find((x) => x.selector === '#disabled').disabled === true, JSON.stringify(inv.inventory))
  const r = await walkScreen(b, { screen, w: 800, h: 600, steps: [
    { action: 'click', selector: '#ok', expectText: '已点击', description: '点确认改标题' },
    { action: 'click', selector: '#dead' },
    { action: 'click', selector: '#open', expectSelector: '#modal.open' },
    { action: 'key', key: 'Escape', expectGone: '#modal.open' },
    { action: 'type', selector: '#q', text: 'mac' },
    { action: 'click', selector: '#go', expectText: '结果：mac' },
    { action: 'click', selector: '#boom' },
    { action: 'click', selector: '#nope' },
    { action: 'click', selector: '#disabled' },
    { action: 'wait', ms: 50 },
  ] })
  const res = r.results
  check('走查：点了有变化且满足期望的通过', res[0].ok && res[0].changed.includes('文字变了') || res[0].ok && res[0].note.includes('通过'), JSON.stringify(res[0]))
  check('走查：点了没反应判失败并说明', res[1].ok === false && res[1].note.includes('没有任何变化'), JSON.stringify(res[1]))
  check('走查：打开弹层 + 期望选择器出现，按键 Esc 关闭', res[2].ok && res[2].changed.includes('弹层打开了') && res[3].ok && res[3].changed.includes('弹层关掉了'), JSON.stringify([res[2], res[3]]))
  check('走查：输入后点搜索，页面出现期望文字', res[4].ok && res[5].ok && res[5].expect.includes('出现'), JSON.stringify([res[4], res[5]]))
  check('走查：操作后页面报错判失败并记录错误', res[6].ok === false && res[6].errors.some((e) => e.includes('boom-error')), JSON.stringify(res[6]))
  check('走查：找不到元素 / 禁用元素不执行，说明原因', res[7].ok === false && res[7].note.includes('找不到元素') && res[8].ok === false && res[8].note.includes('禁用'), JSON.stringify([res[7], res[8]]))
  check('走查：等待步骤通过；失败步骤附截图（最多 2 张）', res[9].ok && r.shots.length === 2 && r.shots.every((s) => s.jpg && s.jpg.length > 100), JSON.stringify(r.shots.map((s) => [s.step, s.jpg && s.jpg.length])))

  // 视觉回归：基准保存 / 对比 / 超阈值 / 强制看图 / off / save / 损坏基准
  const HOME = process.env.HOME
  const tmpHome = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-walk-home-')))
  process.env.HOME = tmpHome
  const vScreen = { key: 'v.html', label: 'v.html', url: entry.origin + '/home.html' }
  const stepsOk = [{ action: 'click', selector: '#ok', expectText: '已点击' }]
  try {
    const first = await walkScreen(b, { screen: vScreen, w: 800, h: 600, steps: stepsOk, targetKey: 'tk|1', visual: 'auto' })
    check('视觉：首次 auto 且全部通过 → 保存基准，不带图', first.visual && first.visual.status === 'saved' && first.shots.length === 0, JSON.stringify(first.visual) + ' shots=' + first.shots.length)
    const again = await walkScreen(b, { screen: vScreen, w: 800, h: 600, steps: stepsOk, targetKey: 'tk|1', visual: 'auto' })
    check('视觉：再次 auto → compared，差异 0%，不带图', again.visual && again.visual.status === 'compared' && again.visual.pct === 0 && again.shots.length === 0, JSON.stringify(again.visual))
    // 改页面：把 ok 按钮挪个位置（加内边距）再走查
    const homeFile = path.join(site, 'home.html')
    const origHtml = fs.readFileSync(homeFile, 'utf8')
    fs.writeFileSync(homeFile, origHtml.replace('h1', 'h1').replace('<h1 id="title">未点击</h1>', '<h1 id="title">未点击</h1><p id="extra" style="height:60px;background:#ddd">新增的一段</p>'))
    await new Promise((r) => setTimeout(r, 600))
    const moved = await walkScreen(b, { screen: vScreen, w: 800, h: 600, steps: stepsOk, targetKey: 'tk|1', visual: 'auto' })
    check('视觉：页面变化后 compared，差异 > 0，文字给出差异区域标签', moved.visual && moved.visual.status === 'compared' && moved.visual.pct > 0 && moved.visual.labels.length > 0, JSON.stringify(moved.visual))
    const lowThresh = await walkScreen(b, { screen: vScreen, w: 800, h: 600, steps: stepsOk, targetKey: 'tk|1', visual: 'auto', visualThreshold: 100 })
    check('视觉：低于阈值时不带差异图', lowThresh.visual.pct > 0 && lowThresh.shots.length === 0, JSON.stringify({ pct: lowThresh.visual.pct, shots: lowThresh.shots.length }))
    const forced = await walkScreen(b, { screen: vScreen, w: 800, h: 600, steps: stepsOk, targetKey: 'tk|1', visual: 'auto', visualThreshold: 0.0001 })
    check('视觉：超过阈值时附差异局部图（最多 2 张）', forced.shots.length >= 1 && forced.shots.length <= 2 && forced.shots.every((s) => s.step === 'visual' && s.jpg.length > 100), JSON.stringify(forced.shots.map((s) => s.step)))
    const saved = await walkScreen(b, { screen: vScreen, w: 800, h: 600, steps: stepsOk, targetKey: 'tk|1', visual: 'save' })
    check('视觉：visual=save 覆盖基准', saved.visual && saved.visual.status === 'saved', JSON.stringify(saved.visual))
    const zero = await walkScreen(b, { screen: vScreen, w: 800, h: 600, steps: stepsOk, targetKey: 'tk|1', visual: 'auto' })
    check('视觉：save 后再比差异回到 0%', zero.visual && zero.visual.status === 'compared' && zero.visual.pct === 0, JSON.stringify(zero.visual))
    const off = await walkScreen(b, { screen: vScreen, w: 800, h: 600, steps: stepsOk, targetKey: 'tk|1', visual: 'off' })
    check('视觉：visual=off 不比较也不带图', off.visual === null && off.shots.length === 0, JSON.stringify(off.visual))
    const noBase = await walkScreen(b, { screen: vScreen, w: 800, h: 600, steps: stepsOk, targetKey: 'tk|none', visual: 'compare' })
    check('视觉：compare 模式没有基准时不保存', noBase.visual && noBase.visual.status === 'missing', JSON.stringify(noBase.visual))
    const failStep = await walkScreen(b, { screen: vScreen, w: 800, h: 600, steps: [{ action: 'click', selector: '#dead' }], targetKey: 'tk|1', visual: 'auto', visualThreshold: 0.0001 })
    check('视觉：步骤失败时优先失败截图，总数仍 <= 2', failStep.shots.length <= 2 && failStep.shots.some((x) => x.step !== 'visual'), JSON.stringify(failStep.shots.map((x) => x.step)))
    // 损坏基准按无基准处理
    const bfile = baselinePath('tk|1', 'v.html', 800, 600, false)
    fs.writeFileSync(bfile, 'not a png')
    const broken = await walkScreen(b, { screen: vScreen, w: 800, h: 600, steps: stepsOk, targetKey: 'tk|1', visual: 'compare' })
    check('视觉：基准损坏按无基准处理，不报错', broken.visual && broken.visual.status === 'missing', JSON.stringify(broken.visual))
    fs.writeFileSync(homeFile, origHtml)
    await new Promise((r) => setTimeout(r, 400))
  } finally {
    process.env.HOME = HOME
    fs.rmSync(tmpHome, { recursive: true, force: true })
  }

  // 工具层：用真实浏览器 + 假 tracker / 附件库
  const tools = []
  const { default: _ } = { default: null }
  const att = { saveImages: async (imgs) => imgs.map((x, i) => ({ id: 'att-' + i })) }
  const prevTracker = studio.tracker
  const prevBrowser = studio.browser
  studio.browser = b
  studio.tracker = { snapshot: () => ({ url: screen.url, focus: 'home.html', screens: [screen], target: { kind: 'file', root: site, file: path.join(site, 'home.html'), directory: true }, targetKey: 'file|' + site, pageSettings: {} }), cwdOf: () => site }
  const exec = { agent: { session: { id: 's-walk' } } }
  const ctx = { get: (k) => (k === 'attachments' ? att : null) }
  const okRes = await walkTool.execute({ steps: [{ action: 'click', selector: '#ok', expectText: '已点击' }], visual: 'off' }, exec, ctx)
  check('walk_design 工具：全部通过时返回通过清单', okRes.text.includes('全部步骤通过') && okRes.text.includes('✓ 1. click'), okRes.text)
  const badRes = await walkTool.execute({ steps: [{ action: 'click', selector: '#dead' }, { action: 'click', selector: '#ok' }], visual: 'off' }, exec, ctx)
  check('walk_design 工具：失败步骤给问题数和截图附件', badRes.text.includes('发现 1 个问题') && Array.isArray(badRes.images) && badRes.images.length === 1, badRes.text)
  const listRes = await walkTool.execute({ visual: 'off' }, exec, ctx)
  check('walk_design 工具：不给 steps 返回可交互元素清单', listRes.text.includes('可交互元素') && listRes.text.includes('#ok'), listRes.text)
  studio.tracker = prevTracker
  studio.browser = prevBrowser
} finally {
  b.destroy()
  hub.closeAll()
  fs.rmSync(tmp, { recursive: true, force: true })
}
console.log('\n' + pass + ' 通过，' + fail + ' 失败')
process.exit(fail ? 1 : 0)
