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
const names = ['taskStepsOf', 'taskStartAt', 'taskProgressAt', 'fmtSinceShort', 'fmtWaitSpan', 'taskProgressAgeOf', 'isTaskLongRunning', 'taskStepPointerOf', 'taskHandoffAt', 'taskHandoffKind', 'taskHandoffNoteOf', 'taskWaitLongOf']
const body = 'const TASK_LONG_RUN_MS = 30 * 60 * 1000; const TASK_LONG_WAIT_MS = 10 * 60 * 1000;' + names.map(extractFn).join('\n') + '\nreturn {' + names.join(',') + '}'
const F = new Function(body)()

test('taskProgressAgeOf uses latest of lastProgressAt/stepUpdatedAt/progress/events', () => {
  const now = 10_000_000
  assert.equal(F.taskProgressAgeOf({ lastProgressAt: now - 5 * 60000 }, now), '最近更新于 5 分钟前')
  assert.equal(F.taskProgressAgeOf({ lastProgressAt: now - 40 * 60000, stepUpdatedAt: now - 2 * 60000 }, now), '最近更新于 2 分钟前')
  assert.equal(F.taskProgressAgeOf({ lastProgressAt: now - 40 * 60000, progress: [{ at: now - 30000 }] }, now), '最近更新于 刚刚')
  assert.equal(F.taskProgressAgeOf({ events: [{ at: now - 2 * 3600000 }] }, now), '最近更新于 2 小时前')
  assert.equal(F.taskProgressAgeOf({}, now), '')
})

test('isTaskLongRunning flags running tasks older than 30 min only', () => {
  const now = 10_000_000
  const base = { owner: 'ai', state: 'doing', flag: 'run' }
  assert.equal(F.isTaskLongRunning({ ...base, createdAt: now - 45 * 60000 }, now), true)
  assert.equal(F.isTaskLongRunning({ ...base, createdAt: now - 10 * 60000 }, now), false)
  assert.equal(F.isTaskLongRunning({ ...base, state: 'doing', flag: 'done', createdAt: now - 45 * 60000 }, now), false)
  assert.equal(F.isTaskLongRunning({ ...base, owner: 'human', createdAt: now - 45 * 60000 }, now), false)
})

test('taskStepPointerOf reads steps/currentStep and stays empty for legacy progress lists', () => {
  assert.equal(F.taskStepPointerOf({ state: 'doing', flag: 'run', steps: ['核对现状', '修改实现', '验证', '汇报'], currentStep: 1 }), '阶段 1/4')
  assert.equal(F.taskStepPointerOf({ state: 'doing', flag: 'run', progress: [{ text: 'a' }, { text: 'b' }] }), '')
  assert.equal(F.taskStepPointerOf({ state: 'doing', flag: 'done', steps: ['a', 'b'], currentStep: 1 }), '阶段 2/2')
})

test('taskHandoffNoteOf gives verify/review wait spans and long-wait flag after 10 min', () => {
  const now = 10_000_000
  const verify = { owner: 'ai', state: 'doing', flag: 'done', finishedAt: now - 7 * 60000 }
  assert.equal(F.taskHandoffNoteOf(verify, now), '已等验收 7 分钟')
  assert.equal(F.taskWaitLongOf(verify, now), false)
  assert.equal(F.taskHandoffNoteOf({ ...verify, finishedAt: now - 44 * 60000 }, now), '已等验收 44 分钟')
  assert.equal(F.taskWaitLongOf({ ...verify, finishedAt: now - 44 * 60000 }, now), true)
  const review = { owner: 'ai', state: 'doing', flag: 'run', flagText: '秘书复核中', review: { state: 'notified', notifiedAt: now - 12 * 60000 } }
  assert.equal(F.taskHandoffNoteOf(review, now), '已交回，待复核 12 分钟')
  assert.equal(F.taskWaitLongOf(review, now), true)
  assert.equal(F.taskHandoffNoteOf({ owner: 'ai', state: 'doing', flag: 'run', createdAt: now - 99 * 60000 }, now), '')
})


const railNames = ['taskStepsOf', 'taskRailStepsOf']
const R = new Function(railNames.map(extractFn).join('\n') + '\nreturn {' + railNames.join(',') + '}')()
const stepsTask = (over) => ({ state: 'doing', flag: 'run', flagText: '运行中', steps: ['核对现状', '修改实现', '验证结果', '汇报产出'], currentStep: 2, ...over })

test('taskRailStepsOf marks the current stage as loading only while the task is actually running', () => {
  const live = R.taskRailStepsOf(stepsTask())
  assert.deepEqual(live.steps.map(s => [s.state, s.loading, s.label]), [['done', false, '已完成'], ['doing', true, '进行中'], ['todo', false, '未开始'], ['todo', false, '未开始']])
  assert.equal(live.kind, 'steps')
  assert.equal(live.current, 2)
  assert.equal(live.live, true)
  const reviewing = R.taskRailStepsOf(stepsTask({ flagText: '秘书复核中' }))
  assert.deepEqual(reviewing.steps.map(s => [s.state, s.loading, s.label]), [['done', false, '已完成'], ['doing', false, '停在这一步'], ['todo', false, '未开始'], ['todo', false, '未开始']])
  const waiting = R.taskRailStepsOf(stepsTask({ flagText: '等外部' }))
  assert.equal(waiting.steps[1].loading, false)
  assert.equal(waiting.steps[1].label, '停在这一步')
})

test('taskRailStepsOf keeps the existing pointer semantics and progress fallback', () => {
  const stuckAtOne = R.taskRailStepsOf({ state: 'doing', flag: 'run', flagText: '运行中', steps: ['a', 'b', 'c'], currentStep: 1, lastProgressAt: Date.now() })
  assert.deepEqual(stuckAtOne.steps.map(s => s.state), ['doing', 'todo', 'todo'])
  assert.equal(stuckAtOne.steps[0].loading, true)
  const progress = R.taskRailStepsOf({ state: 'doing', flag: 'run', flagText: '运行中', progress: [{ text: '读现状' }, { text: '改一处' }] })
  assert.equal(progress.kind, 'progress')
  assert.equal(progress.total, 2)
  assert.deepEqual(progress.steps.map(s => [s.text, s.state, s.loading, s.label]), [['读现状', 'done', false, '已完成'], ['改一处', 'doing', true, '进行中']])
  const none = R.taskRailStepsOf({ state: 'doing', flag: 'run', flagText: '运行中' })
  assert.deepEqual([none.kind, none.total, none.steps.length], ['none', 0, 0])
  const done = R.taskRailStepsOf(stepsTask({ flag: 'done', flagText: '待验收', currentStep: 1 }))
  assert.deepEqual(done.steps.map(s => s.state), ['done', 'done', 'done', 'done'])
  assert.ok(done.steps.every(s => s.loading === false))
})

test('running row is an accessible disclosure whose collapsed default adds no visible content', () => {
  const start = src.indexOf('const runningRow = (t) => {')
  const end = src.indexOf('// 右栏轻分组', start)
  const block = src.slice(start, end)
  assert.match(block, /role: 'button'/)
  assert.match(block, /tabIndex: 0/)
  assert.match(block, /'aria-expanded': open \? 'true' : 'false'/)
  assert.match(block, /'aria-controls': stepsId/)
  assert.match(block, /e\.key === 'Enter' \|\| e\.key === ' '/)
  assert.match(block, /const open = !!railTaskOpen\[t\.id\]/)
  assert.match(block, /const stepsPanel = open \? h\('div'/)
  assert.doesNotMatch(block, /requestOpenTask|selectPanel/)
})

test('client.js wires progress age, long-run tag, and verify wait into task cards', () => {
  assert.match(src, /data-progress-age/)
  assert.match(src, /data-step-pointer/)
  assert.match(src, /data-long-run/)
  assert.match(src, /data-verify-wait/)
  assert.match(src, /已较久/)
  assert.match(src, /已等验收 /)
  assert.match(src, /已交回，待复核 /)
})
