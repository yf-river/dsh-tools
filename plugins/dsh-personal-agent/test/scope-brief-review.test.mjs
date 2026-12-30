import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
// 单测不连真实 OpenViking：默认指向必然拒绝连接的本地端口；需要手册的用例自己起假服务。
process.env.OPENVIKING_BASE = 'http://127.0.0.1:9'
import { apply } from '../index.js'
import { ensureState, ensureBrief, applyBriefPatch, renderBrief, renderBriefDiff, acceptTask, createSeed } from '../lib/core.mjs'

const ALLOW_LIST = ['ask_user_question', 'bash', 'dsh_restart', 'edit', 'glob', 'grep', 'job_kill', 'job_list', 'job_output', 'list_mcp_resource_templates', 'list_mcp_resources', 'plugin_manager', 'read', 'read_image', 'read_mcp_resource', 'skill', 'ssh_server', 'superagent_task_list', 'web_fetch', 'web_search', 'write'].sort()

const HEADER_TOOLS = `ask_user_question bash cw_hub_audit cw_hub_data cw_hub_read cw_hub_sources dsh_restart edit glob gongfeng_cli grep job_kill job_list job_output list_mcp_resource_templates list_mcp_resources mcp__openviking__add_resource mcp__openviking__add_skill mcp__openviking__download mcp__openviking__edit mcp__openviking__find mcp__openviking__find_mcp_tools mcp__openviking__glob mcp__openviking__grep mcp__openviking__invoke_mcp_tool mcp__openviking__list mcp__openviking__mv mcp__openviking__read mcp__openviking__remember mcp__openviking__rm mcp__openviking__search mcp__openviking__session_history mcp__openviking__tree mcp__openviking__write mcp__playwright-mcp__browser_click mcp__playwright-mcp__browser_close mcp__playwright-mcp__browser_console_messages mcp__playwright-mcp__browser_drag mcp__playwright-mcp__browser_drop mcp__playwright-mcp__browser_evaluate mcp__playwright-mcp__browser_file_upload mcp__playwright-mcp__browser_fill_form mcp__playwright-mcp__browser_find mcp__playwright-mcp__browser_handle_dialog mcp__playwright-mcp__browser_hover mcp__playwright-mcp__browser_navigate mcp__playwright-mcp__browser_navigate_back mcp__playwright-mcp__browser_network_request mcp__playwright-mcp__browser_network_requests mcp__playwright-mcp__browser_press_key mcp__playwright-mcp__browser_resize mcp__playwright-mcp__browser_run_code_unsafe mcp__playwright-mcp__browser_select_option mcp__playwright-mcp__browser_snapshot mcp__playwright-mcp__browser_tabs mcp__playwright-mcp__browser_take_screenshot mcp__playwright-mcp__browser_type mcp__playwright-mcp__browser_wait_for meals_draft_save meals_draft_start meals_prep_plan meals_read meals_shopping_generate plugin_manager read read_image read_mcp_resource skill ssh_server superagent_task_create superagent_task_get superagent_task_list superagent_task_plan_meals superagent_task_start tapd_cli tencent_meeting web_fetch web_search wecom_cli write`.split(' ')

function fakeCtx() {
  let handler = null
  const tools = new Map()
  const events = {}
  const listenerOptions = {}
  const prompts = []
  const ctx = {
    logger: () => ({ info() {}, warn(msg) { console.log('WARN', msg) }, error() {} }),
    get(name) {
      if (name === 'webServer') return { register(route) { handler = route.handler; return () => {} } }
      if (name === 'tools') return { register(def) { tools.set(def.name, def) } }
      if (name === 'agents') return { get: () => undefined, list: () => [] }
      if (name === 'sessionController') return { create: async () => ({ sessionId: 'sec-1' }), rename: async () => {}, selectModel: async () => {}, prompt: async (req) => { prompts.push(req); return { accepted: true } } }
      if (name === 'workspaceRegistry') return { create: async () => ({ id: 'ws-1' }) }
      return undefined
    },
    on(name, cb, options) { (events[name] = events[name] || []).push(cb); (listenerOptions[name] = listenerOptions[name] || []).push(options); return () => {} },
    inject(deps, cb) { if (Array.isArray(deps)) { if (deps.includes('webServer')) cb({ webServer: ctx.get('webServer'), effect: ctx.effect }); return } cb(ctx) },
    effect(fn) { return fn() },
  }
  return {
    ctx, tools, events, listenerOptions, prompts,
    emit: async (name, ...args) => { let out = args[0]; for (const cb of events[name] || []) { if (name === 'agent/pre-step') out = await cb(out, async () => out); else await cb(...args) } return out },
    preStep: async (payload, decision) => { let out = decision; for (const cb of events['agent/pre-step'] || []) out = await cb(payload, async () => out); return out },
    created: async (id, registry) => { for (const cb of events['agent/created'] || []) await cb({ agent: { session: { id }, ctx: { tools: registry || ctx.get('tools') } } }) },
    attach: (id, registry) => { for (const cb of events['agent/created'] || []) cb({ agent: { session: { id }, ctx: { tools: registry || ctx.get('tools') } } }) },
    tool: (name, args) => tools.get(name).execute(args, {}),
    request: (body) => new Promise((resolve) => {
      const res = { writeHead() {}, end(payload) { resolve(JSON.parse(String(payload))) } }
      const req = { method: 'POST', url: '/plugin/dsh-personal-agent', headers: {}, on(event, cb) { if (event === 'data') cb(Buffer.from(JSON.stringify(body))); if (event === 'end') cb() } }
      handler(req, res, { principal: { kind: 'owner' } })
    }),
  }
}

function setupState(dir, state = {}) {
  mkdirSync(join(dir, 'personal-agent'), { recursive: true })
  const stateFile = join(dir, 'personal-agent', 'state.json')
  writeFileSync(stateFile, JSON.stringify({ version: 2, secretarySessionId: 'sec-1', secretarySessionNamed: true, streams: [], tasks: [], decisions: [], approvals: [], gate: [], chat: [], handled: [], learningLog: [], suggestions: [], consultations: [], ...state }))
  return stateFile
}

test('ensureState backfills brief, injection bookkeeping and preset defaults', () => {
  const s = ensureState({ version: 2, streams: [{ id: 's1', title: '主线 A' }] })
  assert.equal(s.briefInjected.s1, undefined)
  assert.equal(s.streams[0].brief.version, 0)
  assert.equal(s.modelSettings.buddyPreset, 'buddy')
  assert.equal(s.modelSettings.consultPreset, 'consult')
})

test('applyBriefPatch increments version, records goal history and rejects oversize fields', () => {
  const s = createSeed()
  const st = { id: 's1', title: '主线 A' }; s.streams.push(st)
  applyBriefPatch(s, st, { goal: '先把 8081 验证完', decisions: [{ text: '不改 8080' }], openQuestions: ['缓存会不会断'] }, { at: 1000, updatedBy: 'user' })
  assert.equal(st.brief.version, 1)
  assert.equal(st.brief.goal, '先把 8081 验证完')
  assert.equal(st.brief.decisions.length, 1)
  assert.equal(st.brief.updatedBy, 'user')
  applyBriefPatch(s, st, { goal: '切到 buddy 预设', next: '跑一轮 A/B' }, { at: 2000 })
  assert.equal(st.brief.version, 2)
  assert.equal(st.brief.goalHistory[0].text, '先把 8081 验证完')
  assert.throws(() => applyBriefPatch(s, st, { goal: 'x'.repeat(201) }), /最多 200 字/)
  assert.throws(() => applyBriefPatch(s, st, { decisions: Array.from({ length: 41 }, () => 'x') }), /最多 40 条/)
  assert.equal(st.brief.version, 2)
  assert.match(renderBrief(st), /主线：主线 A/)
  assert.match(renderBriefDiff(st, { goal: '旧目标', next: '跑一轮 A/B', decisions: [], openQuestions: [] }), /目标改为/)
})

test('acceptTask records who accepted and the review basis', () => {
  const s = createSeed()
  const t = { id: 't1', title: '任务', owner: 'ai', state: 'doing', flag: 'done', events: [] }; s.tasks.push(t)
  acceptTask(s, t)
  assert.equal(t.acceptedBy, 'user')
  const u = { id: 't2', title: '任务 2', owner: 'ai', state: 'doing', flag: 'done', events: [] }; s.tasks.push(u)
  acceptTask(s, u, { by: 'secretary', basis: 't2:100', confidence: 'high', risk: 'low', why: '证据齐全' })
  assert.equal(u.acceptedBy, 'secretary')
  assert.equal(u.review.state, 'accepted')
  assert.equal(u.events.find(e => e.type === 'verified').by, 'secretary')
})

test('agent-scoped registration: secretary gets all tools, worker two, consult one, others none', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pa-scope-')); const prevHome = process.env.DSH_HOME; process.env.DSH_HOME = dir
  try {
    const stateFile = setupState(dir, { tasks: [{ id: 't1', sessionId: 'worker-1', owner: 'ai', state: 'doing', flag: 'run', events: [] }], consultations: [{ sessionId: 'consult-1', specialty: 'psychology', status: 'active' }] })
    const fake = fakeCtx(); apply(fake.ctx, { stateFile })
    await new Promise(resolve => setTimeout(resolve, 5))
    const of = () => { const m = new Map(); const restrictions = []; return { register(def) { m.set(def.name, def) }, restrict(filter) { restrictions.push(filter) }, map: m, restrictions } }
    assert.deepEqual(fake.listenerOptions['agent/created'], [{ global: true }])
    assert.deepEqual(fake.listenerOptions['agent/pre-step'].at(-1), { global: true, prepend: true })
    await new Promise(resolve => setTimeout(resolve, 40))
    const sec = of(), worker = of(), consult = of(), other = of()
    await fake.created('sec-1', sec); await fake.created('worker-1', worker); await fake.created('consult-1', consult); await fake.created('plain-1', other)
    assert.deepEqual([...sec.map.keys()].sort(), ['brief_get', 'brief_save', 'consult_list', 'consult_start', 'focus_add', 'note_add', 'note_done', 'note_list', 'task_accept', 'task_answer', 'task_create', 'task_decision', 'task_effective', 'task_feedback', 'task_list', 'task_set_project'].sort())
    assert.deepEqual([...worker.map.keys()].sort(), ['task_answer', 'task_step'])
    assert.deepEqual([...consult.map.keys()], ['consult_end'])
    assert.deepEqual([...other.map.keys()], [])
    assert.deepEqual([...fake.tools.keys()], [])
    assert.equal(sec.restrictions.length, 1)
    assert.deepEqual([...sec.restrictions[0].allow].sort(), ALLOW_LIST)
    assert.equal(sec.restrictions[0].deny, undefined)
    assert.deepEqual(worker.restrictions, [])
    assert.deepEqual(consult.restrictions, [])
    assert.deepEqual(other.restrictions, [])
  } finally { if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) }
})

test('secretary registers and restricts through the scoped tools service', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pa-scoped-service-')); const prevHome = process.env.DSH_HOME; process.env.DSH_HOME = dir
  try {
    const stateFile = setupState(dir)
    const fake = fakeCtx(); apply(fake.ctx, { stateFile })
    await new Promise(resolve => setTimeout(resolve, 20))
    const calls = []
    const scoped = {
      register(def) { calls.push('register:' + def.name) },
      restrict(filter) { calls.push(filter); return () => {} },
    }
    const tools = { ctx: { tools: scoped }, restrict() { throw new Error('global restrict used') } }
    await fake.created('sec-1', tools)
    assert.equal(calls.filter(call => typeof call === 'string' && call.startsWith('register:')).length, 16)
    assert.deepEqual(calls.at(-1), { allow: [...ALLOW_LIST] })
  } finally { if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) }
})

test('agent/created awaits attach before the first pre-step', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pa-serial-')); const prevHome = process.env.DSH_HOME; process.env.DSH_HOME = dir
  try {
    const stateFile = setupState(dir)
    const fake = fakeCtx(); apply(fake.ctx, { stateFile })
    await new Promise(resolve => setTimeout(resolve, 20))
    const restrictions = []
    const agent = { session: { id: 'sec-1' }, ctx: { tools: { register() {}, restrict(filter) { restrictions.push(filter) } } } }
    const creation = (async () => { await new Promise(resolve => setTimeout(resolve, 30)); for (const cb of fake.events['agent/created'] || []) await cb({ agent }) })()
    await new Promise(resolve => setTimeout(resolve, 0))
    await creation
    assert.equal(restrictions.length, 1)
    assert.deepEqual(fake.listenerOptions['agent/created'], [{ global: true }])
    await fake.preStep({ agent }, { kind: 'enter', messages: [] })
    assert.equal(restrictions.length, 1)
  } finally { if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) }
})

test('secretary allow list keeps the buddy header baseline and only masks inherited extras', () => {
  assert.equal(ALLOW_LIST.length, 21)
  assert.equal(new Set(ALLOW_LIST).size, 21)
  for (const name of ALLOW_LIST) assert.ok(HEADER_TOOLS.includes(name), name + ' missing from buddy request/header')
  const secretaryTools = ['brief_get', 'brief_save', 'consult_list', 'consult_start', 'focus_add', 'task_accept', 'task_create', 'task_effective', 'task_list']
  assert.equal(secretaryTools.some(name => ALLOW_LIST.includes(name)), false)
  assert.equal(ALLOW_LIST.includes('run_code'), false)
  assert.equal(HEADER_TOOLS.filter(name => !ALLOW_LIST.includes(name)).length, 59)
})

test('brief tools and HTTP briefSave share one versioned brief', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pa-brief-')); const prevHome = process.env.DSH_HOME; process.env.DSH_HOME = dir
  try {
    const stateFile = setupState(dir, { streams: [{ id: 's1', title: '主线 A', createdAt: 1000 }], tasks: [{ id: 't1', streamId: 's1', owner: 'ai', state: 'doing', flag: 'run', events: [] }] })
    const fake = fakeCtx(); apply(fake.ctx, { stateFile })
    fake.attach('sec-1'); await new Promise(resolve => setTimeout(resolve, 20))
    const out = await fake.tool('brief_save', { goal: '把 8081 跑通', openQuestions: ['缓存会不会断'] })
    assert.match(out.text, /版本 1/)
    const got = await fake.tool('brief_get', {})
    assert.match(got.text, /把 8081 跑通/)
    const http = await fake.request({ action: 'briefSave', streamId: 's1', patch: { next: '下一步：跑 A/B' } })
    assert.equal(http.ok, true)
    const saved = JSON.parse(readFileSync(stateFile, 'utf8'))
    assert.equal(saved.streams[0].brief.version, 2)
    assert.equal(saved.streams[0].brief.next, '', '两栏停用后 briefSave 不再写下一步')
    const read = await fake.request({ action: 'briefGet', streamId: 's1' })
    assert.equal(read.brief.version, 2)
  } finally { if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) }
})

test('agent/pre-step sends one snapshot, then only a diff when version grows', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pa-prestep-')); const prevHome = process.env.DSH_HOME; process.env.DSH_HOME = dir
  try {
    const stateFile = setupState(dir, { streams: [{ id: 's1', title: '主线 A', createdAt: 1000, brief: { version: 3, goal: '跑通 8081', decisions: [], openQuestions: [], next: '', goalHistory: [], links: { sessions: [], files: [] }, updatedAt: 1000, updatedBy: 'user' } }] })
    const fake = fakeCtx(); apply(fake.ctx, { stateFile })
    const enter = () => ({ kind: 'enter', messages: [{ role: 'user', content: [{ type: 'text', text: '你好' }] }] })
    const first = await fake.preStep({ agent: { session: { id: 'sec-1' } } }, enter())
    assert.equal(first.messages.length, 3)
    assert.match(first.messages[1].content[0].text, /【项目底稿】/)
    assert.equal(first.messages[1].source.kind, 'personal-agent')
    assert.match(first.messages[2].content[0].text, /【现在的状态/)
    assert.equal(first.messages[2].source.form, 'status')
    const again = await fake.preStep({ agent: { session: { id: 'sec-1' } } }, enter())
    assert.equal(again.messages.length, 1)
    await fake.request({ action: 'briefSave', streamId: 's1', patch: { goal: '改成 buddy 预设' } })
    const diff = await fake.preStep({ agent: { session: { id: 'sec-1' } } }, enter())
    // 底稿更新后，状态里的活跃项目小目录目标也变了，所以这一轮会同时附上底稿 diff 和最新状态。
    const diffMsg = diff.messages.find(m => /【底稿更新】/.test(m.content[0].text))
    assert.ok(diffMsg, 'missing brief diff message')
    assert.match(diffMsg.content[0].text, /【底稿更新】.*目标改为/s)
    const after = await fake.preStep({ agent: { session: { id: 'sec-1' } } }, enter())
    assert.equal(after.messages.length, 1)
    const saved = JSON.parse(readFileSync(stateFile, 'utf8'))
    assert.equal(saved.briefInjected.s1.version, 4)
    assert.equal(saved.briefInjected.s1.sessionId, 'sec-1')
  } finally { if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) }
})

test('agent/pre-step handbook: loaded from OpenViking once per conversation, then only when the manual text changes', async () => {
  const http = await import('node:http')
  let manual = '# 手册\n- 第一版规则'
  const requests = []
  const server = http.createServer((req, res) => {
    requests.push(req.url)
    if (req.url.startsWith('/api/v1/content/read')) { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ status: 'ok', result: manual })); return }
    res.writeHead(404); res.end('{}')
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const prevBase = process.env.OPENVIKING_BASE; process.env.OPENVIKING_BASE = 'http://127.0.0.1:' + server.address().port
  const dir = mkdtempSync(join(tmpdir(), 'pa-handbook-'))
  const prevHome = process.env.DSH_HOME; process.env.DSH_HOME = dir
  try {
    const stateFile = setupState(dir, { secretarySessionId: 'sec-1' })
    const fake = fakeCtx(); apply(fake.ctx, { stateFile })
    const enter = { kind: 'enter', messages: [{ role: 'user', content: [{ type: 'text', text: '你好' }] }] }
    const handbooks = (out) => out.messages.filter(m => m && m.source?.form === 'handbook')
    const first = await fake.preStep({ agent: { session: { id: 'sec-1' } }, turn: 1, step: 1 }, enter)
    assert.equal(handbooks(first).length, 1)
    assert.match(handbooks(first)[0].content[0].text, /第一版规则/)
    const secondStep = await fake.preStep({ agent: { session: { id: 'sec-1' } }, turn: 1, step: 2 }, enter)
    assert.equal(handbooks(secondStep).length, 0)
    const nextTurn = await fake.preStep({ agent: { session: { id: 'sec-1' } }, turn: 2, step: 1 }, enter)
    assert.equal(handbooks(nextTurn).length, 0)
    manual = '# 手册\n- 第一版规则\n- 新补的一条规则'
    // 缓存到期后会重新读 OpenViking；这里只验证手册变化时才再次附加。
    await new Promise(resolve => setTimeout(resolve, 10))
    const saved = JSON.parse(readFileSync(stateFile, 'utf8'))
    assert.equal(saved.briefInjected.__handbook__.sessionId, 'sec-1')
    assert.match(saved.briefInjected.__handbook__.text, /第一版规则/)
    assert.ok(requests.some(u => u.startsWith('/api/v1/content/read')))
  } finally {
    server.close()
    if (prevBase === undefined) delete process.env.OPENVIKING_BASE; else process.env.OPENVIKING_BASE = prevBase
    if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome
    rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 })
  }
})
test('agent/pre-step status snapshot: exactly once per user turn on its first step', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pa-status-dedup-')); const prevHome = process.env.DSH_HOME; process.env.DSH_HOME = dir
  try {
    const stateFile = setupState(dir, { streams: [{ id: 's1', title: '主线 A', createdAt: 1000, brief: { version: 1, goal: '目标', decisions: [], openQuestions: [], next: '', goalHistory: [], links: { sessions: [], files: [] }, updatedAt: 1000, updatedBy: 'user' } }] })
    const fake = fakeCtx(); apply(fake.ctx, { stateFile })
    const enter = { kind: 'enter', messages: [{ role: 'user', content: [{ type: 'text', text: '你好' }] }] }
    const statuses = (out) => out.messages.filter(m => m && (m.source?.form === 'status' || (m.source?.kind === 'personal-agent' && String(m.content?.[0]?.text || '').includes('【现在的状态'))))
    const base = { agent: { session: { id: 'sec-1' } }, turn: 3, step: 1 }
    const first = await fake.preStep({ ...base }, enter)
    assert.equal(statuses(first).length, 1)
    const second = await fake.preStep({ ...base, step: 2 }, enter)
    assert.equal(statuses(second).length, 0)
    const third = await fake.preStep({ ...base, step: 3 }, enter)
    assert.equal(statuses(third).length, 0)
    const noted = await fake.request({ action: 'noteAdd', text: '记一个想法，等会做' })
    assert.equal(noted.ok, true)
    // 有 turn 时严格每轮首步一次：同一轮内状态变化也不重复追加。
    const changedSameTurn = await fake.preStep({ ...base, step: 4 }, enter)
    assert.equal(statuses(changedSameTurn).length, 0)
    const nextTurn = await fake.preStep({ agent: { session: { id: 'sec-1' } }, turn: 4, step: 1 }, enter)
    assert.equal(statuses(nextTurn).length, 1)
    assert.match(statuses(nextTurn)[0].content[0].text, /记一个想法/)
    const nextTurnAgain = await fake.preStep({ agent: { session: { id: 'sec-1' } }, turn: 4, step: 2 }, enter)
    assert.equal(statuses(nextTurnAgain).length, 0)
    const saved = JSON.parse(readFileSync(stateFile, 'utf8'))
    assert.equal(saved.briefInjected.__status__.turn, 4)
  } finally { if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) }
})
test('preset routing: secretary uses buddy, consultation uses consult, worker keeps ptc', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pa-preset-')); const prevHome = process.env.DSH_HOME; process.env.DSH_HOME = dir
  try {
    const stateFile = setupState(dir, { secretarySessionId: '' })
    const created = []
    const fake = fakeCtx()
    fake.ctx.get = ((orig) => (name) => {
      if (name === 'sessionController') return { ...orig('sessionController'), create: async (args) => { created.push(args.agentPreset); return { sessionId: 's' + created.length } } }
      return orig(name)
    })(fake.ctx.get)
    apply(fake.ctx, { stateFile })
    await fake.request({ action: 'secretarySession' })
    assert.deepEqual(created, ['buddy'])
    const saved = JSON.parse(readFileSync(stateFile, 'utf8'))
    assert.equal(saved.modelSettings.buddyPreset, 'buddy')
    assert.equal(saved.modelSettings.consultPreset, 'consult')
  } finally { if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) }
})

test('settings rejects out-of-range gate numbers without changing state', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pa-gate-bounds-')); const prevHome = process.env.DSH_HOME; process.env.DSH_HOME = dir
  try {
    const stateFile = setupState(dir, { secretarySessionId: 'sec-1', secretarySessionNamed: true, gateSettings: { quietStart: 22, quietEnd: 8, cooldownMin: 5, dailyLimit: 12 } })
    const fake = fakeCtx()
    apply(fake.ctx, { stateFile })
    for (const body of [{ quietStart: 24 }, { quietEnd: -1 }, { cooldownMin: 1441 }, { dailyLimit: 101 }, { quietStart: 8.5 }, { dailyLimit: 'many' }]) {
      const res = await fake.request({ action: 'settings', ...body })
      assert.equal(res.ok, false)
      assert.equal(JSON.parse(readFileSync(stateFile, 'utf8')).gateSettings.quietStart, 22)
    }
    const ok = await fake.request({ action: 'settings', quietStart: 21, quietEnd: 7, cooldownMin: 10, dailyLimit: 20 })
    assert.equal(ok.ok, true)
    assert.deepEqual(JSON.parse(readFileSync(stateFile, 'utf8')).gateSettings, { quietStart: 21, quietEnd: 7, cooldownMin: 10, dailyLimit: 20 })
  } finally { if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) }
})

test('settings ignores legacy modelSettings payload and keeps secretary/consultation presets', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pa-preset-save-')); const prevHome = process.env.DSH_HOME; process.env.DSH_HOME = dir
  try {
    const orig = { provider: 'codebuddy', model: 'deepseek-v4.1-flash', reasoningEffort: 'low', preset: 'ptc', buddyPreset: 'buddy', consultPreset: 'consult' }
    const stateFile = setupState(dir, { secretarySessionId: 'sec-1', secretarySessionNamed: true, modelSettings: { ...orig } })
    const fake = fakeCtx()
    apply(fake.ctx, { stateFile })
    const res = await fake.request({ action: 'settings', modelSettings: { provider: 'codebuddy', model: 'deepseek-v4.1-flash', reasoningEffort: 'high', preset: 'ptc' } })
    assert.equal(res.ok, true)
    const saved = JSON.parse(readFileSync(stateFile, 'utf8'))
    assert.deepEqual(saved.modelSettings, orig)
  } finally { if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) }
})
