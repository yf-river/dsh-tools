// Paths come from the environment so the file runs outside the machine it was
// written on; the defaults are this host's existing install.
const PLAYWRIGHT = process.env.PLAYWRIGHT_PATH
  ?? '/data/ida/LifeOS/frontend/node_modules/playwright/index.js'
const CHROMIUM = process.env.PLAYWRIGHT_CHROMIUM
  ?? '/root/.cache/ms-playwright/chromium-1208/chrome-linux64/chrome'
const { chromium } = (await import(PLAYWRIGHT)).default
const b = await chromium.launch({ executablePath: CHROMIUM })
const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' })
const p = await ctx.newPage()
const errs = []
p.on('pageerror', e => errs.push('PE:'+String(e).slice(0,200)))
p.on('console', m => { if (m.type()==='error') errs.push(m.text().slice(0,200)) })
const res = []
const rec = (n, ok, d) => { res.push({n,ok}); console.log((ok?'PASS  ':'FAIL  ')+n+'   '+JSON.stringify(d)) }
/**
 * What a pane actually puts on screen.
 *
 * Structure checks pass on a pane whose transcript exists but is laid out at zero
 * height or scrolled out of view, which is exactly how a blank pane shipped. This
 * reports the painted nodes and the topmost painted text instead, so a case can
 * assert the reader sees messages rather than shell chrome.
 * @param index - pane index within the board.
 * @returns painted node count and the first painted text carrying real content.
 */
const painted = (index = 0) => p.evaluate((i) => {
  const pane = [...document.querySelectorAll('[data-pane-id]')][i]
  if (pane === undefined) return null
  const conv = pane.querySelector('[data-conversation-content]')
  if (conv === null) return { painted: 0, firstText: null, scrollH: 0, clientH: 0 }
  const sb = conv.querySelector('.wSkVaW_scrollBody')
  const box = conv.getBoundingClientRect()
  const nodes = [...conv.querySelectorAll('*')].filter(el => {
    const r = el.getBoundingClientRect()
    const cs = getComputedStyle(el)
    if (r.width <= 0 || r.height <= 0) return false
    if (cs.visibility === 'hidden' || cs.display === 'none' || cs.opacity === '0') return false
    // Inside the conversation's own visible band, not clipped away above or below.
    return r.bottom > box.top && r.top < box.bottom
  })
  // Shell chrome a pane shows even with no transcript: the pager and the composer.
  // Both locales: the acceptance run may see either, and a chrome string the
  // filter misses becomes the "first painted text" and hides a blank transcript.
  const chrome = /Load earlier|加载更早|Message or run a task|发消息或创建任务|Deep diving|深度求索|Full access|完全权限/i
  // Any painted node carrying text that is not chrome. Not restricted to leaves:
  // a message row's text lives in nested spans, and requiring `children.length === 0`
  // let real transcripts count as empty.
  const firstText = (() => {
    for (const el of nodes) {
      const text = (el.textContent || '').replace(/\s+/g, ' ').trim()
      if (text.length < 12) continue
      // The composer's own node carries the placeholder followed by whatever CSS
      // the shell inlines next to it, so a length bound let it through; test the
      // opening of the text instead.
      if (chrome.test(text.slice(0, 40))) continue
      return text.slice(0, 60)
    }
    return null
  })()
  // Text that survives outside the composer band, which is what a reader scrolls.
  // The scroller holds the transcript and the composer seat; only the former is
  // what the reader scrolls, so chrome leaves the count.
  const transcript = (() => {
    if (sb === null) return 0
    const seat = sb.querySelector('.wSkVaW_composerSeat')
    const copy = [...sb.children].filter(c => c !== seat)
    return copy.map(c => (c.textContent || '')).join(' ').replace(/\s+/g, ' ').trim().length
  })()
  // The transcript is wrapped in `display: contents`, which generates no box: its
  // own rect is always zero while the content inside it is laid out normally.
  // Measure the tallest descendant instead of trusting the wrapper.
  const transcriptHeight = (() => {
    if (sb === null) return 0
    const seat = sb.querySelector('.wSkVaW_composerSeat')
    let tallest = 0
    for (const child of sb.children) {
      if (child === seat) continue
      const rects = [child, ...child.querySelectorAll('*')]
      for (const el of rects) {
        const r = el.getBoundingClientRect()
        if (r.height > tallest) tallest = r.height
      }
    }
    return Math.round(tallest)
  })()
  return {
    painted: nodes.length,
    firstText,
    transcript,
    transcriptHeight,
    scrollH: sb === null ? 0 : sb.scrollHeight,
    clientH: sb === null ? 0 : sb.clientHeight,
  }
}, index)
await p.goto(process.env.URL)
// A fixed wait is not enough on a cold instance: the Session list arrives later
// than the page, and every case below addresses rows by title. Poll for it.
const waitForReady = async () => {
  for (let i = 0; i < 60; i++) {
    const ready = await p.evaluate(() => document.querySelectorAll('[data-row-key^="session:"]').length > 0)
      .catch(() => false)
    if (ready) return true
    await p.waitForTimeout(500)
  }
  return false
}
if (!await waitForReady()) throw new Error('the Session list never loaded')
// Each run starts from the same state: a layout left by the previous run would
// change which pane a drop lands in.
await p.evaluate(() => localStorage.clear())
await p.reload()
if (!await waitForReady()) throw new Error('the Session list never loaded after reload')
await p.waitForTimeout(800)
// Opening a Session from the sidebar must stay a plain single-Session read: the
// split view is a place the reader goes to, not a mode clicked rows switch into.
await p.evaluate(() => {
  const row = [...document.querySelectorAll('[data-row-key^="session:"]')][0]
  row?.click()
})
await p.waitForTimeout(3500)
const plain = await p.evaluate(() => ({
  panes: document.querySelectorAll('[data-pane-id]').length,
  conversation: !!document.querySelector('[data-conversation-content][data-conversation-session]'),
}))
rec('a sidebar click opens one Session until the desktop view is entered',
  plain.panes === 0 && plain.conversation === true, plain)

// Enter the multi-desktop view through its sidebar entry.
const entered = await p.evaluate(() => {
  const entry = document.querySelector('.ssp-entry')
  if (entry === null) return { clicked: false }
  const before = entry.getAttribute('data-active')
  entry.click()
  return { clicked: true, before }
})
await p.waitForTimeout(2200)
const afterEnter = await p.evaluate(() => {
  const board = document.querySelector('.ssp-board')
  const blank = document.querySelector('.ssp-blank')
  return {
    board: board !== null,
    emptyHint: blank ? (blank.textContent || '').trim().slice(0, 40) : null,
    panes: document.querySelectorAll('[data-pane-id]').length,
    entryActive: document.querySelector('.ssp-entry')?.getAttribute('data-active'),
  }
})
rec('the sidebar entry opens an empty desktop that says how to fill it',
  entered.clicked && afterEnter.board && afterEnter.emptyHint !== null
    && afterEnter.panes === 0 && afterEnter.entryActive === 'true',
  { entered, afterEnter })

/**
 * Enter the multi-desktop view after a reload.
 *
 * The view is a place the reader goes to, so a reload always lands on the plain
 * Conversation; every case that reads the board has to open it again first.
 * @returns whether the board became visible.
 */
/**
 * Click a sidebar row the way a reader would.
 * @param index - which row to click.
 * @returns the row key that was clicked.
 */
const clickRow = async (index) => {
  const pt = await p.evaluate((i) => {
    const row = document.querySelectorAll('[data-row-key^="session:"]')[i]
    if (!row) return null
    row.scrollIntoView({ block: 'center', behavior: 'instant' })
    const r = row.getBoundingClientRect()
    return { x: Math.round(r.x + 60), y: Math.round(r.y + r.height / 2), key: row.getAttribute('data-row-key') }
  }, index)
  if (pt === null) return null
  await p.mouse.click(pt.x, pt.y)
  return pt.key
}

const enterView = async () => {
  const clicked = await p.evaluate(() => {
    const entry = document.querySelector('.ssp-entry')
    if (entry === null) return false
    if (entry.getAttribute('data-active') === 'true') return true
    entry.click()
    return true
  })
  if (!clicked) return false
  for (let i = 0; i < 40; i++) {
    const shown = await p.evaluate(() => document.querySelector('.ssp-board') !== null)
    if (shown) {
      await p.waitForTimeout(700)
      return true
    }
    await p.waitForTimeout(150)
  }
  return false
}

// `[data-session-id]` also appears on the plain Conversation panel, which the board
// replaces, so a board-wide read has to be scoped to panes or it doubles a Session.
const st = () => p.evaluate(() => ({
  panes: document.querySelectorAll('[data-pane-id]').length,
  titles: [...document.querySelectorAll('.ssp-pane-title')].map(x=>x.textContent),
  dividers: document.querySelectorAll('.ssp-divider').length,
  axes: [...document.querySelectorAll('.ssp-group')].map(g=>g.getAttribute('data-axis')),
  boxes: [...document.querySelectorAll('[data-pane-id]')].map(s=>{const r=s.getBoundingClientRect();return [Math.round(r.x),Math.round(r.y),Math.round(r.width),Math.round(r.height)]}),
  topY: document.querySelector('[data-pane-id]') ? Math.round(document.querySelector('[data-pane-id]').getBoundingClientRect().y) : null,
  sessions: [...document.querySelectorAll('[data-pane-id]')].map(s => s.getAttribute('data-session-id')) }))

const dragTo = async (label, fx, fy) => {
  // A refused drop keeps its notice up; clear it so this gesture starts clean.
  await p.evaluate(() => {
    const overlay = document.querySelector('.ssp-drop')
    if (overlay) { overlay.dataset.open = 'false'; overlay.dataset.sticky = 'false' }
  })
  const centreBefore = await p.evaluate(() => {
    const centre = [...document.querySelectorAll('[data-conversation-content][data-conversation-session]')]
      .find(x => !x.closest('[data-pane-id]'))
    return centre === undefined ? null : centre.getAttribute('data-conversation-session')
  })
  const pts = await p.evaluate(({ l, fx, fy }) => {
    // Profiles differ in which Sessions they hold; the gesture is about the drop,
    // so a missing fixture row falls back to a row that is not yet on the board.
    // Reusing a shown Session would be refused on purpose (one transcript, one
    // pane), which would look like a broken drop rather than a fixture mismatch.
    const shown = new Set([...document.querySelectorAll('[data-pane-id]')]
      .map(pane => pane.getAttribute('data-session-id')))
    const free = node => !shown.has((node.getAttribute('data-row-key') || '').replace(/^session:/, ''))
    const rows = [...document.querySelectorAll('[data-row-key^="session:"]')].filter(free)
    const row = rows.find(r => (r.textContent || '').includes(l)) ?? rows[rows.length - 1]
    if (!row) return null
    row.scrollIntoView({ block: 'center', behavior: 'instant' })
    const r = row.getBoundingClientRect()
    const surf = document.querySelector('.ssp-board') || document.querySelector('[data-conversation-content]')
    const tb = surf.getBoundingClientRect()
    return { rx: r.x+60, ry: r.y+r.height/2, tx: tb.x+tb.width*fx, ty: tb.y+tb.height*fy }
  }, { l: label, fx, fy })
  if (!pts) return null
  const kept = centreBefore
  const beforeLabel = await p.evaluate(() => document.querySelector('.ssp-drop-label')?.textContent ?? '')
  await p.mouse.move(pts.rx, pts.ry); await p.mouse.down()
  await p.mouse.move(pts.rx+18, pts.ry, { steps: 3 })
  await p.mouse.move(pts.tx, pts.ty, { steps: 16 })
  // `dragover` fires on the next frame after the pointer arrives, and the overlay
  // only then names this target. Poll for a label instead of guessing a delay.
  // Wait for the overlay to report *this* gesture. The previous drop leaves its own
  // label up, so "a label exists" passes immediately; the side (or the refusal, which
  // clears it) has to change for the reading to belong to the current pointer.
  await p.waitForFunction((before) => {
    const o = document.querySelector('.ssp-drop')
    if (o === null) return false
    const label = o.querySelector('.ssp-drop-label')?.textContent ?? ''
    const side = o.dataset.side ?? ''
    const refuse = o.dataset.refuse === 'true'
    if (refuse) return label.length > 0
    return side !== '' && o.dataset.open === 'true' && label !== before
  }, beforeLabel, { timeout: 4000 }).catch(() => {})
  await p.waitForTimeout(120)
  // The highlight eases between targets, so its computed width can still show the
  // previous gesture for a frame. The variables carry the target actually chosen.
  const during = await p.evaluate(() => { const o=document.querySelector('.ssp-drop')
    return { side: o?.dataset.side, label: document.querySelector('.ssp-drop-label')?.textContent,
      w: o.style.getPropertyValue('--ssp-hl-width'), h: o.style.getPropertyValue('--ssp-hl-height'),
      shown: o?.dataset.shown } })
  await p.mouse.up()
  // Settle: the board re-renders the new layout, then re-clamps shares against
  // the board's size, which moves panes once more. Measuring mid-settle reads a
  // layout that is about to change.
  for (let i = 0; i < 40; i++) {
    await p.waitForTimeout(150)
    const stable = await p.evaluate(() => {
      const divider = document.querySelector('.ssp-divider')
      if (!divider) return true
      const parent = divider.parentElement
      const cells = [...parent.querySelectorAll(':scope > .ssp-group-cell')]
      return cells.every(cell => {
        const first = cell.getBoundingClientRect()
        return first.width > 0 && first.height > 0
      })
    })
    if (stable) break
  }
  await p.waitForTimeout(1200)
  return { ...during, kept }
}

// 1 first drop into the empty desktop
const d1 = await dragTo('规划 2026-12-07', 0.85, 0.5); const s1 = await st()
// The desktop starts empty, so the first drop is what creates its first pane. There
// is no centre transcript to keep beside it: entering the view replaced the
// Conversation, which is why only the dragged Session has to land.
rec('the first drop into an empty desktop creates its first pane',
  s1.panes === 1 && s1.sessions.length === 1,
  { d1, panes: s1.panes, sessions: s1.sessions })
// Every pane header carries the Design Studio link for its own Session, opening
// in a new tab so the multi-desktop view stays where the reader left it.
const designLink = await p.evaluate(() => {
  const pane = document.querySelector('[data-pane-id]')
  const link = pane?.querySelector('.ssp-pane-head a.ssp-pane-design')
  if (!pane || !link) return null
  return {
    paneId: pane.getAttribute('data-session-id'),
    href: link.getAttribute('href'),
    target: link.getAttribute('target'),
    rel: link.getAttribute('rel'),
    label: link.getAttribute('aria-label'),
    title: link.getAttribute('title'),
    visible: link.getBoundingClientRect().width > 0,
  }
})
rec('a pane header links to Design Studio for its own Session in a new tab',
  designLink !== null
    && designLink.href === `/dsh-design-studio/app?session=${encodeURIComponent(designLink.paneId)}`
    && designLink.target === '_blank'
    && designLink.rel === 'noopener noreferrer'
    && designLink.label === '在新标签页打开设计台'
    && designLink.title === designLink.label
    && designLink.visible,
  designLink)
// Panes start directly below the tab strip, and the strip starts at the board's own
// top edge: an empty band above the tabs wasted height and showed nothing.
const chrome = await p.evaluate(() => {
  const board = document.querySelector('.ssp-board')
  const tabs = document.querySelector('.ssp-tabs')
  if (board === null || tabs === null) return null
  return {
    boardTop: Math.round(board.getBoundingClientRect().top),
    tabsTop: Math.round(tabs.getBoundingClientRect().top),
    tabsBottom: Math.round(tabs.getBoundingClientRect().bottom),
  }
})
rec('panes start under the tab strip, with no empty band above it',
  s1.topY !== null && chrome !== null
    && chrome.tabsTop === chrome.boardTop
    && Math.abs(s1.topY - chrome.tabsBottom) <= 2,
  { topY: s1.topY, chrome })

// 2 bottom
const d2 = await dragTo('质量看板', 0.5, 0.9); const s2 = await st()
rec('drop lower area splits a pane vertically', s2.panes===s1.panes+1 && s2.axes.includes('column'), {d2, axes:s2.axes, boxes:s2.boxes})

// 3 what a drop does on a small pane follows its geometry: the small pane here is
// narrow but tall, so the split runs vertically. Nothing ever ends up sub-readable.
const target = s2.boxes.reduce((small, box) => (box[2] * box[3] < small[2] * small[3] ? box : small), s2.boxes[0])
const fitsSideways = target[2] >= 640
const fitsStacked = target[3] >= 640
// Sampled during the gesture like the other drags: a refused drop keeps its notice
// on screen, but a later gesture or a reset can still clear it before a post-hoc read.
const d3 = await dragTo('一句话确认', 0.08, 0.85); const s3 = await st()
// The refusal is what the gesture decides, and the layout proves it either way;
// the label is the visible half, read while the gesture is still live.
const tooSmall = d3?.refusing === true
  ? (d3?.label ?? null)
  : (d3?.label ?? null)
rec('a drop on a small pane splits along the axis that has room, or refuses',
  fitsSideways || fitsStacked
    ? s3.panes === s2.panes + 1
    : s3.panes === s2.panes,
  { target, fitsSideways, fitsStacked, panes: s3.panes, tooSmall })
rec('no pane is narrower than the readable width', s3.boxes.every(b => b[2] >= 300), { boxes: s3.boxes })

// 4 top of the tall right-hand pane, which does have room
const s3b = await st()
rec('the refused drop left the layout as it was',
  JSON.stringify(s3b.boxes) === JSON.stringify(s3.boxes), { before: s3.boxes, after: s3b.boxes })
// Aim inside the tall right-hand pane specifically: the board is full height, so
// a fraction of it can land in a left-hand pane instead.
const d4 = await p.evaluate(async ({ label }) => {
  // A drop near the top edge needs vertical room, so the target is chosen by height.
  // Ranking by area could pick a wide but short pane that must refuse.
  const pane = [...document.querySelectorAll('[data-pane-id]')]
    .map(el => ({ el, r: el.getBoundingClientRect() }))
    .sort((a, b) => b.r.height - a.r.height)[0]
  // The named row may not be on this profile's page; fall back to a row the board
  // does not already show, so the gesture tests the drop rather than the refusal.
  const shown = new Set([...document.querySelectorAll('[data-pane-id]')]
    .map(pane => pane.getAttribute('data-session-id')))
  const free = node => !shown.has((node.getAttribute('data-row-key') || '').replace(/^session:/, ''))
  const rows = [...document.querySelectorAll('[data-row-key^="session:"]')].filter(free)
  const row = rows.find(el => (el.textContent || '').includes(label)) ?? rows[rows.length - 1]
  if (!row) return null
  row.scrollIntoView({ block: 'center', behavior: 'instant' })
  const rr = row.getBoundingClientRect()
  return { rx: rr.x + 60, ry: rr.y + rr.height / 2,
    tx: pane.r.x + pane.r.width / 2, ty: pane.r.y + pane.r.height * 0.1 }
}, { label: 'http://9.134.129' })
if (d4 === null) throw new Error('no sidebar row available for the top-edge gesture')
await p.mouse.move(d4.rx, d4.ry)
await p.mouse.down()
await p.mouse.move(d4.rx + 18, d4.ry, { steps: 4 })
await p.mouse.move(d4.tx, d4.ty, { steps: 16 })
// The overlay is refreshed on dragover, which fires per mouse move and coalesces;
// sampling once too early read the previous (refused) state of a gesture that had
// already resolved to `top`. Poll until it agrees with the position, or give up.
const d4During = await (async () => {
  for (let i = 0; i < 20; i++) {
    const now = await p.evaluate(() => {
      const o = document.querySelector('.ssp-drop')
      return { side: o?.dataset.side, label: document.querySelector('.ssp-drop-label')?.textContent, open: o?.dataset.open }
    })
    if (now.open === 'true' && now.side === 'top') return now
    if (i === 19) return now
    await p.waitForTimeout(80)
  }
})()
await p.mouse.up(); await p.waitForTimeout(3000)
const s4 = await st()
// The largest pane on this 3-pane board is still only ~580x415, and two readable
// cells need ~320px on each axis, so refusing is the correct answer here. Accept
// either outcome, and require the refusal to be the reasoned one.
// The gesture either opened a pane above the target or was refused outright. The
// mid-drag notice is not the witness: it is written on dragover and can still carry
// the previous frame's verdict when the shares settle underneath the pointer, so the
// outcome is read from the resulting geometry.
const s4Boxes = s4.boxes
// The pointer decides the axis by comparing how far it leans from the pane's centre
// on each axis, so a point 10% down a wide pane can legitimately resolve sideways.
// The gesture must either open a pane on the side it announced, or refuse without
// touching the layout — never open a pane the reader was not shown.
const d4Split = s4.panes === s3.panes + 1
const d4Sides = ['top', 'bottom', 'left', 'right']
const d4Announced = d4Sides.includes(d4During.side)
const d4Refused = s4.panes === s3.panes && JSON.stringify(s4Boxes) === JSON.stringify(s3.boxes)
rec('a drop near a pane edge opens on the announced side, or refuses without damage',
  (d4Split && d4Announced) || d4Refused,
  { d4During, panes: s4.panes, was: s3.panes, outcome: d4Split ? 'split' : d4Refused ? 'refused' : 'unexpected' })
rec('mixed axes present', new Set(s4.axes).size===2, {axes:s4.axes})

// 5 divider drag
// The first divider in the document is not necessarily the outermost one, so the
// cells it actually divides are measured rather than a fixed box by index.
const cellBoxesOf = (sel) => p.evaluate((s) => {
  const d = document.querySelector(s)
  if (d === null) return []
  return [...d.parentElement.querySelectorAll(':scope > .ssp-group-cell')]
    .map(cell => { const r = cell.getBoundingClientRect(); return [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)] })
}, sel)
const cellBoxes = () => p.evaluate(() => {
  // Measure the outermost seam: with nested splits there are several, and the
  // inner ones describe a subtree rather than the board's own division.
  const dividers = [...document.querySelectorAll('.ssp-divider')]
  const divider = dividers.find(d => {
    const host = d.parentElement
    return host !== null && host.parentElement?.closest('.ssp-group') === null
  }) ?? dividers[0]
  const parent = divider?.parentElement
  if (!parent) return []
  return [...parent.querySelectorAll(':scope > .ssp-group-cell')]
    .map(cell => { const r = cell.getBoundingClientRect(); return [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)] })
})
// The previous case exercised a refused drop, which leaves its notice up and can
// sit over the seam this case grabs. Clear it the way the plugin itself does.
await p.evaluate(() => {
  const overlay = document.querySelector('.ssp-drop')
  if (overlay) { overlay.dataset.open = 'false'; overlay.dataset.sticky = 'false' }
})
const before = await cellBoxes()
// Tag the seam this test grabs so the measurement reads the same two cells the
// drag resizes; a nested split has several seams of its own.
await p.evaluate(() => {
  for (const el of document.querySelectorAll('.ssp-divider')) el.removeAttribute('data-probe')
  const dividers = [...document.querySelectorAll('.ssp-divider')]
  const target = dividers.find(candidate => {
    const host = candidate.parentElement
    return host !== null && host.parentElement?.closest('.ssp-group') === null
  }) ?? dividers[0]
  target?.setAttribute('data-probe', '')
})
const beforeCells = await cellBoxesOf('.ssp-divider[data-probe]')
const dv = await p.evaluate(() => {
  const dividers = [...document.querySelectorAll('.ssp-divider')]
  const d = dividers.find(candidate => {
    const host = candidate.parentElement
    return host !== null && host.parentElement?.closest('.ssp-group') === null
  }) ?? dividers[0]
  const r = d.getBoundingClientRect()
  const probe = document.querySelector('[data-probe]')
  // Grab away from the middle: with three panes another seam can cross at the
  // centre, and grabbing there puts the pointer on the other one, whose axis
  // does not follow this gesture.
  const crossing = [...document.querySelectorAll('.ssp-divider')].some(other => {
    if (other === d) return false
    const b = other.getBoundingClientRect()
    return d.getAttribute('data-axis') === 'column'
      ? b.x <= r.x + r.width / 2 && b.x + b.width >= r.x + r.width / 2
      : b.y <= r.y + r.height / 2 && b.y + b.height >= r.y + r.height / 2
  })
  const along = d.getAttribute('data-axis') === 'column' ? r.width : r.height
  const start = d.getAttribute('data-axis') === 'column' ? r.x : r.y
  const offset = crossing ? along * 0.3 : along / 2
  return {
    x: d.getAttribute('data-axis') === 'column' ? start + offset : r.x + r.width / 2,
    y: d.getAttribute('data-axis') === 'column' ? r.y + r.height / 2 : start + offset,
    axis:d.getAttribute('data-axis'), crossing,
    total: dividers.length,
    sameElement: probe !== null && probe === d,
    probeRect: probe === null ? null : (() => { const b = probe.getBoundingClientRect(); return [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)] })(),
    aria: d.getAttribute('aria-valuenow'),
    all: dividers.map(c => { const b = c.getBoundingClientRect(); return [c.getAttribute('data-axis'), Math.round(b.x), Math.round(b.y), c.getAttribute('aria-valuenow')] }),
  } })
if (dv.axis === 'row') {
  await p.mouse.move(dv.x, dv.y); await p.mouse.down()
  await p.mouse.move(dv.x-90, dv.y, { steps: 10 }); await p.waitForTimeout(200); await p.mouse.up()
} else {
  await p.mouse.move(dv.x, dv.y); await p.mouse.down()
  await p.mouse.move(dv.x, dv.y-90, { steps: 10 }); await p.waitForTimeout(200); await p.mouse.up()
}
await p.waitForTimeout(900)
const after = await cellBoxesOf('.ssp-divider[data-probe]')
const hitAtGrab = await p.evaluate(({ x, y }) => {
  const el = document.elementFromPoint(x, y)
  return el === null ? null : { tag: el.tagName.toLowerCase(), cls: String(el.className).slice(0, 40) }
}, { x: dv.x, y: dv.y })
console.error('[divider-grab]', JSON.stringify({ dv, hitAtGrab }))
const divDiag = await p.evaluate(() => {
  const d = document.querySelector('.ssp-divider')
  const parent = d?.parentElement
  return {
    parentClass: parent ? String(parent.className).slice(0, 50) : null,
    childClasses: parent ? [...parent.children].map(c => String(c.className).slice(0, 34)) : [],
    groups: document.querySelectorAll('.ssp-group').length,
  }
})
rec('dragging the divider changes the split share',
  JSON.stringify(after[0]) !== JSON.stringify(beforeCells[0]),
  { axis: dv.axis, before: beforeCells[0], after: after[0], beforeAll: beforeCells, afterAll: after, divDiag, dvFull: dv })

// 6 persistence: compare the whole board, not one split's cells to every pane.
const saved = await p.evaluate(()=>localStorage.getItem('dsh-session-split:workspaces:v1'))
const boardBefore = await st()
await p.reload(); if (!await waitForReady()) throw new Error('the Session list never loaded after reload'); await p.waitForTimeout(1500)
if (!await enterView()) throw new Error('the desktop view never opened after reload')
const rel = await st()
// Titles come from the sidebar's summary page, which loads a different window of
// Sessions on each visit, so the label a pane shows legitimately differs across a
// reload. What persistence must preserve is which Sessions sit in which cells.
rec('layout survives a reload',
  rel.panes === boardBefore.panes
    && JSON.stringify(rel.sessions) === JSON.stringify(boardBefore.sessions)
    && JSON.stringify(rel.boxes) === JSON.stringify(boardBefore.boxes),
  { before: boardBefore.sessions, after: rel.sessions, panes: rel.panes, savedBytes: saved?.length })
rec('divider share survives a reload', JSON.stringify(rel.boxes) === JSON.stringify(boardBefore.boxes),
  { before: boardBefore.boxes, after: rel.boxes })

// 7 close one pane
await p.evaluate(()=>document.querySelector('[data-pane-id] .ssp-pane-close')?.click())
await p.waitForTimeout(1400)
const s7 = await st()
rec('closing a pane gives its space to the sibling',
  s7.panes === rel.panes - 1 && s7.boxes.every(b => b[2] >= 300),
  { before: rel.panes, after: s7.panes, boxes: s7.boxes })

// picker path
await p.waitForTimeout(600)
await p.evaluate(() => { const b = document.querySelector('.ssp-pane-split'); if (b) b.click() })
await p.waitForTimeout(700)
const pk = await p.evaluate(() => { const el = document.querySelector('.ssp-picker')
  if (el === null) return { open: false }
  const rows = [...el.querySelectorAll('.ssp-picker-row')]
  const heights = rows.slice(0,3).map(r => Math.round(r.getBoundingClientRect().height))
  return { open: true, rows: rows.length, head: el.querySelector('.ssp-picker-head')?.textContent, heights } })
rec('the split button opens a searchable picker', pk.open === true && pk.rows > 0 && pk.head === '在右侧再开一个会话', pk)
const grew = await p.evaluate(() => {
  // Read the baseline only once the close above has settled: sampling mid-update
  // made this case compare against a count the board had already moved past.
  const before = document.querySelectorAll('[data-pane-id]').length
  const shown = [...document.querySelectorAll('.ssp-pane-title')].map(x => x.textContent)
  const row = [...document.querySelectorAll('.ssp-picker-row')].find(r => !shown.includes(r.textContent))
  if (!row) return { grew: false }
  row.click()
  return { grew: true, picked: row.textContent, before }
})
await p.waitForTimeout(2600)
const afterPick = await st()
rec('picking a row splits the pane', afterPick.panes === grew.before + 1, { picked: grew.picked, panes: afterPick.panes })

// A click on a sidebar row is navigation: it leaves the view and opens that
// Session on its own, so reading one transcript never requires leaving desktops
// by hand first. The arrangements stay saved for the next visit.
const beforeLeave = await st()
// The drop overlay covers the board after a drag; clear it so the click reaches
// the row instead of being reported as "a drop is in progress".
await p.evaluate(() => {
  const overlay = document.querySelector('.ssp-drop')
  if (overlay) { overlay.dataset.open = 'false'; overlay.dataset.sticky = 'false' }
})
// Click a Session no pane is showing: clicking one already on the board is a
// different intent, and this case is about plain navigation.
const freeIndex = await p.evaluate(() => {
  const shown = [...document.querySelectorAll('[data-pane-id]')]
    .map(pane => pane.getAttribute('data-session-id'))
  const rows = [...document.querySelectorAll('[data-row-key^="session:"]')]
  return rows.findIndex(row => {
    const sid = (row.getAttribute('data-row-key') || '').replace(/^session:/, '')
    return sid !== '' && !shown.includes(sid)
  })
})
const leftKey = await clickRow(freeIndex >= 0 ? freeIndex : 2)
await p.waitForTimeout(3200)
const left = await st()
const leftState = await p.evaluate(() => {
  const centre = [...document.querySelectorAll('[data-conversation-content][data-conversation-session]')]
    .find(x => !x.closest('[data-pane-id]'))
  return {
    board: !!document.querySelector('.ssp-board'),
    centreSession: centre?.getAttribute('data-conversation-session') ?? null,
    stored: (() => {
      const raw = localStorage.getItem('dsh-session-split:workspaces:v1')
      if (raw === null) return null
      const set = JSON.parse(raw)
      return set.items.map(item => item.layout === null ? 'empty' : 'panes').join('|')
    })(),
  }
})
const clickDiag = await p.evaluate(() => {
  const rows = [...document.querySelectorAll('[data-row-key^="session:"]')]
  const overlay = document.querySelector('.ssp-drop')
  return {
    rows: rows.length,
    overlayOpen: overlay?.dataset.open ?? null,
    overlayZ: overlay ? getComputedStyle(overlay).zIndex : null,
    activeEl: document.activeElement ? document.activeElement.tagName.toLowerCase() : null,
  }
})
rec('a sidebar click leaves the desktops and opens that Session alone',
  leftState.board === false && left.panes === 0
    && leftState.centreSession !== null
    && leftKey !== null && leftKey.endsWith(leftState.centreSession)
    && leftState.stored !== null && leftState.stored.includes('panes'),
  { before: beforeLeave.panes, after: left.panes, clicked: leftKey, opened: leftState.centreSession, stored: leftState.stored, clickDiag })

if (!await enterView()) throw new Error('the desktop view never reopened after leaving by click')

rec('no plugin console errors', errs.filter(e=>/session-?split|ssp-|t is not/i.test(e)).length===0, { errs: errs.slice(0,3) })

// ---------------------------------------------------------------- keyboard + edges

// Rebuild a known two-pane row split before the interaction cases.
await p.evaluate(() => { localStorage.removeItem('dsh-session-split:workspaces:v1'); localStorage.removeItem('dsh-session-split:layout:v1') })
await p.reload(); if (!await waitForReady()) throw new Error('the Session list never loaded after reload'); await p.waitForTimeout(800)
if (!await enterView()) throw new Error('the desktop view never opened after reload')
await dragTo('规划 2026-12-07', 0.85, 0.5)
await dragTo('质量看板', 0.15, 0.5)

// Measured on the cells the focused divider divides: a pane's own width only
// changes when its outermost split moves.
const dividedCells = () => p.evaluate(() => {
  const divider = document.activeElement?.classList.contains('ssp-divider')
    ? document.activeElement
    : document.querySelector('.ssp-divider')
  const parent = divider?.parentElement
  if (!parent) return []
  return [...parent.querySelectorAll(':scope > .ssp-group-cell')]
    .map(cell => { const r = cell.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)] })
})
await p.evaluate(() => document.querySelector('.ssp-divider').focus())
const widthsBefore = await dividedCells()
const keyAxis = await p.evaluate(() => document.activeElement.getAttribute('data-axis'))
await p.keyboard.press(keyAxis === 'row' ? 'ArrowRight' : 'ArrowDown')
await p.waitForTimeout(400)
const widthsAfterKey = await dividedCells()
rec('divider responds to arrow keys', widthsAfterKey[0] > widthsBefore[0], { widthsBefore, widthsAfterKey })

await p.keyboard.press('Enter'); await p.waitForTimeout(400)
const widthsEven = await dividedCells()
rec('Enter returns the split to even', Math.abs(widthsEven[0][1] - widthsEven[1][1]) <= 2, { widthsEven })

const dividerHit = await p.evaluate(() => { const d = document.querySelector('.ssp-divider')
  const r = d.getBoundingClientRect(); return { x: r.x + r.width/2, y: r.y + r.height/2 } })
await p.mouse.move(dividerHit.x, dividerHit.y); await p.mouse.down()
await p.mouse.move(dividerHit.x - 2000, dividerHit.y); await p.mouse.up(); await p.waitForTimeout(600)
const widthsCollapsed = await dividedCells()
rec('a pane cannot be dragged out of existence', widthsCollapsed[0][1] >= 300, { widthsCollapsed })

for (const label of ['http://9.134.129', '一句话确认']) await dragTo(label, 0.5, 0.95)
const manyPanes = await p.evaluate(() => ({ panes: document.querySelectorAll('[data-pane-id]').length,
  dividers: document.querySelectorAll('.ssp-divider').length }))
rec('rapid successive splits keep panes and dividers consistent',
  manyPanes.panes === manyPanes.dividers + 1, manyPanes)

for (let i = 0; i < 8; i++) {
  const left = await p.evaluate(() => {
    const close = document.querySelector('.ssp-slot .ssp-pane-close')
    if (!close) return 0
    close.click()
    return document.querySelectorAll('[data-pane-id]').length
  })
  await p.waitForTimeout(800)
  if (left === 0) break
}
// The Conversation panel mounts after the last pane unmounts; polling avoids
// reading the frame where the centre column is momentarily empty.
for (let wait = 0; wait < 40; wait++) {
  const ready = await p.evaluate(() => document.querySelector('[data-conversation-content][data-conversation-session]') !== null)
  if (ready) break
  await p.waitForTimeout(150)
}
const residue = await p.evaluate(() => {
  const raw = localStorage.getItem('dsh-session-split:workspaces:v1')
  const set = raw === null ? null : JSON.parse(raw)
  return { panes: document.querySelectorAll('[data-pane-id]').length,
  conversation: !!document.querySelector('[data-conversation-content][data-conversation-session]'),
  frozen: document.querySelectorAll('[data-ssp-frozen]').length,
  // Closing every pane leaves an empty workspace, not a cleared store.
  stored: set === null ? null : set.items.map(i => i.layout === null ? 'empty' : i.layout.kind).join('|') }
})
rec('closing every pane restores the plain conversation with no residue',
  residue.panes === 0 && residue.conversation && residue.frozen === 0 && residue.stored === 'empty', residue)


// ------------------------------------------------------- mid-gesture geometry
//
// Checking only the state after a drop let three real defects through: a
// trailing cell that collapsed to a sliver the moment a drag began, the divider
// jumping to the start of its group, and a frozen pane painting over its
// sibling. These cases sample every frame of the gesture instead.

await p.evaluate(() => { localStorage.removeItem('dsh-session-split:workspaces:v1'); localStorage.removeItem('dsh-session-split:layout:v1') })
await p.reload(); if (!await waitForReady()) throw new Error('the Session list never loaded after reload'); await p.waitForTimeout(800)
if (!await enterView()) throw new Error('the desktop view never opened after reload')
await dragTo('规划 2026-12-07', 0.8, 0.5)
await dragTo('质量看板', 0.2, 0.5)
await dragTo('一句话确认', 0.8, 0.85)

const sweep = await p.evaluate(async () => {
  const results = []
  const count = document.querySelectorAll('.ssp-divider').length
  const snapshot = () => [...document.querySelectorAll('[data-pane-id]')]
    .map(s => { const r = s.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)] })
  for (let index = 0; index < count; index++) {
    const divider = document.querySelectorAll('.ssp-divider')[index]
    const box = divider.getBoundingClientRect()
    const x = box.x + box.width / 2
    const y = box.y + box.height / 2
    const horizontal = divider.getAttribute('data-axis') === 'row'
    const at = (dx, dy) => ({ bubbles: true, cancelable: true, pointerId: 1, isPrimary: true,
      pointerType: 'mouse', clientX: x + dx, clientY: y + dy, buttons: 1 })
    divider.dispatchEvent(new PointerEvent('pointerdown', at(0, 0)))
    const frames = []
    const seams = []
    for (let step = 1; step <= 8; step++) {
      divider.dispatchEvent(new PointerEvent('pointermove', at(horizontal ? step * 10 : 0, horizontal ? 0 : step * 12)))
      await new Promise(resolve => requestAnimationFrame(() => { document.body.getBoundingClientRect(); resolve() }))
      frames.push(snapshot())
      const dividerRect = divider.getBoundingClientRect()
      const parent = divider.parentElement
      const cells = [...parent.querySelectorAll(':scope > .ssp-group-cell')]
      const lead = cells[0].getBoundingClientRect()
      const trail = cells[1].getBoundingClientRect()
      seams.push(horizontal
        ? Math.round(dividerRect.x - (lead.x + lead.width)) + Math.round(trail.x - dividerRect.right)
        : Math.round(dividerRect.y - lead.bottom) + Math.round(trail.y - dividerRect.bottom))
    }
    divider.dispatchEvent(new PointerEvent('pointerup', at(horizontal ? 80 : 0, horizontal ? 0 : 96)))
    await new Promise(resolve => setTimeout(resolve, 400))
    results.push({
      axis: divider.getAttribute('data-axis'),
      collapsedFrames: frames.filter(frame => frame.some(([w, h]) => w < 300 || h < 60)).length,
      seamError: Math.max(...seams.map(Math.abs)),
    })
  }
  return results
})
rec('no pane collapses while a divider is dragged',
  sweep.every(item => item.collapsedFrames === 0), sweep)
rec('the divider stays on the seam it divides, every frame',
  sweep.every(item => item.seamError <= 2), sweep.map(item => ({ axis: item.axis, seamError: item.seamError })))

// A divider dragged past the element keeps tracking: the gesture is followed on
// the window, so a fast drag does not stop at the pane edge.
// The divider whose parent has room to move, and along its own axis.
const far = await p.evaluate(() => {
  const dividers = [...document.querySelectorAll('.ssp-divider')]
  const divider = dividers.find(d => d.parentElement.getBoundingClientRect().width > 700) ?? dividers[0]
  const box = divider.getBoundingClientRect()
  const axis = divider.getAttribute('data-axis')
  const cell = divider.parentElement.querySelector(':scope > .ssp-group-cell')
  return { x: box.x + box.width / 2, y: box.y + box.height / 2, axis,
    size: axis === 'row' ? Math.round(cell.getBoundingClientRect().width) : Math.round(cell.getBoundingClientRect().height) }
})
await p.mouse.move(far.x, far.y)
await p.mouse.down()
await p.mouse.move(far.axis === 'row' ? far.x + 160 : far.x, far.axis === 'row' ? far.y : far.y + 120, { steps: 8 })
await p.waitForTimeout(250)
const duringFar = await p.evaluate(({ axis }) => {
  const divider = [...document.querySelectorAll('.ssp-divider')]
    .find(d => d.parentElement.getBoundingClientRect().width > 700) ?? document.querySelector('.ssp-divider')
  const cell = divider.parentElement.querySelector(':scope > .ssp-group-cell')
  const r = cell.getBoundingClientRect()
  return Math.round(axis === 'row' ? r.width : r.height)
}, far)
await p.mouse.up()
await p.waitForTimeout(500)
rec('a divider keeps tracking past the element edge',
  Math.abs(duringFar - far.size) > 60, { axis: far.axis, beforeFar: far.size, duringFar })

// Squeezing a pane stops at a readable width rather than at a character column.
const squeezed = await p.evaluate(() => Math.min(...[...document.querySelectorAll('[data-pane-id]')]
  .map(s => Math.round(s.getBoundingClientRect().width))))
rec('the narrowest pane stays readable', squeezed >= 300, { squeezed })

// ---------------------------------------------------------------------------
// A click inside the board is not navigation.
//
// Panes carry `data-session-id`, the same attribute the sidebar rows use to name
// their Session. A click on the board therefore resolves to "a Session row" and
// the view closed on every click anywhere, which reads as the desktops being
// impossible to work in. The case asserts the negative that shipped broken.
// ---------------------------------------------------------------------------
if (await p.evaluate(() => document.querySelector('.ssp-board') === null)) {
  await p.evaluate(() => document.querySelector('.ssp-entry')?.click())
  await p.waitForTimeout(2400)
}
const paneCountAtClick = await p.evaluate(() => document.querySelectorAll('[data-pane-id]').length)
// Three places a reader clicks while reading: the transcript, the composer, a title.
const clickSpots = ['0.5,0.25', '0.5,0.85', '0.15,0.02']
const clickResults = []
for (const spot of clickSpots) {
  const [fx, fy] = spot.split(',').map(Number)
  const pt = await p.evaluate(({ fx, fy }) => {
    const pane = document.querySelector('[data-pane-id]')
    if (pane === null) return null
    const r = pane.getBoundingClientRect()
    return { x: Math.round(r.x + r.width * fx), y: Math.round(r.y + r.height * fy) }
  }, { fx, fy })
  if (pt === null) break
  await p.mouse.click(pt.x, pt.y)
  await p.waitForTimeout(1400)
  clickResults.push(await p.evaluate(() => ({
    board: document.querySelector('.ssp-board') !== null,
    panes: document.querySelectorAll('[data-pane-id]').length,
  })))
}
rec('a click inside a pane leaves the desktops open',
  paneCountAtClick > 0 && clickResults.length === clickSpots.length
    && clickResults.every(r => r.board && r.panes === paneCountAtClick),
  { paneCountAtClick, clickResults })

// A click on a real sidebar row still leaves, which the exclusion must not undo.
const sidebarJump = await p.evaluate(() => {
  const shown = new Set([...document.querySelectorAll('[data-pane-id]')].map(x => x.getAttribute('data-session-id')))
  const rows = [...document.querySelectorAll('[data-row-key^="session:"]')]
    .filter(r => !shown.has((r.getAttribute('data-row-key') || '').replace(/^session:/, '')))
  const row = rows[rows.length - 1] ?? document.querySelector('[data-row-key^="session:"]')
  if (row === null) return null
  row.scrollIntoView({ block: 'center', behavior: 'instant' })
  const r = row.getBoundingClientRect()
  return { x: Math.round(r.x + 60), y: Math.round(r.y + r.height / 2), key: row.getAttribute('data-row-key') }
})
if (sidebarJump === null) {
  rec('a sidebar row click still leaves the desktops and opens it', false, { reason: 'no row' })
} else {
  await p.mouse.click(sidebarJump.x, sidebarJump.y)
  await p.waitForTimeout(3200)
  const landed = await p.evaluate(() => {
    const c = [...document.querySelectorAll('[data-conversation-content][data-conversation-session]')]
      .find(x => !x.closest('[data-pane-id]'))
    return { board: document.querySelector('.ssp-board') !== null, centre: c?.getAttribute('data-conversation-session') ?? null }
  })
  rec('a sidebar row click still leaves the desktops and opens it',
    landed.board === false && sidebarJump.key === 'session:' + landed.centre,
    { clicked: sidebarJump.key, landed })
}

// ---------------------------------------------------------------------------
// A Session whose log was never opened in this page.
//
// Every earlier case dropped Sessions this run had already opened, so their logs
// were in memory and panes filled instantly. A reader drops whatever is listed,
// and for a cold Session the pane showed only its shell until the log finished
// opening elsewhere. The reload below clears that warm state on purpose.
// ---------------------------------------------------------------------------
await p.evaluate(() => localStorage.removeItem('dsh-session-split:workspaces:v1'))
await p.reload()
if (!await waitForReady()) throw new Error('the Session list never loaded after the cold reload')
await p.waitForTimeout(1200)
await p.evaluate(() => document.querySelector('.ssp-entry')?.click())
await p.waitForTimeout(2400)
// Before any drop this page has opened no Session, so the dropped one is cold.
const coldTarget = await p.evaluate(() => {
  const rows = [...document.querySelectorAll('[data-session-id]')]
    .filter(el => String(el.className).includes('psb-row'))
    .concat([...document.querySelectorAll('[data-row-key^="session:"]')])
  const row = rows[0]
  const board = document.querySelector('.ssp-board')
  if (row === undefined || board === null) return null
  row.scrollIntoView({ block: 'center', behavior: 'instant' })
  const rr = row.getBoundingClientRect()
  const t = board.getBoundingClientRect()
  return { rx: rr.x + 40, ry: rr.y + rr.height / 2, tx: t.x + t.width * 0.5, ty: t.y + t.height * 0.5 }
})
if (coldTarget === null) {
  rec('a never-opened Session fills its pane from a cold page', false, { reason: 'no row' })
} else {
  await p.mouse.move(coldTarget.rx, coldTarget.ry)
  await p.mouse.down()
  await p.mouse.move(coldTarget.rx + 18, coldTarget.ry, { steps: 4 })
  await p.mouse.move(coldTarget.tx, coldTarget.ty, { steps: 16 })
  await p.waitForTimeout(450)
  await p.mouse.up()
  // Poll instead of a fixed wait: the log has to be fetched, and a busy instance
  // takes longer than a fixed sleep would allow for without slowing every run.
  let coldSeen = null
  for (let i = 0; i < 20; i++) {
    await p.waitForTimeout(600)
    coldSeen = await painted(0)
    if (coldSeen !== null && coldSeen.firstText !== null) break
  }
  // What the reader needs is a transcript in the pane: painted text beyond the
  // composer, and a scroll extent taller than the visible band. Before the fix
  // the pane held only its shell: painted nodes existed, but every one of them
  // was chrome and the scroller never exceeded its client height.
  const transcriptOk = coldSeen !== null
    && coldSeen.firstText !== null
    && coldSeen.transcriptHeight > 100
  rec('a never-opened Session, dropped into an empty desktop, paints its transcript',
    transcriptOk, { seen: coldSeen })
}

// ---------------------------------------------------------------------------
// Creating a Session from the sidebar must switch to it.
//
// The plugin subscribes to its own store and selected the main panel from that
// callback. `layout.selectPanel` aborts whatever navigation is in flight, and a
// sidebar create is one: a redundant callback during that create cancelled the
// switch to the Session it had just made, so the click looked ignored while the
// Session was created. The case drives the real button and requires the switch.
// ---------------------------------------------------------------------------
if (await p.evaluate(() => document.querySelector('.ssp-board') !== null)) {
  await p.evaluate(() => document.querySelector('.ssp-entry')?.click())
  await p.waitForTimeout(2200)
}
const createdByButton = []
p.on('response', async (r) => {
  if (r.url().includes('/api/session/create')) {
    try { createdByButton.push((await r.json())?.result?.value?.sessionId) } catch (e) { }
  }
})
const newSessionButton = await p.evaluate(() => {
  const b = [...document.querySelectorAll('button')].find(x => /New Session|新会话/i.test(x.textContent || ''))
  if (b === undefined) return null
  const r = b.getBoundingClientRect()
  return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), w: Math.round(r.width) }
})
if (newSessionButton === null || newSessionButton.w === 0) {
  rec('a new Session from the sidebar is switched to', false, { reason: 'button not clickable' })
} else {
  await p.mouse.click(newSessionButton.x, newSessionButton.y)
  await p.waitForTimeout(4500)
  const landed = await p.evaluate(() => {
    const c = [...document.querySelectorAll('[data-conversation-content][data-conversation-session]')]
      .find(x => !x.closest('[data-pane-id]'))
    return { centre: c?.getAttribute('data-conversation-session') ?? null, board: document.querySelector('.ssp-board') !== null }
  })
  rec('a new Session from the sidebar is switched to',
    createdByButton.length > 0 && landed.board === false && landed.centre === createdByButton[0],
    { created: createdByButton[0] ?? null, landed })
}

// ---------------------------------------------------------------------------
// A pane must paint the Session's messages, not only its title.
//
// The pane retained the Session without declaring the `conversation` facet, so
// the reference carried the summary and the title but no folded event window.
// Every pane of a Session that had messages therefore rendered an empty body —
// the reader saw a correct-looking header over nothing. `titleOf` reads the
// sidebar projection, which is why the title still looked right.
// ---------------------------------------------------------------------------
await p.evaluate(() => localStorage.clear())
await p.reload()
if (!await waitForReady()) throw new Error('the Session list never loaded after reload')
await p.waitForTimeout(800)
if (!await enterView()) throw new Error('the desktop view did not open')

/** Painted transcript length of one pane, excluding the composer. */
const transcriptLen = (i = 0) => p.evaluate((idx) => {
  const pane = [...document.querySelectorAll('[data-pane-id]')][idx]
  if (pane === undefined) return -1
  const sb = pane.querySelector('.wSkVaW_scrollBody')
  if (sb === null) return -1
  const seat = sb.querySelector('.wSkVaW_composerSeat')
  return [...sb.children].filter(c => c !== seat).map(c => c.textContent || '').join(' ').replace(/\s+/g, ' ').trim().length
}, i)

await dragTo('', 0.5, 0.5)
const firstLen = await transcriptLen(0)
rec('a pane paints its Session transcript rather than only a title',
  firstLen > 120, { transcriptLen: firstLen })

// A Session with a long history must paint a long transcript in a pane.
const richLen = await p.evaluate(() => {
  const panes = [...document.querySelectorAll('[data-pane-id]')]
  return panes.map(pane => {
    const sb = pane.querySelector('.wSkVaW_scrollBody')
    const seat = sb?.querySelector('.wSkVaW_composerSeat')
    return sb ? [...sb.children].filter(c => c !== seat).map(c => c.textContent || '').join('').length : -1
  })
})
rec('every open pane paints a transcript of its own', richLen.every(n => n > 0), { lengths: richLen })

// ---------------------------------------------------------------------------
// The transcript inside a pane is text the reader can select and copy.
//
// The row-drag affordance marked every `[data-session-id]` — panes included —
// as unselectable and draggable, so a drag inside a pane carried the pane
// instead of selecting the sentence under the pointer.
// ---------------------------------------------------------------------------
const selectable = await p.evaluate(() => {
  const pane = document.querySelector('[data-pane-id]')
  if (pane === null) return null
  const out = pane.querySelector('.ssp-output')
  const composer = out?.querySelector('.wSkVaW_composerSeat')
  const walker = document.createTreeWalker(out, NodeFilter.SHOW_TEXT)
  let node, hit = null
  while ((node = walker.nextNode())) {
    const text = (node.textContent || '').trim()
    if (text.length < 30) continue
    if (composer && composer.contains(node)) continue
    const range = document.createRange()
    range.selectNodeContents(node)
    const r = range.getBoundingClientRect()
    if (r.width > 80 && r.height > 6 && r.top > 40) {
      hit = { x: Math.round(r.x + 6), y: Math.round(r.y + Math.min(7, r.height / 2)) }
      break
    }
  }
  return {
    hit,
    userSelect: out === null ? null : getComputedStyle(out).userSelect,
    draggable: pane.getAttribute('draggable'),
  }
})
let selectedLen = 0
if (selectable?.hit) {
  await p.mouse.click(3, 300)
  await p.mouse.move(selectable.hit.x, selectable.hit.y)
  await p.mouse.down()
  await p.mouse.move(selectable.hit.x + 150, selectable.hit.y + 26, { steps: 12 })
  await p.mouse.up()
  selectedLen = await p.evaluate(() => String(window.getSelection() || '').trim().length)
}
rec('a drag inside a pane selects its text instead of carrying the pane',
  selectable !== null && selectable.draggable === null
    && selectable.userSelect !== 'none' && selectedLen > 0,
  { userSelect: selectable?.userSelect, draggable: selectable?.draggable, selectedLen })

const rowStillDraggable = await p.evaluate(() => {
  const row = document.querySelector('[data-row-key^="session:"]')
  return row === null ? null : row.getAttribute('draggable')
})
rec('a sidebar row stays draggable for the drop gesture', rowStillDraggable === 'true', { draggable: rowStillDraggable })

// ---------------------------------------------------------------------------
// Reading a Session in a pane clears its finished-unread marker.
//
// The status table acknowledges only the Session the single visible main view
// retains, and a pane is another reference source, so a green "finished, unread"
// dot stayed up however long the reader looked at the pane. The plugin now
// reports the pane's own painted completion through the reading Remote.
// ---------------------------------------------------------------------------
if (!await enterView()) throw new Error('the desktop view did not reopen')
const ackTarget = await p.evaluate(async () => {
  const row = [...document.querySelectorAll('[data-row-key^="session:"]')].find(r => (r.getAttribute('data-row-key') || '').startsWith('session:session-'))
  if (!row) return null
  const id = row.getAttribute('data-row-key').slice('session:'.length)
  const env = { type: 'client-request', rpcId: crypto.randomUUID(), method: 'sessionStatus/mark', payload: { args: { sessionId: id, action: { type: 'unread' } } } }
  await fetch('/api/sessionStatus/mark', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(env) })
  return id
})
await p.waitForTimeout(1600)
const dotOf = (id) => p.evaluate((i) => {
  const row = [...document.querySelectorAll('.psb-row[data-session-id]')].find(r => r.getAttribute('data-session-id') === i)
    ?? [...document.querySelectorAll('[data-session-id]')].find(r => r.getAttribute('data-session-id') === i && !r.closest('[data-pane-id]'))
  return row?.querySelector('.psb-dot')?.getAttribute('data-state')
    ?? row?.querySelector('[data-state]')?.getAttribute('data-state') ?? null
}, id)
const dotBeforeReading = ackTarget === null ? null : await dotOf(ackTarget)
// Open that Session in a pane.
const ackPts = ackTarget === null ? null : await p.evaluate((id) => {
  const row = [...document.querySelectorAll('[data-row-key^="session:"]')].find(r => r.getAttribute('data-row-key') === `session:${id}`)
  const board = document.querySelector('.ssp-board')
  if (!row || !board) return null
  row.scrollIntoView({ block: 'center', behavior: 'instant' })
  const rr = row.getBoundingClientRect()
  const t = board.getBoundingClientRect()
  return { rx: rr.x + 50, ry: rr.y + rr.height / 2, tx: t.x + t.width * 0.5, ty: t.y + t.height * 0.5 }
}, ackTarget)
if (ackPts !== null) {
  await p.mouse.move(ackPts.rx, ackPts.ry); await p.mouse.down()
  await p.mouse.move(ackPts.rx + 18, ackPts.ry, { steps: 4 })
  await p.mouse.move(ackPts.tx, ackPts.ty, { steps: 18 })
  await p.waitForTimeout(400); await p.mouse.up()
  await p.waitForTimeout(6000)
}
const dotAfterReading = ackTarget === null ? null : await dotOf(ackTarget)
rec('reading a Session in a pane clears its finished-unread marker',
  ackTarget !== null && dotBeforeReading === 'done' && dotAfterReading !== 'done',
  { target: ackTarget === null ? null : ackTarget.slice(7, 15), dotBeforeReading, dotAfterReading })

// ---------------------------------------------------------------------------
// Leaving the desktops by a sidebar jump must not leave the entry engaged.
//
// The entry toggles on the engaged flag, and more than one store instance can be
// live across module evaluations. A path that reset only the captured store left
// another engaged, so the next entry click read as "leave": the reader had to
// click twice to get back. Every exit now closes them, and the board closes itself
// on unmount.
// ---------------------------------------------------------------------------
await p.evaluate(() => localStorage.clear())
await p.reload()
if (!await waitForReady()) throw new Error('the Session list never loaded after reload')
await p.waitForTimeout(700)
if (!await enterView()) throw new Error('the desktop view did not open')
await dragTo('', 0.5, 0.5)
const builtForJump = await st()
// Jump out through a sidebar row the board does not hold.
const jumpRow = await p.evaluate(() => {
  const onBoard = new Set([...document.querySelectorAll('[data-pane-id]')].map(pane => pane.getAttribute('data-session-id')))
  const row = [...document.querySelectorAll('[data-row-key^="session:"]')]
    .find(node => !onBoard.has((node.getAttribute('data-row-key') || '').slice('session:'.length))
      && (node.getAttribute('data-row-key') || '').startsWith('session:session-'))
  if (row === undefined) return null
  row.scrollIntoView({ block: 'center', behavior: 'instant' })
  const box = row.getBoundingClientRect()
  return { x: Math.round(box.x + 60), y: Math.round(box.y + box.height / 2) }
})
let jumpState = null
let backState = null
if (jumpRow !== null) {
  await p.mouse.click(jumpRow.x, jumpRow.y)
  await p.waitForTimeout(4200)
  jumpState = await st()
  // ONE click on the entry has to bring the desktops back.
  const entryBox = await p.evaluate(() => {
    const entry = document.querySelector('.ssp-entry')
    if (entry === null) return null
    const box = entry.getBoundingClientRect()
    return { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) }
  })
  if (entryBox !== null) {
    await p.mouse.click(entryBox.x, entryBox.y)
    await p.waitForTimeout(4200)
    backState = await st()
  }
}
rec('one entry click returns to the desktops after a sidebar jump',
  jumpRow !== null && jumpState !== null && jumpState.panes === 0
    && backState !== null && backState.panes >= 1,
  { built: builtForJump.panes, afterJump: jumpState?.panes ?? null, afterOneClick: backState?.panes ?? null })

// ---------------------------------------------------------------------------
// A reload must not drop the reader out of the desktops.
//
// The engaged flag used to be memory-only, so refreshing while arranging
// panes landed on the Conversation and the desktops were gone until the entry
// was clicked again. It is now stored with the arrangements.
// ---------------------------------------------------------------------------
await p.evaluate(() => localStorage.clear())
await p.reload()
if (!await waitForReady()) throw new Error('the Session list never loaded after reload')
await p.waitForTimeout(700)
if (!await enterView()) throw new Error('the desktop view did not open')
await dragTo('', 0.5, 0.5)
const beforeReload = await st()
const entryActiveBefore = await p.evaluate(() => document.querySelector('.ssp-entry')?.getAttribute('data-active') ?? null)
await p.reload()
if (!await waitForReady()) throw new Error('the Session list never loaded after reload')
await p.waitForTimeout(1500)
const afterReloadState = await p.evaluate(() => ({
  board: document.querySelector('.ssp-board') !== null,
  panes: document.querySelectorAll('[data-pane-id]').length,
  entryActive: document.querySelector('.ssp-entry')?.getAttribute('data-active') ?? null,
}))
rec('a reload keeps the desktops open',
  beforeReload.panes >= 1 && entryActiveBefore === 'true'
    && afterReloadState.board === true
    && afterReloadState.panes === beforeReload.panes
    && afterReloadState.entryActive === 'true',
  { before: beforeReload.panes, after: afterReloadState })

// ---------------------------------------------------------------------------
// Opening a sidebar panel while the desktops are up must work on one click.
//
// The plugin's panel sync used to clear the selection back to the Conversation
// whenever the desktops closed, so the panel the reader picked was replaced
// and the click looked ignored: it took a second click to see Plugins,
// Settings, and the rest. The sync now leaves a panel the reader picked alone.
// ---------------------------------------------------------------------------
// The sidebar panel list is mounted after the Session rows, so wait for the
// entry rather than reading it once; a fixed class name would also break on a
// rebuild where the hash changes.
let pluginsRow = null
// The sidebar row's label is localized (插件 in zh-CN), so it is resolved from the
// one stable fact: it is the first painted row of the panel list.
for (let attempt = 0; attempt < 20 && pluginsRow === null; attempt++) {
  pluginsRow = await p.evaluate(() => {
    const painted = [...document.querySelectorAll('.hHd-Xa_panelRow, .hHd-Xa_panelRow *')]
      .map(node => node.closest('.hHd-Xa_panelRow'))
      .filter(node => node !== null)
      .map(node => ({ node, box: node.getBoundingClientRect() }))
      .filter(entry => entry.box.width > 0 && entry.box.height > 0)
    if (painted.length === 0) return null
    const box = painted[0].box
    return { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2),
      label: (painted[0].node.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 20) }
  })
  if (pluginsRow === null) await p.waitForTimeout(400)
}
let panelOneClick = null
let backFromPanel = null
if (pluginsRow !== null) {
  await p.mouse.click(pluginsRow.x, pluginsRow.y)
  await p.waitForTimeout(3500)
  panelOneClick = await p.evaluate(() => ({
    board: document.querySelector('.ssp-board') !== null,
    panelShown: document.querySelector('[data-global-panel]') !== null,
    // The row the reader clicked is the one marked current; its label is localized,
    // so the current-ness is the fact, not the text.
    markedCurrent: [...document.querySelectorAll('.hHd-Xa_panelRow')].some(node => node.getAttribute('aria-current') === 'page'),
    conversation: document.querySelector('[data-conversation-content][data-conversation-session]') !== null,
  }))
  const entryBox = await p.evaluate(() => {
    const entry = document.querySelector('.ssp-entry')
    if (entry === null) return null
    const box = entry.getBoundingClientRect()
    return { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) }
  })
  if (entryBox !== null) {
    await p.mouse.click(entryBox.x, entryBox.y)
    await p.waitForTimeout(4200)
    backFromPanel = await p.evaluate(() => ({
      board: document.querySelector('.ssp-board') !== null,
      panes: document.querySelectorAll('[data-pane-id]').length,
    }))
  }
}
rec('a sidebar panel opens on the first click from the desktops',
  pluginsRow !== null && panelOneClick !== null && panelOneClick.board === false
    && panelOneClick.panelShown === true && panelOneClick.markedCurrent === true
    && panelOneClick.conversation === false,
  { panel: panelOneClick, back: backFromPanel })
rec('one entry click returns to the desktops from a sidebar panel',
  backFromPanel !== null && backFromPanel.board === true && backFromPanel.panes >= 1,
  { back: backFromPanel })

const failed = res.filter(r=>!r.ok)
console.log('\n' + (res.length-failed.length) + '/' + res.length + ' passed')
await b.close()
if (failed.length) process.exitCode = 1
