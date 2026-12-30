import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeSteps, resetStepProgress, finishStepProgress, applyStepUpdate, actionLineOf, stepProgressOf, MAX_STEPS } from '../lib/steps.mjs'

test('steps: normalize trims, dedupes, strips blanks and caps count', () => {
  assert.deepEqual(normalizeSteps(['  核对现状 ', '核对现状', '', null, '修改实现']), ['核对现状', '修改实现'])
  assert.equal(normalizeSteps(new Array(12).fill(0).map((_, i) => '阶段' + i)).length, MAX_STEPS)
  assert.deepEqual(normalizeSteps('not-array'), [])
})

test('steps: applyStepUpdate updates currentStep, steps and note; clamps out-of-range', () => {
  const t = { steps: [], currentStep: 0 }
  applyStepUpdate(t, { steps: ['核对现状', '修改实现', '验证结果', '汇报产出'], currentStep: 1, note: '正在核对现状' }, 1000)
  assert.deepEqual(t.steps, ['核对现状', '修改实现', '验证结果', '汇报产出'])
  assert.equal(t.currentStep, 1); assert.equal(t.stepNote, '正在核对现状'); assert.equal(t.stepUpdatedAt, 1000)
  applyStepUpdate(t, { currentStep: 99, note: '  ' }, 2000)
  assert.equal(t.currentStep, 4); assert.equal(t.stepNote, '')
  applyStepUpdate(t, { currentStep: -3 }, 3000)
  assert.equal(t.currentStep, 0)
})

test('steps: actionLineOf prefers note, then current step, then currentActivity/sub', () => {
  const t = { state: 'doing', flag: 'run', steps: ['核对现状', '验证结果'], currentStep: 2, stepNote: '正在验证 8081 的续跑结果', currentActivity: '跑命令', sub: '正在跑' }
  assert.equal(actionLineOf(t), '正在验证 8081 的续跑结果')
  t.stepNote = ''
  assert.match(actionLineOf(t), /验证结果/)
  t.currentStep = 0
  assert.equal(actionLineOf(t), '跑命令')
  t.currentActivity = ''
  assert.equal(actionLineOf(t), '正在跑')
})

test('steps: stepProgressOf marks done/doing/todo for an active task', () => {
  const t = { state: 'doing', flag: 'run', steps: ['核对现状', '修改实现', '验证结果', '汇报产出'], currentStep: 2 }
  const p = stepProgressOf(t)
  assert.equal(p.kind, 'steps'); assert.equal(p.total, 4); assert.equal(p.current, 2)
  assert.deepEqual(p.steps.map(s => s.state), ['done', 'doing', 'todo', 'todo'])
})

test('steps: stepProgressOf handles done tasks and legacy tasks without steps', () => {
  const done = stepProgressOf({ state: 'done', flag: 'done', steps: ['a', 'b'], currentStep: 0 })
  assert.equal(done.current, 2); assert.ok(done.steps.every(s => s.state === 'done'))
  const legacy = stepProgressOf({ state: 'doing', flag: 'run', progress: [{ at: 1, text: '写文件 · 改代码/文件' }, { at: 2, text: '跑测试 · 跑命令' }] })
  assert.equal(legacy.kind, 'progress'); assert.equal(legacy.total, 2); assert.equal(legacy.current, 2)
  assert.equal(legacy.steps[0].state, 'done'); assert.equal(legacy.steps[1].state, 'doing')
  const empty = stepProgressOf({ state: 'todo', flag: 'wait' })
  assert.equal(empty.kind, 'none'); assert.equal(empty.total, 0)
})

test('steps: reset and finish keep planned steps but move the pointer', () => {
  const t = { steps: ['a', 'b', 'c'], currentStep: 2, stepNote: 'x', stepUpdatedAt: 5 }
  resetStepProgress(t)
  assert.equal(t.currentStep, 0); assert.equal(t.stepNote, ''); assert.deepEqual(t.steps, ['a', 'b', 'c'])
  finishStepProgress(t)
  assert.equal(t.currentStep, 3)
})
