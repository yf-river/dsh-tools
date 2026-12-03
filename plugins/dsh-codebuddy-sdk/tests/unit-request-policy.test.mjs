import { test } from 'node:test'
import assert from 'node:assert/strict'
import { requestPolicy } from '../src/request-policy.ts'

const env = { HTTPS_PROXY: 'http://proxy.invalid:8080', NO_PROXY: 'localhost' }
const MODEL_URL = 'https://api.example/v1/chat/completions'

test('公开 HTTP 策略允许目录请求，保留代理环境', () => {
  const p = requestPolicy(new AbortController())
  assert.deepEqual(p.resolve('https://api.example/models', env), { proxyUrl: env.HTTPS_PROXY, noProxy: 'localhost' })
})

test('已经产出内容后追加模型请求会被阻止', () => {
  const c = new AbortController(), p = requestPolicy(c)
  p.resolve(MODEL_URL, env)
  p.markStreaming()
  assert.throws(() => p.resolve(MODEL_URL, env), error => error.code === 'CODEBUDDY_RETRY_BLOCKED')
  assert.equal(c.signal.aborted, true)
})

test('无完整响应前的多次瞬时失败允许重试，到第 9 次才阻止（容忍 gemini 压缩后多次重试）', () => {
  const c = new AbortController(), p = requestPolicy(c)
  for (let i = 0; i < 8; i++) p.resolve(MODEL_URL, env)
  assert.equal(c.signal.aborted, false)
  assert.throws(() => p.resolve(MODEL_URL, env), error => error.code === 'CODEBUDDY_RETRY_BLOCKED')
  assert.equal(c.signal.aborted, true)
})

test('压缩后第一步：响应头失败、无内容，SDK 重试不被误拦', () => {
  // gemini 压缩后第一次请求只发出响应头就失败，worker 不会调用
  // markStreaming（因为没有真实内容 delta）。SDK 的第二次请求应放行。
  const c = new AbortController(), p = requestPolicy(c)
  p.resolve(MODEL_URL, env)          // 第一次请求
  // response_started 到达但无内容 => 不调用 markStreaming
  p.resolve(MODEL_URL, env)          // SDK 重试 => 必须放行
  assert.equal(c.signal.aborted, false)
})

test('每个请求各自计数，复位后不会误拦下一个请求', () => {
  const c = new AbortController(), p = requestPolicy(c)
  p.resolve(MODEL_URL, env)
  p.markStreaming()
  assert.throws(() => p.resolve(MODEL_URL, env))
  p.reset()
  assert.doesNotThrow(() => p.resolve(MODEL_URL, env))
  assert.equal(c.signal.aborted, true)
})
