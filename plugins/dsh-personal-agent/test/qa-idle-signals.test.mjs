import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
process.env.OPENVIKING_BASE = 'http://127.0.0.1:9'
import { apply } from '../index.js'
import { qaIdleSignalLines, qaIdleFindings, qaBucketKey, qaBucketRange, buildQaReviewInput, detectSignals } from '../lib/qa.mjs'

const REFUSAL = '失败留痕可重试，不影响前台聊天：MODEL_REFUSED: provider "codebuddy" model "hy4std" does not support reasoning effort "off" [UNSUPPORTED_REASONING_EFFORT]'

function fakeCtx() {
  let handler = null
  const streams = []
  const events = {}
  const sessionEvents = []
  const ctx = {
    logger: () => ({ info() {}, warn() {}, error() {} }),
    get(name) {
      if (name === 'webServer') return { register(route) { handler = route.handler; return () => {} } }
      if (name === 'tools') return { register() {} }
      if (name === 'agents') return { get: () => undefined, list: () => [] }
      if (name === 'modelController') return { catalog: async () => ({ groups: [], failures: [] }) }
      if (name === 'llm') return { stream: async function* (request) { streams.push(request); yield { type: 'text-delta', text: '{"verdict":"ok","findings":[],"handbook":[]}' } } }
      if (name === 'agentPresets') return { list: async () => [{ id: 'ptc', name: 'ptc' }] }
      if (name === 'sessionController') return { events: async () => ({ records: sessionEvents, hasMore: false }), create: async () => ({ sessionId: 'sec-1' }), rename: async () => {}, selectModel: async () => {}, prompt: async () => ({ accepted: true }) }
      if (name === 'workspaceRegistry') return { create: async () => ({ id: 'ws-1' }) }
      if (name === 'permissionPresets') return { set() {} }
      return undefined
    },
    on(name, cb) { (events[name] = events[name] || []).push(cb); return () => {} },
    inject(deps, cb) { if (Array.isArray(deps)) { if (deps.includes('webServer')) cb({ webServer: ctx.get('webServer'), effect: ctx.effect }); return } cb(ctx) },
    effect(fn) { return fn() },
  }
  return { ctx, streams, sessionEvents,
    request: (body) => new Promise((resolve) => {
      const res = { writeHead() {}, end(payload) { resolve(JSON.parse(String(payload))) } }
      const req = { method: 'POST', url: '/plugin/dsh-personal-agent', headers: {}, on(event, cb) { if (event === 'data') cb(Buffer.from(JSON.stringify(body))); if (event === 'end') cb() } }
      handler(req, res, { principal: { kind: 'owner' } })
    }) }
}

function idleState(start) {
  const gate = []
  for (let i = 0; i < 990; i++) gate.push({ id: 'g' + i, at: start + 60_000 + i * 1000, title: '秘书复核暂时没判定', source: '秘书复核', tier: 'inapp', reason: REFUSAL, key: 'review-judge-failed:pa-review-t1:' + i })
  const tasks = []
  for (let i = 0; i < 18; i++) tasks.push({ id: 't' + i, title: '复核任务 ' + i, state: 'doing', review: { state: 'pending', judgePending: true, judgeLastError: '判官证据不在复核材料里', judgeAttempts: 3 }, createdAt: 1 })
  tasks.push({ id: 't18', title: '复核任务 18', state: 'doing', review: { state: 'pending' }, createdAt: 1 })
  return { version: 2, secretarySessionId: 'sec-1', secretarySessionNamed: true, tasks, gate, decisions: [], approvals: [], chat: [], handled: [], streams: [], learningLog: [], suggestions: [], consultations: [] }
}

function withState(fn) {
  return async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pa-qa-idle-'))
    const prev = process.env.DSH_HOME; process.env.DSH_HOME = dir
    try { await fn(dir, join(dir, 'personal-agent', 'state.json')) } finally { if (prev === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prev; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) }
  }
}

test('真实 8080 数据可复现漏报：旧检查项与评审输入都看不到判官空转', () => {
  const now = Date.now()
  const key = qaBucketKey(now - 30 * 60 * 1000)
  const range = qaBucketRange(key)
  const state = idleState(range.start)
  const turns = [{ turn: 1, start: range.start + 10, end: range.start + 100, durationMs: 90, reason: 'completed', users: [], assistants: [], calls: [], errors: [], usage: {}, userText: '看一下任务', replyText: '好的', steps: 0, model: '', done: true }]
  const det = detectSignals(turns, { tasks: state.tasks })
  assert.deepEqual(det.signals, [], '确定性信号只看秘书会话里的工具报错/重复调用，判官空转完全不看')
  const effects = { lines: [], judgeSummaries: [] }
  const input = buildQaReviewInput({ key }, turns, det, effects)
  assert.doesNotMatch(input, /判官|review-judge-failed|judgePending|MODEL_REFUSED/, '旧评审输入不含后台判官失败信息，模型无从判断')
  assert.doesNotMatch(JSON.stringify(effects), /review-judge-failed/)
})

test('空转规则从真实数据给出非 ok 结论：失败留痕、被拒调用、judgePending 堆积', () => {
  const now = Date.now()
  const key = qaBucketKey(now - 30 * 60 * 1000)
  const range = qaBucketRange(key)
  const state = idleState(range.start)
  const findings = qaIdleFindings(state, range.start, range.end, key)
  assert.equal(findings.length, 3)
  assert.ok(findings.every(f => f.level === 'high' && f.source === 'idle-rules' && f.windowKey === key))
  assert.match(findings.map(f => f.evidence).join('；'), /990 条/)
  assert.match(findings.map(f => f.evidence).join('；'), /MODEL_REFUSED|UNSUPPORTED_REASONING_EFFORT/)
  assert.match(findings.map(f => f.evidence).join('；'), /judgePending.*18 件/)
  const lines = qaIdleSignalLines(state, range.start, range.end).join('\n')
  assert.match(lines, /累计 990 条/)
  assert.match(lines, /judgePending.*18 件/)
  assert.match(lines, /UNSUPPORTED_REASONING_EFFORT/)
  const effects = { lines: [], judgeSummaries: [], idleSignals: qaIdleSignalLines(state, range.start, range.end) }
  assert.match(buildQaReviewInput({ key }, [], detectSignals([]), effects), /秘书复核空转信号/)
  assert.deepEqual(qaIdleSignalLines({ gate: [], tasks: [] }, range.start, range.end).slice(1), ['秘书复核失败留痕：窗口内 0 条，累计 0 条；其中内部 LLM 被拒（MODEL_REFUSED/档位或额度）累计 0 条、窗口内 0 条', '待重试复核（judgePending）：0 件；带失败原因（judgeLastError）：0 件；复核未完成（review pending）：0 件'])
  assert.deepEqual(qaIdleFindings({ gate: [], tasks: [] }, range.start, range.end, key), [], '健康状态不产生空转发现')
})
