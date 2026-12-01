import { test } from 'node:test'
import assert from 'node:assert/strict'
import { assertFrameBudget } from '../src/frame-budget.ts'

const frames = count => Array.from({ length: count }, (_, i) => ({ type: 'message', role: 'user', content: [{ type: 'input_text', text: `u${i}` }] }))

test('帧数未超限时放行', () => {
  assert.doesNotThrow(() => assertFrameBudget(frames(3800), 3800))
  assert.doesNotThrow(() => assertFrameBudget(frames(1), 3800))
})

test('超限时抛 context-overflow，让 DSH 去压缩，而不是插件硬删', () => {
  assert.throws(
    () => assertFrameBudget(frames(3801), 3800),
    error => error.code === 'CONTEXT_WINDOW_EXCEEDED' && /3801 帧/.test(error.message),
  )
})

test('maxFrames 为 0 时关闭预检', () => {
  assert.doesNotThrow(() => assertFrameBudget(frames(5000), 0))
})

test('压缩请求放宽上限：否则摘要永远无法压缩它自己触碰到的历史', () => {
  // 3501 帧的历史会触发普通请求的预检，但摘要请求必须能发出，否则压缩死锁。
  assert.throws(() => assertFrameBudget(frames(3501), 3500), error => error.code === 'CONTEXT_WINDOW_EXCEEDED')
  assert.doesNotThrow(() => assertFrameBudget(frames(3501), 3500, 'compaction'))
  assert.doesNotThrow(() => assertFrameBudget(frames(3900), 3500, 'compaction'))
})

test('压缩请求仍然受 SDK 硬上限保护', () => {
  assert.throws(
    () => assertFrameBudget(frames(4001), 3500, 'compaction'),
    error => error.code === 'CONTEXT_WINDOW_EXCEEDED' && /4000 帧/.test(error.message),
  )
})
