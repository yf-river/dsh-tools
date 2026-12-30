import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
process.env.OPENVIKING_BASE = 'http://127.0.0.1:9'
import { apply, isReviewClosed, stateDigest } from '../index.js'
import { ensureBrief, applyBriefPatch, renderBrief, renderBriefDiff, compactBrief, factDecisions, isPlaceholderBriefText, appendOpenQuestions, parseReportLines, buildReviewNotice, createSeed } from '../lib/core.mjs'
import { REVIEW_JUDGE_SYSTEM } from '../lib/review-judge.mjs'

const wait = (ms = 60) => new Promise(r => setTimeout(r, ms))
const REPORT = [
  '结论：底稿已改成纯事实快照，单测与 8081 验证通过。',
  '新决定：无',
  '新问题：单测抖动一次；CSS 里有无用样式',
  '改动文件：index.js、lib/core.mjs、client.js',
  '生效方式：需要启用插件或重启生产，交回秘书统一安排。',
  '原要求核对（强制）：',
  '- 停掉自动灌水 → 已完成（index.js）',
  '- 停用两栏 → 已完成（lib/core.mjs、client.js）',
  '本次要求内改动：index.js、lib/core.mjs、client.js',
  '顺手发现并修的问题：无',
].join(String.fromCharCode(10))
const MERGE_OK = { ok: true, stage: 'done', syntax: { changed: [] }, tests: { total: 291, pass: 291, fail: 0, files: 15, ok: true }, durationMs: 5, note: '合并检查通过（291 项全过）', output: '' }
const evidenceOf = () => ['改动文件：index.js、lib/core.mjs、client.js', '合并检查：合并检查通过（291 项全过）', '原要求核对（强制）']
const verdictOf = (decision, extra = {}) => JSON.stringify({ decision, summary: '证据齐全，判定：' + decision, why: '改动文件：index.js、lib/core.mjs、client.js；合并检查：合并检查通过（291 项全过）', evidence: evidenceOf(), confidence: 'high', risk: 'low', effectiveMethod: 'restart', reworkItems: [], question: '要不要安排 8080 重载', recommend: '交回秘书统一安排', options: [], newProblems: [], ...extra })

function fakeCtx(options = {}) {
  let handler = null
  const tools = new Map(); const prompts = []; const followups = []; const events = {}; const agents = new Map(); const calls = []
  if (options.workerAgent) agents.set('worker-1', options.workerAgent)
  const llm = { listProviders: () => [], listModels: async () => [], resolveModelInfo: async () => null,
    stream: async function* (request) {
      if (String(request.system || '').includes('后台复核判官')) calls.push(request)
      const out = typeof options.judgeText === 'function' ? options.judgeText(request, calls.length) : options.judgeText
      if (!out) throw new Error('judge unavailable')
      yield { type: 'text-delta', text: String(out) }
    } }
  const ctx = {
    logger: () => ({ info() {}, warn() {}, error() {} }),
    get(name) {
      if (name === 'llm') return llm
      if (name === 'webServer') return { register(route) { handler = route.handler; return () => {} } }
      if (name === 'tools') return { register(def) { tools.set(def.name, def) } }
      if (name === 'agents') return { get: (id) => agents.get(id), list: () => [] }
      if (name === 'sessionController') return { create: async () => ({ sessionId: 'sec-1' }), rename: async () => {}, selectModel: async () => {}, prompt: async (req) => { prompts.push(req); return { accepted: true } }, resolveAgent: async () => ({ agent: { followup: (msg) => followups.push(msg) } }) }
      if (name === 'workspaceRegistry') return { create: async () => ({ id: 'ws-1' }) }
      return undefined
    },
    on(name, cb) { (events[name] = events[name] || []).push(cb); return () => {} },
    inject(deps, cb) { if (Array.isArray(deps)) { if (deps.includes('webServer')) cb({ webServer: ctx.get('webServer'), effect: ctx.effect }); else if (deps.includes('tools')) cb({ tools: ctx.get('tools') }); return } cb(ctx) },
    effect(fn) { return fn() },
  }
  return { ctx, tools, prompts, followups, events, calls,
    emitSession: async (session, event) => { for (const cb of events['session/event'] || []) await cb(session, event) },
    attach: async (id) => { for (const cb of events['agent/created'] || []) await cb({ agent: { session: { id }, ctx: { tools: ctx.get('tools') } } }) },
    preStep: async (payload, decision) => { let out = decision; for (const cb of events['agent/pre-step'] || []) out = await cb(payload, async () => out); return out },
    tool: (name, args) => tools.get(name).execute(args, {}),
    request: (body) => new Promise((resolve) => { const res = { writeHead() {}, end(payload) { resolve(JSON.parse(String(payload))) } }; const req = { method: 'POST', url: '/plugin/dsh-personal-agent', headers: {}, on(event, cb) { if (event === 'data') cb(Buffer.from(JSON.stringify(body))); if (event === 'end') cb() } }; handler(req, res, { principal: { kind: 'owner' } }) }),
  }
}

function setupState(dir, state = {}) {
  mkdirSync(join(dir, 'personal-agent'), { recursive: true })
  const stateFile = join(dir, 'personal-agent', 'state.json')
  writeFileSync(stateFile, JSON.stringify({ version: 2, secretarySessionId: 'sec-1', secretarySessionNamed: true, streams: [], tasks: [], decisions: [], approvals: [], gate: [], chat: [], handled: [], learningLog: [], suggestions: [], consultations: [], ...state }))
  return stateFile
}

const workerAgentWith = (report) => ({ session: { snapshotEvents: () => [{ type: 'assistant/message', data: { message: { content: [{ type: 'text', text: report }] } } }] } })
const briefOf = (overrides = {}) => ({ version: 7, goal: '安静推进', decisions: [{ id: 'd1', text: '复核优先、记事第二', active: true, at: 1, source: '用户确认' }], openQuestions: Array.from({ length: 20 }, (_, i) => ({ id: 'q' + i, text: '存量待定 ' + i, active: true })), next: '旧下一步流水', goalHistory: [], links: { sessions: [], files: ['index.js'], tasks: [] }, updatedAt: 1, updatedBy: 'user', ...overrides })
const streamOf = (overrides = {}) => ({ id: 's1', title: '人生搭子', createdAt: 1, brief: briefOf(overrides) })
const taskOf = (extra = {}) => ({ id: 't1', title: '底稿重构为纯事实快照', owner: 'ai', state: 'doing', flag: 'run', flagText: '运行中', sessionId: 'worker-1', streamId: 's1', goal: '纯事实快照', detail: '怎么算做完：新问题不进底稿；边界：不改判官三选一', plan: '停用两栏并逐级上报', steps: ['核对现状', '修改实现', '验证结果', '汇报产出'], briefSlice: '项目：人生搭子', events: [], createdAt: 1, conversationDecisions: [{ at: 1, source: '用户明确口径', text: '最终有效口径：底稿只放事实', quote: '可以', key: 'cd:1' }], ...extra })

async function flow(options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'pa-brief-facts-'))
  const prevHome = process.env.DSH_HOME; process.env.DSH_HOME = dir
  try {
    const stateFile = setupState(dir, { streams: [streamOf(options.brief)], tasks: [taskOf(options.task)] })
    const fake = fakeCtx({ workerAgent: workerAgentWith(options.report || REPORT), judgeText: options.judgeText || verdictOf(options.decision || 'accept'), ...options })
    apply(fake.ctx, { stateFile, mergeCheckRunner: async () => MERGE_OK })
    await wait(20)
    await fake.attach('sec-1')
    await fake.emitSession({ id: 'worker-1' }, { type: 'turn/end', seq: 9, data: { turn: 1, reason: { kind: 'completed' } } })
    await wait(options.wait || 170)
    const saved = JSON.parse(readFileSync(stateFile, 'utf8'))
    return { fake, saved, t: saved.tasks.find(x => x.id === 't1'), st: saved.streams[0], stateFile }
  } finally { if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) }
}

test('两栏停用：patch.next / patch.openQuestions 不再写入，旧数据兼容读取', () => {
  const s = createSeed(); const st = streamOf(); s.streams.push(st)
  const b = ensureBrief(st)
  assert.equal(b.openQuestions.length, 20); assert.equal(b.next, '旧下一步流水')
  const version = b.version
  applyBriefPatch(s, st, { goal: '新目标', next: '新下一步', openQuestions: ['新待定'], decisions: [{ key: 'k1', text: '新结论' }] }, { at: 1000 })
  assert.equal(b.version, version + 1)
  assert.equal(b.goal, '新目标')
  assert.equal(b.next, '旧下一步流水', '旧 next 字段保留兼容，不被改写')
  assert.equal(b.openQuestions.length, 0, '存量待定清空，不追加新问题')
  assert.deepEqual(b.decisions.map(x => x.text), ['复核优先、记事第二', '新结论'])
  assert.equal(appendOpenQuestions(s, st, ['另一个新问题']), null)
  assert.equal(b.version, version + 1, 'appendOpenQuestions 恒不产生版本变化')
})

test('已定结论仍按写新替换旧沉淀并过滤占位文本', () => {
  const s = createSeed(); const st = streamOf(); s.streams.push(st)
  const b = ensureBrief(st)
  applyBriefPatch(s, st, { decisions: [{ key: 'k1', text: '旧结论' }], openQuestions: ['无'] }, { at: 2 })
  applyBriefPatch(s, st, { decisions: [{ key: 'k1', text: '新结论' }, '无', '暂无。', '（无）'], openQuestions: ['占位问题'] }, { at: 3 })
  assert.deepEqual(b.decisions.map(x => x.text), ['复核优先、记事第二', '新结论'])
  assert.equal(b.decisions.filter(x => x.key === 'k1').length, 1)
  assert.equal(isPlaceholderBriefText('无'), true); assert.equal(isPlaceholderBriefText('真实结论'), false)
  assert.equal(factDecisions(b).length, 2)
  assert.equal(b.openQuestions.length, 0)
  const withPlaceholder = { ...b, decisions: [...b.decisions, { text: '暂无', active: true }] }
  compactBrief(withPlaceholder)
  assert.equal(withPlaceholder.decisions.some(x => x.text === '暂无'), false)
  assert.equal(withPlaceholder.openQuestions.length, 0)
})

test('对话注入只剩目标 + 最近已定结论；底稿文本 / diff / 状态摘要不带过程碎片', () => {
  const s = createSeed(); const st = streamOf({ decisions: [{ id: 'd1', text: '复核优先', active: true, at: 1 }, { id: 'd2', text: '记事第二', active: true, at: 2 }, { id: 'd3', text: '不弹窗', active: true, at: 3 }, { id: 'd4', text: '无', active: true, at: 4 }] }); s.streams.push(st)
  const text = renderBrief(st)
  assert.match(text, /当前目标：安静推进/)
  assert.match(text, /最近已定结论：复核优先；记事第二；不弹窗/)
  assert.ok(!/待定问题|下一步|存量待定|旧下一步流水/.test(text))
  const diff = renderBriefDiff(st, { goal: '旧目标', next: '旧下一步', decisions: [], openQuestions: [] })
  assert.match(diff, /目标改为/)
  assert.ok(!/待定问题|下一步/.test(diff))
  const digest = stateDigest(s)
  assert.ok(!/项目下一步|待定问题/.test(digest))
  assert.match(digest, /最近已定结论/)
})

test('Worker 新问题不进底稿，只进任务记录、回收段材料与应用内通知记录', async () => {
  const { fake, saved, t, st } = await flow({ decision: 'accept' })
  const b = st.brief
  assert.equal(b.openQuestions.length, 0, '20 条存量清空且新问题不灌入')
  assert.equal(b.next, '旧下一步流水', '下一步列停用，不写入也不清空旧字段')
  assert.ok(!/单测抖动一次|CSS 里有无用样式/.test(JSON.stringify(b)))
  assert.deepEqual(t.review.suggestedQuestions, ['单测抖动一次', 'CSS 里有无用样式'])
  const ev = (t.events || []).find(x => x.type === 'worker-new-problems')
  assert.deepEqual(ev.texts, ['单测抖动一次', 'CSS 里有无用样式'])
  const notice = (saved.gate || []).find(x => String(x.key || '').startsWith('brief-questions:'))
  assert.ok(notice, '应用内通知记录保留')
  assert.match(String(notice.reason || ''), /不写进项目底稿待定/)
  const input = fake.calls[0].messages.at(-1).content[0].text
  assert.match(input, /Worker 逐级上报的新问题/)
  assert.match(input, /单测抖动一次/)
  assert.match(input, /历次退回理由与次数/)
  assert.match(input, /会话决定时间线/)
  assert.match(input, /最终有效口径与会话决定/)
  assert.match(input, /秘书决策口径/)
  assert.equal(fake.calls[0].reasoningEffort, 'off'); assert.equal(fake.calls[0].maxTokens, 8000)
  assert.ok(!fake.prompts.some(p => p.sessionId === 'sec-1'), '不唤醒前台聊天')
})

test('秘书可决策：能定的直接处理，不产生决策卡', async () => {
  const { fake, saved, t } = await flow({ decision: 'accept' })
  assert.equal(t.review.verdict.decision, 'accept')
  assert.equal(t.review.state, 'accepted')
  assert.equal(saved.tasks.filter(x => x.owner === 'human' && x.status === 'open').length, 0)
  assert.equal(fake.followups.length, 0)
  assert.equal(fake.calls.length, 1)
  assert.match(REVIEW_JUDGE_SYSTEM, /accept（自动验收）/); assert.match(REVIEW_JUDGE_SYSTEM, /reject（退回原 Worker）/); assert.match(REVIEW_JUDGE_SYSTEM, /decision（出「等你处理」决策卡）/)
  assert.equal(isReviewClosed(t), true)
})

test('需你拍板：只产生一张决策卡，不唤醒前台，底稿待定仍为空', async () => {
  const { fake, saved, t, st } = await flow({ decision: 'decision' })
  const cards = saved.tasks.filter(x => x.owner === 'human' && x.status === 'open' && x.parentTaskId === 't1')
  assert.equal(cards.length, 1, '只出一张卡')
  assert.equal(cards[0].source?.adapter, 'review-judge')
  assert.equal(t.review.state, 'advise'); assert.equal(t.flagText, '等你处理')
  assert.equal(st.brief.openQuestions.length, 0)
  assert.ok(!fake.prompts.some(p => p.sessionId === 'sec-1'), '不唤醒前台聊天')
  assert.equal(fake.followups.length, 0)
})

test('前端与工具口径：client.js / brief_save / 秘书提示词不再声明两栏', () => {
  const client = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  assert.ok(!/pb.next|pb.openQuestions|streamEdit.next|streamStartNext/.test(client))
  assert.ok(!/下一步要做什么（写进项目底稿）/.test(client))
  assert.match(client, /最近已定结论/)
  const idx = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  assert.match(idx, /SECRETARY_ESCALATION_RULES/)
  assert.match(idx, /name: "brief_save", description: "更新项目卡（纯事实快照）/)
  assert.ok(!idx.includes('appendOpenQuestions(s, st'))
  assert.ok(!/name: "brief_get", description: "[^"]*待定问题/.test(idx))
  const prompt5 = idx.split(String.fromCharCode(10)).find(l => l.includes("'5. 任务和状态用 task_list 查")) || ''
  assert.ok(prompt5.includes('已停用「待定问题 / 下一步」两栏'))
})

test('brief_save 工具与 HTTP briefSave 均不写两栏；brief_get 只输出事实', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pa-brief-facts-tool-')); const prevHome = process.env.DSH_HOME; process.env.DSH_HOME = dir
  try {
    const stateFile = setupState(dir, { streams: [streamOf()] })
    const fake = fakeCtx(); apply(fake.ctx, { stateFile })
    await wait(20); await fake.attach('sec-1')
    const out = await fake.tool('brief_save', { goal: '纯事实快照', next: '不该写入', openQuestions: ['不该写入'], decisions: ['新结论'], links: { files: ['client.js'] } })
    assert.match(out.text, /版本 8/)
    assert.ok(!/待定/.test(out.text))
    const got = await fake.tool('brief_get', { stream: 's1' })
    assert.match(got.text, /最近已定结论/)
    assert.ok(!/待定问题|下一步：/.test(got.text))
    const http = await fake.request({ action: 'briefSave', streamId: 's1', patch: { next: 'HTTP 下一步', openQuestions: ['HTTP 待定'] } })
    assert.equal(http.ok, true)
    const saved = JSON.parse(readFileSync(stateFile, 'utf8'))
    assert.equal(saved.streams[0].brief.next, '旧下一步流水')
    assert.equal(saved.streams[0].brief.openQuestions.length, 0)
    assert.equal(saved.streams[0].brief.goal, '纯事实快照')
    assert.ok(!/HTTP 待定/.test(JSON.stringify(saved.streams[0].brief)))
  } finally { if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) }
})

test('对话注入消息与 briefInjected 快照：只有目标与结论，无 next/openQuestions', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pa-brief-facts-prestep-')); const prevHome = process.env.DSH_HOME; process.env.DSH_HOME = dir
  try {
    const stateFile = setupState(dir, { streams: [streamOf()], tasks: [taskOf()] })
    const fake = fakeCtx(); apply(fake.ctx, { stateFile })
    await wait(20)
    const enter = () => ({ kind: 'enter', messages: [{ role: 'user', content: [{ type: 'text', text: '你好' }] }] })
    const out = await fake.preStep({ agent: { session: { id: 'sec-1' } }, turn: 1, step: 1 }, enter())
    const briefMsg = out.messages.find(m => m.source?.form === 'brief')
    assert.ok(briefMsg)
    assert.match(briefMsg.content[0].text, /当前目标：安静推进/)
    assert.match(briefMsg.content[0].text, /最近已定结论：复核优先、记事第二/)
    assert.ok(!/待定问题|下一步|存量待定|旧下一步流水/.test(briefMsg.content[0].text))
    const statusMsg = out.messages.find(m => m.source?.form === 'status')
    assert.ok(!/项目下一步|待定问题/.test(statusMsg?.content[0].text || ''))
    const saved = JSON.parse(readFileSync(stateFile, 'utf8'))
    assert.deepEqual(Object.keys(saved.briefInjected.s1.snapshot).sort(), ['decisions', 'goal'])
    assert.equal(saved.streams[0].brief.openQuestions.length, 0, '启动迁移清掉 20 条存量')
  } finally { if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) }
})

test('startStreamNext 停用：不再从底稿下一步建任务', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pa-brief-facts-next-')); const prevHome = process.env.DSH_HOME; process.env.DSH_HOME = dir
  try {
    const stateFile = setupState(dir, { streams: [streamOf()] })
    const fake = fakeCtx(); apply(fake.ctx, { stateFile })
    await wait(20)
    const res = await fake.request({ action: 'streamStartNext', id: 's1' })
    assert.equal(res.ok, true); assert.equal(res.taskId, '')
    const saved = JSON.parse(readFileSync(stateFile, 'utf8'))
    assert.equal(saved.tasks.length, 0)
  } finally { if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) }
})

test('buildReviewNotice 仍带会话决定与 Worker 汇报全文（第 1/2 块口径未破坏）', () => {
  const s = createSeed(); const t = taskOf({ report: REPORT, review: { suggestedQuestions: ['单测抖动一次'] } })
  s.tasks.push(t); s.streams.push(streamOf())
  const notice = buildReviewNotice(s, t)
  assert.match(notice.text, /最终有效口径与会话决定/)
  assert.match(notice.text, /Worker 汇报全文/)
  assert.match(notice.text, /原要求核对/)
  assert.deepEqual(parseReportLines(REPORT).newQuestions, ['单测抖动一次', 'CSS 里有无用样式'])
})
