import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const src = readFileSync(new URL('../client.js', import.meta.url), 'utf8')

const detailPaneBody = () => {
  const start = src.indexOf('const detailPane = (')
  assert.ok(start >= 0, 'detailPane should exist')
  const end = src.indexOf('})())', start)
  assert.ok(end > start, 'detailPane body should end with })())')
  return src.slice(start, end)
}

test('detail-modal: detailPane takes an in-modal flag and always shows content in the modal', () => {
  const body = detailPaneBody()
  assert.match(body, /const detailPane = \(t, stateLabel, acts, inModal = false\)/)
  assert.match(body, /const isExpanded = inModal \|\| expandedTask === t\.id/)
  assert.match(body, /isExpanded \? h\('div', \{ className: 'dspa-detail-body' \}/)
})

test('detail-modal: no dspa-detail-toggle inside the modal, inline detail still has the toggle', () => {
  const body = detailPaneBody()
  assert.match(body, /inModal \? null : h\('button', \{ type: 'button', className: 'dspa-detail-toggle'/)
  assert.match(body, /isExpanded \? '收起' : '展开详情'/)
  assert.match(body, /const toggleExpand = \(\) => setExpandedTask\(isExpanded \? '' : t\.id\)/)
  assert.equal((body.match(/className: 'dspa-detail-toggle'/g) || []).length, 1)
  assert.match(src, /detailPane\(t, stateLabel, acts, true\)/)
  assert.equal((src.match(/^\s*detailPane\(t, stateLabel, acts, true\),$/gm) || []).length, 1, 'exactly one modal call site')
})

test('detail-modal: close X, mask click and Escape close paths stay intact', () => {
  assert.match(src, /className: 'dspa-modal-close', 'aria-label': '关闭', title: '关闭', onClick: closeTaskModal \}, '×'/)
  assert.match(src, /className: 'dspa-modal-mask', role: 'presentation', onClick: \(e\) => \{ if \(e\.target === e\.currentTarget\) closeTaskModal\(\) \}/)
  assert.match(src, /const closeTaskModal = \(\) => setTaskModal\(''\)/)
  assert.match(src, /if \(e\.key === 'Escape'\) \{ if \(dispatchOpen && !dispatchBusy\) setDispatchOpen\(false\); else if \(taskModal\) setTaskModal\(''\) \}/)
})

test('detail-modal: interaction timeline sits before the raw log', () => {
  const body = detailPaneBody()
  const at = body.indexOf('taskTimelinePanel(taskTimelineOf(t,')
  const raw = body.indexOf('rawDetails,')
  assert.ok(at >= 0, 'timeline should render in detail pane')
  assert.ok(raw > at, 'timeline should come before raw details')
})
