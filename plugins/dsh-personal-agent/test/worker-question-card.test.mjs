import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../index.js'

const OV_DEAD = 'http://127.0.0.1:1'
const wait = (ms = 60) => new Promise(resolve => setTimeout(resolve, ms))

function fakeCtx(verdictText) {
  let handler = null
  const events = {}
  const prompts = []
  const llmCalls = []
  const agents = new Map([['worker-1', { status: 'idle', session: { id: 'worker-1' } }]])
  const llm = {
    listProviders: () => [], listModels: async () => [], resolveModelInfo: async () => null,
    stream: async function* (request) {
      if (String(request.system || '').includes('逐级上报判断')) { llmCalls.push(request); yield { type: 'text-delta', text: verdictText } }
      else yield { type: 'text-delta', text: '' }
    }
  }
  const ctx = {
    logger: () => ({ info() {}, warn() {}, error() {} }),
    get(name) {
      if (name === 'llm') return llm
      if (name === 'webServer') return { register(route) { handler = route.handler; return () => {} }, effect: () => {} }
      if (name === 'tools') return { register() { return () => {} } }
      if (name === 'agents') return { get: (id) => agents.get(id), list: () => [] }
      if (name === 'sessionController') return {
        create: async () => ({ sessionId: 'sec-1' }), rename: async () => {}, selectModel: async () => {},
        prompt: async (req) => { prompts.push(req); return { accepted: true } },
        resolveAgent: async () => ({ agent: { followup: (msg) => prompts.push({ sessionId: 'sec-1', content: [{ type: 'text', text: msg }] }) } }),
        events: async () => ({ records: [] })
      }
      if (name === 'workspaceRegistry') return { create: async () => ({ id: 'ws-1' }) }
      return undefined
    },
    on(name, cb) { (events[name] = events[name] || []).push(cb); return () => {} },
    inject(deps, cb) { if (Array.isArray(deps) && deps.includes('webServer')) cb({ webServer: ctx.get('webServer'), effect: ctx.effect }); else cb(ctx) },
    effect(fn) { return fn() }
  }
  return {
    ctx, prompts, llmCalls, events,
    emitSession: async (session, event) => { for (const cb of events['session/event'] || []) await cb(session, event) },
    emitQuestion: (questions) => (async () => { for (const cb of events['user-questions/request'] || []) { const result = await cb({ agent: { session: { id: 'worker-1' } }, questions, callId: 'call-1' }, async () => ({ answers: [], delegated: true })); if (result && !result.delegated) return result } return { answers: [], delegated: true } })(),
    request: (body) => new Promise(resolve => {
      const res = { writeHead() {}, end(payload) { resolve(JSON.parse(String(payload))) } }
      const req = { method: 'POST', url: '/plugin/dsh-personal-agent', headers: {}, on(event, cb) { if (event === 'data') cb(Buffer.from(JSON.stringify(body))); if (event === 'end') cb() } }
      handler(req, res, { principal: { kind: 'owner' } })
    })
  }
}

function setup(dir) {
  mkdirSync(join(dir, 'personal-agent'), { recursive: true })
  const stateFile = join(dir, 'personal-agent', 'state.json')
  const task = { id: 't1', title: '低风险核对任务', owner: 'ai', state: 'doing', flag: 'run', flagText: '运行中', sessionId: 'worker-1', goal: '安静推进', detail: '只核对，不改动生产', events: [], createdAt: 1 }
  writeFileSync(stateFile, JSON.stringify({ version: 2, secretarySessionId: 'sec-1', secretarySessionNamed: true, tasks: [task], decisions: [], approvals: [], gate: [], chat: [], handled: [], streams: [], learningLog: [], suggestions: [], consultations: [] }))
  return stateFile
}

async function withFlow(verdictText, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'pa-worker-question-'))
  const prevHome = process.env.DSH_HOME
  process.env.DSH_HOME = dir
  try {
    const stateFile = setup(dir)
    const fake = fakeCtx(verdictText)
    apply(fake.ctx, { stateFile, openvikingBase: OV_DEAD })
    await fake.request({ action: 'state' })
    await fake.emitSession({ id: 'worker-1' }, { type: 'turn/start', seq: 1 })
    const saved = () => JSON.parse(readFileSync(stateFile, 'utf8'))
    return await fn({ fake, saved })
  } finally { if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) }
}

const EXECUTIVE = [{ id: 'q1', question: '临时文件写哪里？', options: [{ label: '用 /tmp/a.txt' }, { label: '用 /tmp/b.txt' }] }]
const DECISION = [{ id: 'q2', question: '验收口径要不要改成按证据齐不返工？', options: [{ label: '改口径' }, { label: '按原口径' }] }]
const executiveVerdict = JSON.stringify({ answerable: true, kind: 'executive', answers: [{ id: 'q1', selected: ['用 /tmp/a.txt'] }], why: '任务说明里指定了路径' })
const decisionVerdict = JSON.stringify({ answerable: false, kind: 'user-decision', checked: '任务卡、项目口径与用户记忆', reason: '这会改验收口径，秘书不能替你定', recommend: '改口径', why: '需要用户拍板' })

test('executive question: secretary answers the Worker directly, no card, no decisions, no front-chat wake-up', async () => {
  await withFlow(executiveVerdict, async ({ fake, saved }) => {
    const verdict = await fake.emitQuestion(EXECUTIVE)
    assert.deepEqual(verdict.answers, [{ id: 'q1', selected: ['用 /tmp/a.txt'] }])
    const s = saved()
    assert.equal(s.decisions.length, 0)
    assert.equal(s.tasks.filter(t => t.owner === 'human').length, 0)
    const task = s.tasks.find(t => t.id === 't1')
    assert.equal(task.autoAnswers.length, 1)
    assert.equal(task.autoAnswers[0].kind, 'executive')
    assert.equal(task.flag, 'run', 'Worker keeps running')
    assert.equal(fake.prompts.length, 0, 'no prompt to the front chat session')
    assert.equal(s.chat.length, 0)
    assert.match(fake.llmCalls[0].system, /逐级上报判断/)
    assert.match(fake.llmCalls[0].messages[0].content[0].text, /任务卡 \/ 项目口径/)
  })
})

test('user-decision question: exactly one 等你处理 card with secretary advice and reason', async () => {
  await withFlow(decisionVerdict, async ({ fake, saved }) => {
    const pending = fake.emitQuestion(DECISION)
    let s = null
    for (let i = 0; i < 20; i++) { await wait(50); s = saved(); if (s.decisions.length) break }
    assert.equal(s.decisions.length, 1)
    const cards = s.tasks.filter(t => t.owner === 'human' && t.status === 'open')
    assert.equal(cards.length, 1)
    const card = cards[0]
    assert.equal(card.kind, 'decision')
    assert.equal(card.recommend, 'opt0')
    assert.ok(!('deadline' in card) && !('decisionPolish' in card))
    assert.match(card.detail, /秘书建议：改口径（默认选项）/)
    assert.doesNotMatch(card.detail, /截止时间|最晚|什么时候要定/)
    assert.match(card.reason, /秘书已查：任务卡、项目口径与用户记忆/)
    assert.match(card.reason, /为什么答不了：.*验收口径/)
    assert.equal(card.source.ref, s.decisions[0].id)
    assert.equal(s.decisions[0].recommend, 'opt0')
    assert.equal(s.tasks.find(t => t.id === 't1').flagText, '等你')
    assert.equal(fake.prompts.length, 0, 'no popup and no front-chat prompt')
    assert.equal(s.chat.length, 0)
    const answered = await fake.request({ action: 'humanAnswer', id: card.id, value: 'opt0' })
    assert.equal(answered.answered, true)
    assert.deepEqual((await pending).answers, [{ id: 'q2', selected: ['改口径'] }])
  })
})

test('humanAnswer writes the answer back to the parent task and lets the Worker continue', async () => {
  await withFlow(decisionVerdict, async ({ fake, saved }) => {
    const pending = fake.emitQuestion(DECISION)
    let card = null
    for (let i = 0; i < 20; i++) { await wait(50); card = saved().tasks.find(t => t.owner === 'human' && t.status === 'open'); if (card) break }
    assert.ok(card)
    const answered = await fake.request({ action: 'humanAnswer', id: card.id, value: 'opt0' })
    assert.equal(answered.answered, true)
    assert.deepEqual((await pending).answers, [{ id: 'q2', selected: ['改口径'] }])
    const s = saved()
    const done = s.tasks.find(t => t.id === card.id)
    assert.equal(done.status, 'done')
    assert.equal(done.answerValue, 'opt0')
    assert.equal(done.events.filter(e => e.type === 'answered').length, 1)
    assert.equal(s.decisions[0].status, 'resolved')
    const parent = s.tasks.find(t => t.id === 't1')
    assert.equal(parent.flag, 'run')
    assert.match(parent.sub, /继续/)  // answerHumanTask writes 你已回复, followupWorker continues the same task
    assert.ok((parent.conversationDecisions || []).some(d => String(d.text).includes('改口径')))
    assert.ok(fake.prompts.every(p => p.sessionId !== 'sec-1'), 'no wake-up of the front chat session')
    assert.ok(fake.prompts.some(p => p.sessionId === 'worker-1'), 'Worker is told to continue')
  })
})
