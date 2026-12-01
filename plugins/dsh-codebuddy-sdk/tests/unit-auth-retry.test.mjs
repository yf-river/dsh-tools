import { test } from 'node:test'
import assert from 'node:assert/strict'
import { canRetryAuth } from '../src/worker.ts'

const auth = { code: 'AUTH', message: '401' }
const ok = { cancelled: false, emitted: false, tokenChanged: true, attemptsLeft: true }

test('AUTH 且未产出、未取消、有新 token 时才重试', () => {
  assert.equal(canRetryAuth(auth, ok), true)
})
test('非 AUTH 错误不重试', () => {
  assert.equal(canRetryAuth({ code: 'SERVER', message: 'x' }, ok), false)
})
test('已经产出内容不重试，避免重复计费', () => {
  assert.equal(canRetryAuth(auth, { ...ok, emitted: true }), false)
})
test('用户取消不重试', () => {
  assert.equal(canRetryAuth(auth, { ...ok, cancelled: true }), false)
})
test('token 未变（登录没刷新）不重试', () => {
  assert.equal(canRetryAuth(auth, { ...ok, tokenChanged: false }), false)
})
test('没有重试次数不重试', () => {
  assert.equal(canRetryAuth(auth, { ...ok, attemptsLeft: false }), false)
})
