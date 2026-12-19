/**
 * 视觉回归：把「屏 + 尺寸 + 深浅色」的视口首屏 PNG 与本地基准逐像素对比，只返回差异比例和差异区域；
 * 只有超过阈值或显式要求时才裁出差异区域的局部 JPEG 给模型看。基准存在本机缓存目录，不进设计目录、不提交。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'

export const DEFAULT_THRESHOLD = 1
export const VISUAL_MODES = ['auto', 'save', 'compare', 'off']

export function baselinesRoot(home = os.homedir()) {
  return path.join(home, '.dsh', 'cache', 'dsh-design-studio', 'baselines')
}

function targetKeyHash(targetKey) {
  return crypto.createHash('sha1').update(String(targetKey || '')).digest('hex').slice(0, 16)
}

/** 一屏一份基准的文件名：屏名里的路径分隔符和特殊字符换成下划线 */
export function baselineName(screenKey, w, h, dark) {
  const safe = String(screenKey || 'screen').replace(/[^\w.-]+/g, '_').slice(0, 80)
  return safe + '--' + w + 'x' + h + (dark ? '-dark' : '') + '.png'
}

export function baselinePath(targetKey, screenKey, w, h, dark, home = os.homedir()) {
  return path.join(baselinesRoot(home), targetKeyHash(targetKey), baselineName(screenKey, w, h, dark))
}

/** 读基准：不存在、损坏、宽高不符都当没有基准返回 null */
export function loadBaseline(file) {
  try {
    const buf = fs.readFileSync(file)
    if (buf.length < 24 || buf.readUInt32BE(0) !== 0x89504e47 || buf.toString('latin1', 12, 16) !== 'IHDR') return null
    const bw = buf.readUInt32BE(16), bh = buf.readUInt32BE(20)
    if (!bw || !bh) return null
    return buf
  } catch {
    return null
  }
}

/** 保存基准（先写临时文件再改名，避免写一半的 PNG 被下次当成基准） */
export function saveBaseline(file, png) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const tmp = file + '.' + process.pid + '.tmp'
    fs.writeFileSync(tmp, png)
    fs.renameSync(tmp, file)
    return { ok: true, savedAt: Date.now() }
  } catch (e) {
    return { ok: false, error: String(e && e.message ? e.message : e).slice(0, 160) }
  }
}

/** 在空白页里用 canvas 比对两张 PNG：逐像素 RGB 差 > 24 记为差异，16px 网格聚出前 6 个差异块 */
const DIFF_FN = `async (a, b) => {
  const load = (src) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('图片解不出来')); i.src = 'data:image/png;base64,' + src })
  const [A, B] = await Promise.all([load(a), load(b)])
  const w = A.width, h = A.height
  if (B.width !== w || B.height !== h) return { pct: 100, boxes: [], w, h, mismatch: [B.width, B.height] }
  const c = document.createElement('canvas')
  c.width = w; c.height = h
  const g = c.getContext('2d', { willReadFrequently: true })
  g.drawImage(A, 0, 0)
  const da = g.getImageData(0, 0, w, h).data
  g.clearRect(0, 0, w, h)
  g.drawImage(B, 0, 0)
  const db = g.getImageData(0, 0, w, h).data
  const CELL = 16
  const cw = Math.ceil(w / CELL), ch = Math.ceil(h / CELL)
  const cells = new Float32Array(cw * ch)
  let bad = 0
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4
      if (Math.abs(da[i] - db[i]) + Math.abs(da[i + 1] - db[i + 1]) + Math.abs(da[i + 2] - db[i + 2]) > 24) {
        bad++
        cells[((y / CELL) | 0) * cw + ((x / CELL) | 0)]++
      }
    }
  }
  const on = (i) => cells[i] / (CELL * CELL) > 0.12
  const seen = new Uint8Array(cw * ch)
  const boxes = []
  for (let i = 0; i < cw * ch; i++) {
    if (seen[i] || !on(i)) continue
    const q = [i]
    seen[i] = 1
    let x0 = cw, y0 = ch, x1 = 0, y1 = 0, score = 0
    while (q.length) {
      const j = q.pop()
      const x = j % cw, y = (j / cw) | 0
      score += cells[j]
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y)
      for (const [nx, ny] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) {
        if (nx < 0 || ny < 0 || nx >= cw || ny >= ch) continue
        const k = ny * cw + nx
        if (!seen[k] && on(k)) { seen[k] = 1; q.push(k) }
      }
    }
    if (score >= 120) boxes.push({ x: x0 * CELL, y: y0 * CELL, w: Math.min(w, (x1 + 1) * CELL) - x0 * CELL, h: Math.min(h, (y1 + 1) * CELL) - y0 * CELL, score })
  }
  boxes.sort((p, q) => q.score - p.score)
  return { pct: (bad / (w * h)) * 100, boxes: boxes.slice(0, 6).map(({ x, y, w, h, score }) => ({ x, y, w, h })), w, h }
}`

export async function comparePixels(browser, baselinePng, currentPng) {
  const r = await browser.withPage({ url: 'about:blank', w: 200, h: 200 }, (page) => page.eval('(' + DIFF_FN + ')(' + JSON.stringify(baselinePng.toString('base64')) + ', ' + JSON.stringify(currentPng.toString('base64')) + ')'))
  return r || { pct: 0, boxes: [], w: 0, h: 0 }
}

/** 从当前 PNG 里裁出差异区域附近的局部图（最多 max 张，单张最长边不超过 720px），返回 JPEG Buffer */
const CROP_FN = `async (src, boxes, max) => {
  const load = (s) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('图片解不出来')); i.src = 'data:image/png;base64,' + s })
  const img = await load(src)
  const out = []
  for (const bx of boxes.slice(0, max)) {
    const PAD = 16
    const x = Math.max(0, bx.x - PAD), y = Math.max(0, bx.y - PAD)
    const w = Math.min(img.width - x, bx.w + PAD * 2), h = Math.min(img.height - y, bx.h + PAD * 2)
    const s = Math.min(1, 720 / Math.max(w, h))
    const c = document.createElement('canvas')
    c.width = Math.max(1, Math.round(w * s)); c.height = Math.max(1, Math.round(h * s))
    const g = c.getContext('2d')
    g.drawImage(img, x, y, w, h, 0, 0, c.width, c.height)
    g.strokeStyle = '#e8382f'
    g.lineWidth = 2
    g.strokeRect(1, 1, c.width - 2, c.height - 2)
    out.push(c.toDataURL('image/jpeg', 0.8).split(',')[1])
  }
  return out
}`

export async function cropDiff(browser, png, boxes, max = 2) {
  if (!boxes || !boxes.length) return []
  const list = await browser.withPage({ url: 'about:blank', w: 200, h: 200 }, (page) => page.eval('(' + CROP_FN + ')(' + JSON.stringify(png.toString('base64')) + ', ' + JSON.stringify(boxes) + ', ' + max + ')'))
  return (Array.isArray(list) ? list : []).map((b64) => Buffer.from(b64, 'base64')).filter((buf) => buf.length)
}
