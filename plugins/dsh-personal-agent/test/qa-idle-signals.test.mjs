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

test('一条真实质检窗口落库非 ok 结论：模型照常调用，规则发现与通知同时落账', withState(async (dir, stateFile) => {
  mkdirSync(join(dir, 'personal-agent'), { recursive: true })
  const now = Date.now()
  const key = qaBucketKey(now - 30 * 60 * 1000)
  const range = qaBucketRange(key)
  writeFileSync(stateFile, JSON.stringify(idleState(range.start)))
  const fake = fakeCtx()
  apply(fake.ctx, { stateFile })
  fake.sessionEvents.push(
    { type: 'turn/start', seq: 1, time: range.start + 10, data: { turn: 1 } },
    { type: 'user/message', seq: 2, time: range.start + 20, data: { message: { content: [{ type: 'text', text: '看一下任务' }], source: { kind: 'user' } } } },
    { type: 'assistant/message', seq: 3, time: range.start + 30, data: { message: { content: [{ type: 'text', text: '好的' }], source: { kind: 'model' } } } },
    { type: 'turn/end', seq: 4, time: range.start + 40, data: { turn: 1, reason: { kind: 'completed' } } },
  )
  const res = await fake.request({ action: 'qaSample', key, force: true })
  assert.equal(res.ok, true)
  assert.equal(fake.streams.length, 1, 'QA 模型调用语义不变，仍然调用一次')
  assert.match(fake.streams[0].messages[0].content[0].text, /秘书复核空转信号/)
  const saved = JSON.parse(readFileSync(stateFile, 'utf8'))
  const report = saved.qa.reports.find(r => r.key === key)
  assert.ok(report)
  assert.equal(report.state, 'done')
  assert.equal(report.verdict, 'high')
  assert.equal(report.judge, 'model')
  assert.equal(report.findings.length, 3)
  assert.ok(report.findings.every(f => f.source === 'idle-rules'))
  assert.ok(saved.gate.some(g => g.key === 'qa-idle:' + key && g.tier === 'inapp' && /990 条/.test(g.reason)), '非 ok 结论的通知按 key 去重落库')
  assert.equal(saved.gate.filter(g => g.key === 'qa-idle:' + key).length, 1)
  const second = await fake.request({ action: 'qaSample', key, force: true })
  assert.equal(second.ok, true)
  assert.equal(JSON.parse(readFileSync(stateFile, 'utf8')).gate.filter(g => g.key === 'qa-idle:' + key).length, 1, '重跑同一窗口不重复落通知')
}))

test('无对话但有判官空转时仍出报告；健康空窗口不出报告', withState(async (dir, stateFile) => {
  mkdirSync(join(dir, 'personal-agent'), { recursive: true })
  const now = Date.now()
  const key = qaBucketKey(now - 30 * 60 * 1000)
  const range = qaBucketRange(key)
  writeFileSync(stateFile, JSON.stringify(idleState(range.start)))
  const fake = fakeCtx()
  apply(fake.ctx, { stateFile })
  const res = await fake.request({ action: 'qaSample', key })
  assert.equal(res.ok, true)
  const report = JSON.parse(readFileSync(stateFile, 'utf8')).qa.reports.find(r => r.key === key)
  assert.ok(report, '空转本身足以触发质检窗口')
  assert.equal(report.verdict, 'high')
  assert.equal(report.judge, 'rules', '没有秘书对话时不调用模型')
  assert.equal(report.findings.length, 3)
  assert.equal(fake.streams.length, 0)
}))
