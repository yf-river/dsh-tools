import test from 'node:test'
import assert from 'node:assert/strict'
import { createSeed, ensureState, ensureStream, ensureBrief, applyBriefPatch, acceptTask, sedimentAcceptedTask, renderProjectCatalog, briefActivityOf, parseReportLines, BRIEF_LIMITS } from '../lib/core.mjs'
import { readFileSync } from 'node:fs'

test('project brief: replacement by key/id/text, inactive removes and version grows', () => {
  const s = createSeed(); const st = ensureStream(s, '项目 A')
  applyBriefPatch(s, st, { goal: '旧目标', decisions: [{ key: 'k1', text: '用 A 方案' }], openQuestions: ['问题一？'] }, { at: 1000, updatedBy: 'secretary' })
  assert.equal(st.brief.version, 1)
  applyBriefPatch(s, st, { decisions: [{ key: 'k1', text: '改用 B 方案' }], next: '验证 B' }, { at: 2000, updatedBy: 'secretary' })
  assert.equal(st.brief.version, 2)
  assert.deepEqual(st.brief.decisions.map(x => x.text), ['改用 B 方案'])
  assert.deepEqual(Object.keys(st.brief).sort(), ['decisions', 'links', 'updatedAt', 'updatedBy', 'version'])
  applyBriefPatch(s, st, { decisions: [{ key: 'k1', active: false }] }, { at: 3000 })
  assert.equal(st.brief.decisions.length, 0)
  assert.equal(renderProjectCatalog(s, 3000 + 1000).includes('项目 A'), true)
  assert.equal(renderProjectCatalog(s, 3000 + 10 * 24 * 3600 * 1000).includes('项目 A'), false)
})

test('project brief: budget limits reject oversize with split/compact hint and auto-compact de-dups', () => {
  const s = createSeed(); const st = ensureStream(s, '项目大')
  const many = Array.from({ length: BRIEF_LIMITS.decisions + 1 }, (_, i) => ({ key: 'd' + i, text: '决定 ' + i }))
  assert.throws(() => applyBriefPatch(s, st, { decisions: many }), /整理压缩|拆分/)
  // 超出硬上限时自动整理：去重 + 保留最近，不无限增长
  const dup = Array.from({ length: BRIEF_LIMITS.decisions + 5 }, () => ({ text: '同一结论' }))
  applyBriefPatch(s, st, { decisions: dup }, { autoCompact: true })
  assert.ok(st.brief.decisions.length <= BRIEF_LIMITS.decisions)
  assert.ok(st.brief.decisions.every(x => x.text === '同一结论'))
  assert.equal(st.brief.decisions.length, 1)
})

test('project activity: active with doing task, dormant long idle, wakes when new task attaches', () => {
  const s = createSeed(); const st = ensureStream(s, '活跃度'); st.brief.updatedAt = 1000; st.updatedAt = 1000
  assert.equal(briefActivityOf(s, st, 1000 + 10 * 24 * 3600 * 1000).status, 'dormant')
  s.tasks.push({ id: 't1', title: '新任务', owner: 'ai', state: 'doing', streamId: st.id, createdAt: 1000 + 20 * 24 * 3600 * 1000 })
  assert.equal(briefActivityOf(s, st, 1000 + 20 * 24 * 3600 * 1000).status, 'active')
})

test('acceptTask sediments conclusion, files and links into project brief and is idempotent', () => {
  const s = createSeed(); const st = ensureStream(s, '沉淀项目')
  s.tasks.push({ id: 't1', title: '实现 A', owner: 'ai', state: 'doing', flag: 'done', flagText: '待验收', streamId: st.id, sessionId: 'sess-1', report: '结论：A 已落地。\n新决定：无\n新问题：无\n改动文件：/a/b.js；/c/d.js', events: [] })
  const t = s.tasks[0]; acceptTask(s, t, { by: 'secretary' })
  const b = st.brief
  assert.ok(b.decisions.some(x => x.key === 'accept:t1' && x.text === 'A 已落地。' && x.source === '任务验收:t1'))
  assert.ok(b.links.files.includes('/a/b.js') && b.links.files.includes('/c/d.js'))
  assert.ok(b.links.sessions.includes('sess-1'))
  assert.ok(b.links.tasks.some(x => x.id === 't1' && x.accepted))
  assert.deepEqual(Object.keys(b).sort(), ['decisions', 'links', 'updatedAt', 'updatedBy', 'version'])
  const v = b.version; acceptTask(s, t, { by: 'secretary' })
  assert.equal(b.version, v)
  assert.equal(b.decisions.filter(x => x.key === 'accept:t1').length, 1)
})

test('worker new questions stay in the report parse result, not in the brief', () => {
  const s = createSeed(); const st = ensureStream(s, '问题项目')
  const parsed = parseReportLines('结论：完成。\n新决定：用 X；用 Y\n新问题：Q1；Q2\n改动文件：/x.js')
  assert.deepEqual(parsed.newQuestions, ['Q1', 'Q2'])
  assert.deepEqual(Object.keys(st.brief).sort(), ['decisions', 'links', 'updatedAt', 'updatedBy', 'version'])
  assert.equal(st.brief.version, 0)
  assert.ok(s)
})

test('routes: taskSetStream moves task and acceptTask sediments into project brief; chatSend delivers plain message to secretary session', async () => {
  const { apply } = await import('../index.js')
  const { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const dir = mkdtempSync(join(tmpdir(), 'pa-project-route-')); const prev = process.env.DSH_HOME; process.env.DSH_HOME = dir
  try {
    mkdirSync(join(dir, 'personal-agent'), { recursive: true })
    const stateFile = join(dir, 'personal-agent', 'state.json')
    writeFileSync(stateFile, JSON.stringify({ version: 2, secretarySessionId: 'sec-1', secretarySessionNamed: true, streams: [{ id: 's1', title: '项目甲', brief: { version: 2, decisions: [{ key: 'k1', text: '已定：用方案 A', active: true, id: 'k1' }], links: { sessions: [], files: [], tasks: [] }, updatedAt: 1, updatedBy: 'user' } }], tasks: [{ id: 't1', title: '做功能', owner: 'ai', state: 'doing', flag: 'done', flagText: '待验收', detail: 'x', createdAt: 1, report: '结论：功能已落地。\n新决定：无\n新问题：无\n改动文件：/a/b.js' }], decisions: [], approvals: [], gate: [], chat: [], handled: [], learningLog: [], suggestions: [], consultations: [], reviewRejections: [], notes: [], qa: { reports: [], signals: [] } }))
    let handler = null; let sentPrompt = null
    const ctx = { logger: () => ({ info() {}, warn() {}, error() {} }), get(name) { if (name === 'webServer') return { register(route) { handler = route.handler; return () => {} } }; if (name === 'sessionController') return { create: async () => ({ sessionId: 'sec-1' }), rename: async () => {}, prompt: async (req) => { sentPrompt = req; return { accepted: true } } }; if (name === 'llm') return { chat: async () => ({ text: '好的' }) }; return undefined }, on() {}, inject(deps, cb) { if (Array.isArray(deps)) { if (deps.includes('webServer')) cb({ webServer: ctx.get('webServer'), effect: ctx.effect }); return } cb(ctx) }, effect(fn) { return fn() } }
    apply(ctx, { stateFile, workspace: '/data/ida/ai/secretary-workspace' })
    const req = (body) => new Promise((resolve) => { const res = { writeHead() {}, end(payload) { resolve(JSON.parse(String(payload))) } }; const r = { method: 'POST', url: '/plugin/dsh-personal-agent', headers: {}, on(event, cb) { if (event === 'data') cb(Buffer.from(JSON.stringify(body))); if (event === 'end') cb() } }; handler(r, res, { principal: { kind: 'owner' } }) })
    const set = await req({ action: 'taskSetStream', id: 't1', streamId: 's1', by: 'user' })
    assert.equal(set.ok, true)
    const accepted = await req({ action: 'acceptTask', id: 't1' })
    assert.equal(accepted.ok, true)
    const saved = JSON.parse(readFileSync(stateFile, 'utf8'))
    const b = saved.streams[0].brief
    assert.ok(b.version > 2)
    assert.ok(b.decisions.some(x => x.key === 'accept:t1' && x.text === '功能已落地。' && x.source === '任务验收:t1'))
    assert.ok((b.links.files || []).includes('/a/b.js'))
    assert.deepEqual(Object.keys(b).sort(), ['decisions', 'links', 'updatedAt', 'updatedBy', 'version'])
    assert.ok(saved.tasks[0].acceptedAt)
    assert.equal(saved.tasks[0].streamId, 's1')
    const chat = await req({ action: 'chatSend', message: '帮我看一下这个项目的进展', projectId: 's1' })
    assert.equal(chat.ok, true)
    assert.equal(chat.sessionId, 'sec-1')
    assert.equal(sentPrompt.sessionId, 'sec-1')
    assert.equal(sentPrompt.content[0].text, '帮我看一下这个项目的进展')
  } finally { if (prev === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prev; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) }
})


test('native chatSend stays as the only message delivery entry; project prefix branch is gone', () => {
  const clientSrc = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  const serverSrc = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  assert.doesNotMatch(clientSrc, /对这个项目说话|对项目说话 →|dspa-rail-pcard-talk/)
  assert.doesNotMatch(clientSrc, /chatSend', \{ message: text\.trim\(\), projectId/)
  assert.doesNotMatch(clientSrc, /act\('chatSend', \{ message: text\.trim\(\), projectId/)
  assert.doesNotMatch(serverSrc, /【对项目「|const talkProject|chatSend\(body\.message, body\.projectId\)/)
  assert.match(serverSrc, /async function chatSend\(message\)/)
  assert.match(serverSrc, /case 'chatSend':/)
  assert.match(clientSrc, /改任务归属项目/)
})

test('parseReportLines: requirement checks and out-of-scope actions are parsed separately from the fixed four lines', () => {
  const report = [
    '结论：按钮精简完成。',
    '新决定：无',
    '新问题：全量单测偶发超时（不阻塞本次目标）',
    '改动文件：client.js、lib/core.mjs',
    '原要求核对：',
    '- 去掉按钮 → 已完成（client.js、test/x.test.mjs）',
    '- 旧组件同步 → 待验证（test/x.test.mjs 未跑）',
    '范围外动作：无',
  ].join('\n')
  const parsed = parseReportLines(report)
  assert.equal(parsed.conclusion, '按钮精简完成。')
  assert.deepEqual(parsed.newQuestions, ['全量单测偶发超时（不阻塞本次目标）'])
  assert.equal(parsed.files, 'client.js、lib/core.mjs')
  assert.equal(parsed.requirementChecks.length, 2)
  assert.match(parsed.requirementChecks[0], /已完成（client\.js、test\/x\.test\.mjs）/)
  assert.match(parsed.requirementChecks[1], /待验证/)
  assert.equal(parsed.outOfScopeActions, '')
  const withActions = parseReportLines('结论：完成。\n新问题：抖动；无\n改动文件：a.js\n原要求核对：\n1. A → 已完成（a.js）\n范围外动作：只记不改')
  assert.deepEqual(withActions.newQuestions, ['抖动'])
  assert.deepEqual(withActions.requirementChecks, ['A → 已完成（a.js）'])
  assert.equal(withActions.outOfScopeActions, '只记不改')
})

test('review/acceptance notices show requirement checks and out-of-scope actions separately', async () => {
  const { buildReviewNotice, buildAcceptanceNotice } = await import('../lib/core.mjs')
  const s = createSeed(); const st = ensureStream(s, '项目')
  const t = { id: 't9', title: '精简按钮', owner: 'ai', state: 'doing', flag: 'done', streamId: st.id, detail: '去掉先放着', report: '结论：完成。\n新决定：无\n新问题：全量单测偶发抖动，不影响目标测试\n改动文件：client.js\n原要求核对：\n- 去掉先放着 → 已完成（client.js、test/x.test.mjs）\n- 旧组件同步 → 未做（未确认挂载，未修改）\n范围外动作：无', events: [] }
  s.tasks.push(t)
  const rn = buildReviewNotice(s, t).text
  assert.match(rn, /原要求核对（Worker 自报/)
  assert.match(rn, /去掉先放着 → 已完成/)
  assert.doesNotMatch(rn, /本次要求内改动|顺手发现并修的问题/)
  const an = buildAcceptanceNotice(s, [t]).text
  assert.match(an, /原要求核对（Worker 自报/)
  const old = buildReviewNotice(s, { ...t, id: 't10', report: '结论：完成。\n新决定：无\n新问题：无\n改动文件：client.js' }).text
  assert.match(old, /没有逐条列出/)
})