import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../index.js'
import { HANDBOOK_CARD_SOURCE, handbookCandidateIdOf, handbookCardOf } from '../lib/qa.mjs'

const HANDBOOK_URI = 'viking://user/default/memories/preferences/default/人生搭子秘书工作手册.md'
const DOC = ['# 手册', '', '## 一、队伍与分工', '- 秘书接话。', '', '## 二、轻地图', '- 找插件先看清单。', '', '## 三、工作习惯', '1. 先定位。', '', '## 四、高频剧本', '- 找插件：查清单。', ''].join('\n')

function fakeCtx() {
  let handler = null
  const ctx = {
    logger: () => ({ info() {}, warn() {}, error() {} }),
    get(name) {
      if (name === 'webServer') return { register(route) { handler = route.handler; return () => {} } }
      if (name === 'tools') return { register() {} }
      if (name === 'agents') return { get: () => undefined, list: () => [] }
      if (name === 'sessionController') return { create: async () => ({ sessionId: 'sec-1' }), rename: async () => {}, selectModel: async () => {}, prompt: async () => ({ accepted: true }), events: async () => ({ records: [] }) }
      if (name === 'workspaceRegistry') return { create: async () => ({ id: 'ws-1' }) }
      return undefined
    },
    on() { return () => {} },
    inject(deps, cb) { if (Array.isArray(deps) && (deps.includes('webServer') || deps.includes('tools'))) cb({ webServer: ctx.get('webServer'), tools: ctx.get('tools'), effect: ctx.effect }); else cb(ctx) },
    effect(fn) { return fn() },
  }
  return {
    ctx,
    request: (body) => new Promise(resolve => {
      const res = { writeHead() {}, end(payload) { resolve(JSON.parse(String(payload))) } }
      const req = { method: 'POST', url: '/plugin/dsh-personal-agent', headers: {}, on(event, cb) { if (event === 'data') cb(Buffer.from(JSON.stringify(body))); if (event === 'end') cb() } }
      handler(req, res, { principal: { kind: 'owner' } })
    })
  }
}

const candidate = (id, text, overrides = {}) => ({ id, section: '习惯', text, evidence: '一轮内 9 次 bash 反复 sed 同一段', turn: 7, windowKey: '2026-12-29 09:30', state: 'pending', createdAt: 1798480000000, ...overrides })

function setup(dir, candidates) {
  mkdirSync(join(dir, 'personal-agent'), { recursive: true })
  const stateFile = join(dir, 'personal-agent', 'state.json')
  writeFileSync(stateFile, JSON.stringify({ version: 2, secretarySessionId: 'sec-1', secretarySessionNamed: true, tasks: [], decisions: [], approvals: [], gate: [], chat: [], handled: [], streams: [], learningLog: [], suggestions: [], consultations: [], qa: { reports: [], signals: [], handbook: candidates, lastCheckedAt: 0, lastError: '' } }))
  const writes = []
  const prevFetch = globalThis.fetch
  globalThis.fetch = async (url, init = {}) => {
    if (String(url).includes('/api/v1/content/write')) { writes.push(JSON.parse(init.body)); return { ok: true, json: async () => ({ status: 'ok' }) } }
    if (String(url).includes('/api/v1/content/read')) return { ok: true, text: async () => JSON.stringify({ status: 'ok', result: writes.length ? writes[writes.length - 1].content : DOC }) }
    return { ok: true, json: async () => ({ status: 'ok', result: {} }), text: async () => '' }
  }
  const { ctx, request } = fakeCtx()
  apply(ctx, { stateFile, openvikingBase: 'http://ov-test' })
  return { request, writes, restore: () => { globalThis.fetch = prevFetch } }
}

test('integration: existing candidates become one card each; accept writes the handbook and reject ignores it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pa-handbook-flow-'))
  const first = setup(dir, [candidate('hc-a', '查同一文件一次读足范围。')])
  try {
    const opened = await first.request({ action: 'state' })
    const cardsOf = s => s.state.tasks.filter(t => t.source?.adapter === HANDBOOK_CARD_SOURCE)
    assert.equal(cardsOf(opened).length, 1)
    const card = cardsOf(opened)[0]
    assert.equal(card.id, handbookCandidateIdOf('hc-a'))
    assert.equal(card.title, '手册候选 · 习惯')
    assert.equal(card.card.action, '做法：查同一文件一次读足范围。')
    assert.match(card.card.evidence, /一轮内 9 次 bash 反复 sed 同一段/)
    assert.match(card.card.evidence, /所属小节：习惯/)
    for (const label of ['依据', '差距', '好处', '风险']) assert.match(card.card.why, new RegExp(label + '：'))
    assert.deepEqual(card.options.map(o => [o.label, o.value]), [['采纳', 'accept'], ['不改', 'reject']])
    const again = await first.request({ action: 'humanTaskRead', id: card.id })
    assert.equal(again.task.id, card.id)
    const later = await first.request({ action: 'state' })
    assert.equal(cardsOf(later).length, 1, 'no duplicate card')
    const accepted = await first.request({ action: 'humanAnswer', id: card.id, value: 'accept' })
    assert.equal(accepted.ok, true)
    assert.equal(accepted.state.qa.handbook.find(c => c.id === 'hc-a').state, 'accepted')
    assert.equal(cardsOf(accepted)[0].status, 'done')
    assert.equal(first.writes.length, 1, 'accept writes the OpenViking handbook')
    assert.equal(first.writes[0].uri, HANDBOOK_URI)
    assert.match(first.writes[0].content, /## 三、工作习惯\n1\. 先定位。\n- 查同一文件一次读足范围。/)
  } finally { first.restore() }
  const second = setup(dir, [candidate('hc-a', '查同一文件一次读足范围。'), candidate('hc-b', '明确指令直接派活。', { section: '分工', evidence: '6 次 bash 后才 task_create' })])
  try {
    const state = await second.request({ action: 'state' })
    const cardsOf = s => s.state.tasks.filter(t => t.source?.adapter === HANDBOOK_CARD_SOURCE)
    assert.equal(cardsOf(state).length, 2)
    const rejected = await second.request({ action: 'humanAnswer', id: handbookCandidateIdOf('hc-b'), value: 'reject' })
    assert.equal(rejected.state.qa.handbook.find(c => c.id === 'hc-b').state, 'dismissed')
    assert.equal(rejected.state.tasks.find(t => t.id === handbookCandidateIdOf('hc-b')).answerValue, 'reject')
    assert.equal(second.writes.length, 0, '不改 does not touch the OpenViking handbook')
    const decided = await second.request({ action: 'handbookDecide', id: 'hc-a', decision: 'accept' })
    assert.equal(decided.ok, true)
    assert.equal(decided.state.qa.handbook.find(c => c.id === 'hc-a').state, 'accepted')
    assert.equal(decided.state.tasks.find(t => t.id === handbookCandidateIdOf('hc-a')).status, 'done')
    assert.equal(second.writes.length, 1, 'quality page accept also writes the handbook')
  } finally { second.restore(); rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) }
})

test('integration: eight real candidates refresh seven retrospective cards, drop the conflict and keep accept/reject writes unique', async () => {
  const ids = ['hc-f7782cdd', 'hc-ee4f7abb', 'hc-e49f5558', 'hc-fbbe8ab0', 'hc-b4e97d92', 'hc-c6b26783', 'hc-13d072d5', 'hc-d1f788fe']
  const dir = mkdtempSync(join(tmpdir(), 'pa-handbook-eight-'))
  const run = setup(dir, ids.map(id => candidate(id, '候选原文：' + id)))
  try {
    const opened = await run.request({ action: 'state' })
    const cards = opened.state.tasks.filter(t => t.source?.adapter === HANDBOOK_CARD_SOURCE)
    assert.equal(cards.length, 7)
    assert.equal(cards.some(t => t.id === handbookCandidateIdOf('hc-e49f5558')), false)
    const dropped = opened.state.qa.handbook.find(c => c.id === 'hc-e49f5558')
    assert.equal(dropped.state, 'dismissed')
    assert.equal(dropped.decision, 'drop')
    for (const card of cards) {
      assert.equal(card.title, card.card.title)
      const candidate = opened.state.qa.handbook.find(c => handbookCandidateIdOf(c.id) === card.id)
      assert.equal(card.card.action, handbookCardOf(candidate).action)
      for (const label of ['依据', '差距', '好处', '风险']) assert.match(card.card.why, new RegExp(label + '：'))
      assert.deepEqual(card.options.map(o => [o.label, o.value]), [['采纳', 'accept'], ['不改', 'reject']])
    }
    const refresh = await run.request({ action: 'state' })
    assert.equal(refresh.state.tasks.filter(t => t.source?.adapter === HANDBOOK_CARD_SOURCE).length, 7)
    const rejected = await run.request({ action: 'humanAnswer', id: handbookCandidateIdOf('hc-f7782cdd'), value: 'reject' })
    assert.equal(rejected.state.qa.handbook.find(c => c.id === 'hc-f7782cdd').state, 'dismissed')
    assert.equal(run.writes.length, 0)
    const accepted = await run.request({ action: 'humanAnswer', id: handbookCandidateIdOf('hc-ee4f7abb'), value: 'accept' })
    assert.equal(accepted.state.qa.handbook.find(c => c.id === 'hc-ee4f7abb').state, 'accepted')
    assert.equal(run.writes.length, 1)
    const repeated = await run.request({ action: 'state' })
    assert.equal(repeated.state.tasks.filter(t => t.source?.adapter === HANDBOOK_CARD_SOURCE).length, 7)
    assert.equal(run.writes.length, 1, 'accepted handbook rule is not written twice')
  } finally { run.restore(); rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) }
})
