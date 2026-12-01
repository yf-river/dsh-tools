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

test('首个 token 之前的瞬时失败允许重试，超出次数才阻止', () => {
  const c = new AbortController(), p = requestPolicy(c)
  p.resolve(MODEL_URL, env)
  p.resolve(MODEL_URL, env)
  assert.equal(c.signal.aborted, false)
  p.resolve(MODEL_URL, env)
  assert.throws(() => p.resolve(MODEL_URL, env), error => error.code === 'CODEBUDDY_RETRY_BLOCKED')
  assert.equal(c.signal.aborted, true)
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
