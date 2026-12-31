import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const src = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
function extractFn(name) {
  const start = src.indexOf('function ' + name + '(')
  if (start < 0) throw new Error('missing function ' + name)
  let i = src.indexOf('{', start)
  let depth = 0
  for (let j = i; j < src.length; j++) {
    const ch = src[j]
    if (ch === '{') depth++
    else if (ch === '}') { depth--; if (depth === 0) return src.slice(start, j + 1) }
  }
  throw new Error('unbalanced function ' + name)
}
const names = ['pad2', 'taskTimelineClockOf', 'taskTimelineNoteOf', 'taskTimelineOf', 'taskTimelineSummaryOf']
const F = new Function(names.map(extractFn).join('\n') + '\nreturn {' + names.join(',') + '}')()

const base = { id: 't1', owner: 'ai', createdAt: 1000 }

test('taskTimelineOf counts rounds, adjustments and user decisions', () => {
  const judged = [
    { type: 'review-judged', at: 3000, decision: 'reject', reason: '还差一处没验证；判定理由：证据不足' },
    { type: 'review-judged', at: 6000, decision: 'decision', reason: '前提要你确认' },
    { type: 'review-judged', at: 9000, decision: 'accept', reason: '已按卡做完' },
  ]
  const card = { id: 'h1', owner: 'human', parentTaskId: 't1', answerValue: 'accept', options: [{ value: 'accept', label: '按建议办' }], events: [{ type: 'answered', at: 7000 }] }
  const task = { ...base, events: [{ type: 'dispatched', at: 2000 }, ...judged], effectiveAt: 9500 }
  const info = F.taskTimelineOf(task, [task, card])
  assert.equal(info.rounds, 3)
  assert.equal(info.adjustments, 1)
  assert.equal(info.decisions, 1)
  assert.equal(info.done, true)
  assert.equal(info.summary, '这件事经过 3 轮，秘书让 Worker 调整 1 次，你拍板 1 次，已完成')
  assert.equal(info.nodes[0].action, '确认了任务卡')
  assert.equal(info.nodes[0].actor, 'you')
  assert.equal(info.nodes[1].action, '建卡派给 Worker')
  assert.ok(info.nodes.some(n => n.action === '交回第 1 轮'))
  assert.ok(info.nodes.some(n => n.action === '复核没通过，让 Worker 再改一轮'))
  assert.ok(info.nodes.some(n => n.action === '需要你定，给你一张决策卡'))
  assert.ok(info.nodes.some(n => n.action === '选了「按建议办」'))
  assert.equal(info.nodes[info.nodes.length - 1].action, '核对生效')
  for (let i = 1; i < info.nodes.length; i++) assert.ok(info.nodes[i].at >= info.nodes[i - 1].at)
})

test('taskTimelineOf keeps reject and decision as distinct branches', () => {
  const task = { ...base, events: [{ type: 'review-judged', at: 3000, decision: 'reject', reason: '缺文件' }, { type: 'review-judged', at: 5000, decision: 'decision', reason: '范围变了' }] }
  const actions = F.taskTimelineOf(task, [task]).nodes.map(n => n.action)
  assert.ok(actions.includes('复核没通过，让 Worker 再改一轮'))
  assert.ok(actions.includes('需要你定，给你一张决策卡'))
  assert.equal(F.taskTimelineOf(task, [task]).adjustments, 1)
})

test('taskTimelineOf falls back to conversation-decision when the card is gone', () => {
  const task = { ...base, events: [{ type: 'review-judged', at: 3000, decision: 'decision' }, { type: 'conversation-decision', at: 3200, source: '决策卡答复', key: 'conversation-decision:decision-card:h9', text: '用户回答决策卡「怎么收尾」：按建议办' }] }
  const info = F.taskTimelineOf(task, [task])
  assert.equal(info.decisions, 1)
  assert.ok(info.nodes.some(n => n.action === '选了「按建议办」'))
})

test('taskTimelineOf handles read-only shortcut, legacy and human tasks', () => {
  const shortcut = F.taskTimelineOf({ ...base, events: [{ type: 'dispatched', at: 2000 }, { type: 'review-judged', at: 3000, decision: 'accept', reason: '只读交付按任务类型短路为 no-change，不进判官三选一' }], effectiveAt: 3100 }, [])
  assert.equal(shortcut.rounds, 1)
  assert.equal(shortcut.adjustments, 0)
  assert.ok(shortcut.nodes.some(n => n.action === '验收通过'))
  const legacy = F.taskTimelineOf({ ...base, events: [{ type: 'dispatched', at: 2000 }] }, [])
  assert.equal(legacy.rounds, 0)
  assert.equal(legacy.nodes.length, 2)
  assert.equal(legacy.summary, '这件事按首轮交付，还在进行')
  const human = F.taskTimelineOf({ id: 'h1', owner: 'human', events: [{ type: 'answered', at: 1 }] }, [])
  assert.deepEqual(human.nodes, [])
})

test('taskTimelineOf uses final verdict decision and truncates long notes', () => {
  const task = { ...base, events: [{ type: 'review-judged', at: 3000, decision: 'decision', reason: '生效方式由秘书直接决定并安排，不需用户拍板' }] }
  const info = F.taskTimelineOf(task, [task])
  assert.equal(info.adjustments, 0)
  assert.ok(info.nodes.some(n => n.action === '需要你定，给你一张决策卡'))
  assert.ok(info.nodes.every(n => n.note.length <= 80))
})

test('source renders the same timeline panel in rail and detail pane', () => {
  assert.match(src, /const timeline = taskTimelineOf\(t, st\.tasks\)/)
  assert.match(src, /open \? taskTimelinePanel\(timeline\) : null/)
  assert.match(src, /taskTimelinePanel\(taskTimelineOf\(t, Array\.isArray\(state\.tasks\) \? state\.tasks : \[\]\)\)/)
  assert.match(src, /'data-timeline-summary': '1'/)
  assert.match(src, /'aria-label': '这张卡的互动轮次'/)
})
