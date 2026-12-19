/**
 * 真实浏览器交互走查：按本次改动涉及的步骤，在无头浏览器里真的点击 / 输入 / 按键 / 滚动，
 * 每一步对比操作前后的页面状态（URL、标题、DOM 文本与结构、选中态/弹层、页面报错），
 * 返回「做了哪一步、页面有没有反应、有没有达到预期、有没有报错」，失败的步骤附截图。
 * 只测模型给出的 steps 范围，不扫描全页所有控件；不给 steps 时返回当前屏可交互元素清单供选择。
 */
import { prepare } from './look.js'
import { DEFAULT_THRESHOLD, baselinePath, loadBaseline, saveBaseline, comparePixels, cropDiff } from './visual.js'

const MAX_STEPS = 40
const MAX_SHOTS = 2
const STEP_WAIT = 220
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const INVENTORY = `(() => {
  const selOf = (el) => {
    if (el.id && document.querySelectorAll('#' + CSS.escape(el.id)).length === 1) return '#' + CSS.escape(el.id)
    const parts = []
    let n = el
    while (n && n.nodeType === 1 && n !== document.body && parts.length < 6) {
      let p = n.tagName.toLowerCase()
      if (n.id && document.querySelectorAll('#' + CSS.escape(n.id)).length === 1) { parts.unshift('#' + CSS.escape(n.id)); break }
      const cls = [...n.classList].filter((c) => !/^(dsh-|__)/.test(c)).slice(0, 2)
      if (cls.length) p += '.' + cls.map((c) => CSS.escape(c)).join('.')
      const sibs = n.parentElement ? [...n.parentElement.children].filter((x) => x.tagName === n.tagName) : []
      if (sibs.length > 1) p += ':nth-of-type(' + (sibs.indexOf(n) + 1) + ')'
      parts.unshift(p)
      if (n.parentElement && n.parentElement !== document.body) { n = n.parentElement; if (n.getAttribute('role') === 'application' || n.tagName === 'MAIN') break } else break
    }
    return parts.join(' > ')
  }
  const vis = (el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && cs.opacity !== '0' }
  const items = []
  const seen = new Set()
  const candidates = document.querySelectorAll('button, a[href], input, select, textarea, [role="button"], [role="tab"], [role="menuitem"], [role="switch"], [role="checkbox"], [onclick], [tabindex]:not([tabindex="-1"])')
  for (const el of candidates) {
    if (seen.has(el) || !vis(el)) continue
    seen.add(el)
    const tag = el.tagName.toLowerCase()
    const r = el.getBoundingClientRect()
    const text = String(el.innerText || el.value || el.getAttribute('aria-label') || el.getAttribute('title') || el.getAttribute('placeholder') || '').replace(/\\s+/g, ' ').trim().slice(0, 48)
    items.push({ selector: selOf(el), tag, role: el.getAttribute('role') || '', type: el.getAttribute('type') || '', text, disabled: !!(el.disabled || el.getAttribute('aria-disabled') === 'true'), x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) })
    if (items.length >= 60) break
  }
  return items
})()`

function stateScript() {
  return `(() => {
    const shown = (el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && cs.opacity !== '0' }
    const dialogs = [...document.querySelectorAll('[role="dialog"], dialog[open], .modal, .dialog, .drawer, .popover, .sheet')].filter(shown).length
    const active = document.activeElement
    const marked = document.querySelectorAll('[aria-selected="true"], [aria-checked="true"], [aria-expanded="true"], .active, .selected, .is-active, .open, .show').length
    const fields = [...document.querySelectorAll('input, textarea, select')].slice(0, 40).map((e) => (e.type === 'checkbox' || e.type === 'radio' ? String(e.checked) : String(e.value || ''))).join('|')
    return {
      url: location.href,
      title: document.title,
      text: String(document.body.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 12000),
      nodes: document.querySelectorAll('*').length,
      dialogs, marked, fields,
      active: active ? (active.id || active.tagName.toLowerCase()) : '',
    }
  })()`
}

async function snapshot(page) {
  try {
    return await page.eval(stateScript())
  } catch (e) {
    const msg = String(e?.message || e)
    if (e?.code === 'browser-transport' || e?.code === 'browser-launch') throw e
    return { url: '', title: '', text: '', nodes: 0, dialogs: 0, marked: 0, fields: '', active: '', navError: msg.slice(0, 160) }
  }
}

function diffState(before, after) {
  if (!before || !after) return '页面状态读不到'
  if (after.navError) return ''
  const parts = []
  if (before.url !== after.url) parts.push('URL 变了')
  if (before.title !== after.title) parts.push('标题变了')
  if (before.text !== after.text) parts.push('页面文字变了')
  if (before.nodes !== after.nodes) parts.push('DOM 节点数变了')
  if (before.dialogs !== after.dialogs) parts.push(after.dialogs > before.dialogs ? '弹层打开了' : '弹层关掉了')
  if (before.marked !== after.marked) parts.push('选中/展开状态变了')
  if (before.fields !== after.fields) parts.push('输入值变了')
  return parts.join('、')
}

const LOCATE = (selector) => `(() => {
  let el = null
  try { el = document.querySelector(${JSON.stringify(selector)}) } catch (e) { return { error: '选择器写法不对：' + String(e && e.message || e).slice(0, 100) } }
  if (!el) return { found: false }
  const r = el.getBoundingClientRect()
  const cs = getComputedStyle(el)
  const vis = r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && cs.opacity !== '0'
  const disabled = !!(el.disabled || el.getAttribute('aria-disabled') === 'true')
  const editable = el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable || el.getAttribute('role') === 'textbox' || el.getAttribute('role') === 'combobox'
  if (!vis) return { found: true, visible: false, disabled, editable, tag: el.tagName.toLowerCase() }
  try { el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }) } catch { try { el.scrollIntoView() } catch { /* ignore */ } }
  const r2 = el.getBoundingClientRect()
  const x = Math.max(0, Math.min(innerWidth - 1, r2.left + r2.width / 2))
  const y = Math.max(0, Math.min(innerHeight - 1, r2.top + r2.height / 2))
  let coveredBy = ''
  const hit = document.elementFromPoint(x, y)
  if (hit && hit !== el && !el.contains(hit) && !hit.contains(el)) {
    coveredBy = hit.tagName.toLowerCase() + (hit.id ? '#' + hit.id : '') + (hit.className && typeof hit.className === 'string' ? '.' + hit.className.split(/\\s+/).slice(0, 2).join('.') : '')
  }
  return { found: true, visible: true, disabled, editable, coveredBy, x, y, tag: el.tagName.toLowerCase(), text: String(el.innerText || el.value || el.getAttribute('aria-label') || el.getAttribute('placeholder') || '').replace(/\\s+/g, ' ').trim().slice(0, 48) }
})()`

const FOCUS_FOR_TYPE = (selector) => `(() => {
  const el = document.querySelector(${JSON.stringify(selector)})
  if (!el) return false
  try { el.focus({ preventScroll: true }) } catch { try { el.focus() } catch { /* ignore */ } }
  try { if (typeof el.select === 'function') el.select(); else if (el.isContentEditable) { const r = document.createRange(); r.selectNodeContents(el); const s = getSelection(); s.removeAllRanges(); s.addRange(r) } } catch { /* ignore */ }
  return document.activeElement === el || el.contains(document.activeElement)
})()`

const FIND_EXPECT = (selector) => `(() => {
  const el = document.querySelector(${JSON.stringify(selector)})
  if (!el) return { found: false, visible: false }
  const r = el.getBoundingClientRect(); const cs = getComputedStyle(el)
  return { found: true, visible: r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && cs.opacity !== '0', text: String(el.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 80) }
})()`

export function parseSteps(raw) {
  if (!Array.isArray(raw)) return { steps: [] }
  const steps = []
  for (const s of raw.slice(0, MAX_STEPS + 1)) {
    if (!s || typeof s !== 'object') continue
    const action = String(s.action || 'click')
    if (!['click', 'type', 'key', 'scroll', 'wait', 'hover'].includes(action)) continue
    const one = { action }
    for (const k of ['selector', 'text', 'key', 'expectText', 'expectSelector', 'expectGone', 'description']) if (typeof s[k] === 'string') one[k] = s[k]
    for (const k of ['deltaY', 'ms', 'x', 'y']) if (typeof s[k] === 'number') one[k] = s[k]
    if (s.optional === true) one.optional = true
    if (s.allowNoChange === true) one.allowNoChange = true
    steps.push(one)
  }
  const more = Math.max(0, raw.length - MAX_STEPS)
  return { steps: steps.slice(0, MAX_STEPS), more }
}

const LABEL_BOXES = (boxes) => `(() => {
  const selOf = (el) => {
    if (!el) return ''
    if (el.id && document.querySelectorAll('#' + CSS.escape(el.id)).length === 1) return '#' + CSS.escape(el.id)
    const cls = [...el.classList].filter((c) => !/^(dsh-|__)/.test(c)).slice(0, 2)
    let p = el.tagName.toLowerCase() + (cls.length ? '.' + cls.map((c) => CSS.escape(c)).join('.') : '')
    const sibs = el.parentElement ? [...el.parentElement.children].filter((x) => x.tagName === el.tagName) : []
    if (sibs.length > 1) p += ':nth-of-type(' + (sibs.indexOf(el) + 1) + ')'
    return p
  }
  return ${JSON.stringify(boxes)}.map((b) => {
    const x = Math.max(0, Math.min(innerWidth - 1, b.x + b.w / 2))
    const y = Math.max(0, Math.min(innerHeight - 1, b.y + b.h / 2))
    let el = document.elementFromPoint(x, y)
    if (el && ['HTML', 'BODY'].includes(el.tagName)) el = null
    const text = el ? String(el.innerText || el.value || el.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim().slice(0, 24) : ''
    return { sel: selOf(el), text }
  })
})()`

export async function walkScreen(browser, { screen, w, h, scale = 1, steps, dark = false, targetKey = '', visual = 'auto', visualThreshold = DEFAULT_THRESHOLD, forceImages = false }) {
  const threshold = typeof visualThreshold === 'number' && visualThreshold >= 0 && visualThreshold <= 100 ? visualThreshold : DEFAULT_THRESHOLD
  const out = { key: screen.key, label: screen.label || screen.key, w, h, results: [], inventory: null, error: '', shots: [], visual: null }
  await browser.withPage({ url: screen.url, w, h, scale, dark }, async (page) => {
    await prepare(page, dark)
    if (!steps.length) {
      out.inventory = await page.eval(INVENTORY)
      return
    }
    let initialPng = null
    if (visual !== 'off') {
      try { initialPng = await page.shot({ format: 'png' }) } catch { initialPng = null }
      if (initialPng) {
        const file = baselinePath(targetKey, screen.key, w, h, dark)
        const base = visual === 'save' ? null : loadBaseline(file)
        if (visual === 'save') {
          const r = saveBaseline(file, initialPng)
          out.visual = r.ok ? { status: 'saved', pct: 0, boxes: [], labels: [], threshold, note: '已保存当前画面为基准' } : { status: 'error', pct: 0, boxes: [], labels: [], threshold, note: '基准保存失败：' + r.error }
        } else if (base) {
          try {
            const d = await comparePixels(browser, base, initialPng)
            let labels = []
            if (d.boxes && d.boxes.length) labels = (await page.eval(LABEL_BOXES(d.boxes)).catch(() => [])) || []
            out.visual = { status: 'compared', pct: d.pct, boxes: d.boxes || [], labels, threshold, mismatch: d.mismatch || null, png: initialPng }
          } catch (e) {
            out.visual = { status: 'error', pct: 0, boxes: [], labels: [], threshold, note: '像素对比失败：' + String(e && e.message ? e.message : e).slice(0, 120) }
          }
        } else {
          out.visual = { status: 'missing', pct: 0, boxes: [], labels: [], threshold, png: initialPng, canSave: visual !== 'compare' }
        }
      }
    }
    for (let i = 0; i < steps.length; i++) {
      const step = steps[i]
      const res = { n: i + 1, action: step.action, target: step.selector || step.key || '', description: step.description || '', ok: false, changed: '', note: '', errors: [], expect: '' }
      const errBase = page.errors.length
      const before = await snapshot(page)
      let performed = true
      try {
        if (step.action === 'wait') {
          await sleep(Math.max(0, Math.min(10000, step.ms || 300)))
        } else if (step.action === 'key') {
          if (!step.key) { performed = false; res.note = '没有给 key' }
          else await page.key(step.key)
        } else if (step.action === 'scroll') {
          const dy = typeof step.deltaY === 'number' ? Math.max(-3000, Math.min(3000, step.deltaY)) : 400
          await page.scroll(Math.round(w / 2), Math.round(h / 2), dy)
        } else {
          if (!step.selector) { performed = false; res.note = '没有给 selector' }
          else {
            const loc = await page.eval(LOCATE(step.selector))
            if (!loc || !loc.found) { performed = false; res.note = '找不到元素 ' + step.selector }
            else if (loc.error) { performed = false; res.note = loc.error }
            else if (!loc.visible) { performed = false; res.note = '元素不可见 ' + step.selector }
            else if (loc.disabled) { performed = false; res.note = '元素是禁用状态，点不了 ' + step.selector }
            else if (loc.coveredBy) { performed = false; res.note = '元素被别的元素挡住了（' + loc.coveredBy + '）' }
            else {
              res.target = step.selector + (loc.text ? '「' + loc.text + '」' : '')
              if (step.action === 'click') await page.click(loc.x, loc.y)
              else if (step.action === 'hover') await page.hover(loc.x, loc.y)
              else if (step.action === 'type') {
                if (!loc.editable) { performed = false; res.note = '这个元素看起来不是输入框：' + step.selector }
                else {
                  const focused = await page.eval(FOCUS_FOR_TYPE(step.selector))
                  if (!focused) { performed = false; res.note = '输入框没能获得焦点' }
                  else { await page.type(step.text || '') }
                }
              }
            }
          }
        }
      } catch (e) {
        if (e?.code === 'browser-transport' || e?.code === 'browser-launch') throw e
        performed = false
        res.note = String(e?.message || e).slice(0, 180)
      }
      if (res.action !== 'wait') {
        await sleep(STEP_WAIT)
        try { await page.eval('window.__dshDesign && window.__dshDesign.settle ? window.__dshDesign.settle() : true') } catch { /* 页面可能已经跳走 */ }
        await sleep(80)
      }
      const after = await snapshot(page)
      res.errors = page.errors.slice(errBase).map((x) => x.slice(0, 200))
      if (!performed) {
        res.ok = false
        res.changed = ''
      } else {
        const changed = diffState(before, after)
        res.changed = changed
        let expectOk = true
        if (step.expectText) {
          const yes = String(after.text || '').includes(step.expectText)
          res.expect = '期望页面出现「' + step.expectText + '」：' + (yes ? '出现' : '没出现')
          if (!yes) expectOk = false
        }
        if (step.expectSelector) {
          const hit = await page.eval(FIND_EXPECT(step.expectSelector))
          const yes = !!(hit && hit.found && hit.visible)
          res.expect = (res.expect ? res.expect + '；' : '') + '期望出现 ' + step.expectSelector + '：' + (yes ? '出现' : '没出现')
          if (!yes) expectOk = false
        }
        if (step.expectGone) {
          const hit = await page.eval(FIND_EXPECT(step.expectGone))
          const gone = !(hit && hit.found && hit.visible)
          res.expect = (res.expect ? res.expect + '；' : '') + '期望消失 ' + step.expectGone + '：' + (gone ? '已消失' : '还在')
          if (!gone) expectOk = false
        }
        if (res.errors.length) { res.ok = false; res.note = '操作后页面报错' }
        else if (!expectOk) { res.ok = false; res.note = res.note || '没有达到预期' }
        else if (!changed && res.action !== 'wait' && !step.allowNoChange) { res.ok = false; res.note = '操作后页面没有任何变化（点了没反应或状态没变）' }
        else if (!changed && res.action === 'key' && !step.allowNoChange) { res.ok = false; res.note = '按键后页面没有任何变化' }
        else { res.ok = true; res.note = changed ? '通过（' + changed + '）' : (res.action === 'wait' ? '等待完成' : '通过') }
      }
      if (!res.ok && out.shots.length < MAX_SHOTS) {
        try {
          const jpg = await page.shot({ format: 'jpeg' })
          if (jpg && jpg.length) out.shots.push({ key: screen.key, step: res.n, jpg, w, h })
        } catch { /* 截图失败不影响清单 */ }
      }
      out.results.push(res)
    }
    const allOk = out.results.every((r) => r.ok)
    if (out.visual && out.visual.status === 'missing' && allOk && out.visual.canSave && initialPng) {
      const file = baselinePath(targetKey, screen.key, w, h, dark)
      const r = saveBaseline(file, initialPng)
      if (r.ok) { out.visual = { status: 'saved', pct: 0, boxes: [], labels: [], threshold, note: '已保存当前画面为基准' }; out.visual.pending = out.visual.pending || [] }
      else out.visual = { status: 'error', pct: 0, boxes: [], labels: [], threshold, note: '基准保存失败：' + r.error }
    }
    // 失败步骤优先附图；其次视觉差异超过阈值时只裁差异区域；合计最多 MAX_SHOTS 张
    if (out.visual && out.visual.status === 'compared' && (out.visual.pct > threshold || forceImages) && out.shots.length < MAX_SHOTS && out.visual.png) {
      try {
        const boxes = out.visual.boxes && out.visual.boxes.length ? out.visual.boxes : [{ x: 0, y: 0, w: w, h: h }]
        const crops = await cropDiff(browser, out.visual.png, boxes, MAX_SHOTS - out.shots.length)
        crops.forEach((jpg, i) => out.shots.push({ key: screen.key, step: 'visual', part: i + 1, jpg, w, h }))
      } catch { /* 裁剪失败不影响清单 */ }
    }
  })
  if (out.visual) delete out.visual.png
  return out
}

export function formatWalk(rows, { stepsCount = 0, more = 0 } = {}) {
  const lines = []
  for (const row of rows) {
    if (row.error) { lines.push(row.key + '：走查失败（' + row.error + '）'); continue }
    if (row.inventory && !row.results.length) {
      lines.push('=== ' + row.key + ' 可交互元素（未提供 steps，没有执行操作） ===')
      if (!row.inventory.length) lines.push('这一屏没有找到可见的可交互元素。')
      else for (const it of row.inventory) lines.push('- ' + it.selector + '｜' + [it.tag, it.role, it.type].filter(Boolean).join('/') + (it.text ? '「' + it.text + '」' : '') + (it.disabled ? '（禁用）' : ''))
      continue
    }
    const ok = row.results.filter((r) => r.ok).length
    const bad = row.results.length - ok
    lines.push('=== ' + row.key + ' 走查 ' + row.results.length + ' 步：通过 ' + ok + '，有问题 ' + bad + ' ===')
    for (const r of row.results) {
      lines.push((r.ok ? '✓ ' : '✗ ') + r.n + '. ' + r.action + ' ' + (r.target || r.description || '') + ' → ' + r.note)
      if (r.expect) lines.push('    ' + r.expect)
      if (r.errors.length) lines.push('    页面报错：' + r.errors.join('；'))
    }
    const v = row.visual
    if (v) {
      if (v.status === 'saved') lines.push('视觉：' + (v.note || '已保存当前画面为基准'))
      else if (v.status === 'missing') lines.push('视觉：没有基准（传 visual=save 可保存当前画面为基准）')
      else if (v.status === 'error') lines.push('视觉：' + (v.note || '对比失败'))
      else if (v.status === 'compared') {
        const pct = Math.round((v.pct || 0) * 100) / 100
        const where = (v.labels || []).map((l, i) => (l && (l.sel || l.text) ? '区域 ' + (i + 1) + '：' + [l.sel, l.text ? '「' + l.text + '」' : ''].filter(Boolean).join(' ') : '')).filter(Boolean)
        const over = pct > v.threshold
        lines.push('视觉：与基准差异 ' + pct + '%' + (v.threshold ? '（阈值 ' + v.threshold + '%，' + (over ? '超过阈值' : '正常') + '）' : '') + (where.length ? '；主要差异：' + where.slice(0, 4).join('；') : ''))
        if (v.mismatch) lines.push('视觉：当前图尺寸与基准不一致（' + v.mismatch.join('x') + '）')
      }
    }
  }
  if (more) lines.push('还有 ' + more + ' 步未执行（超过单次上限）。')
  return lines.join('\n')
}
