import test from 'node:test'
import assert from 'node:assert/strict'
import { createSeed, ensureStream, applyBriefPatch, acceptTask, acceptTaskGroup, sedimentAcceptedTask, parseChangedFiles, briefChars, keepReportTail, BRIEF_LIMITS } from '../lib/core.mjs'

function freshTask(id, extra = {}) {
  return { id, title: '任务 ' + id, owner: 'ai', state: 'doing', flag: 'done', flagText: '待验收', detail: 'x', createdAt: 1, events: [], ...extra }
}

test('markdown-link changed files no longer break briefing and are stored normalized', () => {
  const s = createSeed(); const st = ensureStream(s, 'CWE')
  const report = '结论：秘书模型设置已去掉，验证通过。\n新决定：无\n新问题：无\n改动文件：[index.js](/data/ida/dsh-plugin/dsh-tools/plugins/dsh-personal-agent/index.js)、[core.mjs](/data/ida/dsh-plugin/dsh-tools/plugins/dsh-personal-agent/lib/core.mjs)'
  s.tasks.push(freshTask('t1', { streamId: st.id, report, acceptedAt: 100 }))
  const r = sedimentAcceptedTask(s, s.tasks[0], { at: 100, by: 'secretary' })
  assert.equal(r.changed, true)
  const item = st.brief.decisions.find(d => d.key === 'accept:t1')
  assert.ok(item)
  assert.equal(item.text, '秘书模型设置已去掉，验证通过。')
  assert.ok(item.text.length <= BRIEF_LIMITS.item)
  assert.ok(st.brief.links.files.includes('/data/ida/dsh-plugin/dsh-tools/plugins/dsh-personal-agent/index.js'))
  assert.equal(s.tasks[0].briefSedimentError, undefined)
})

test('title with markdown/backticks and markdown files lands in brief; long reports keep the four-line tail', () => {
  const s = createSeed(); const st = ensureStream(s, 'p')
  const long = '前言'.repeat(900) + '\n结论：完成。\n新决定：无\n新问题：无\n改动文件：`/data/ida/dsh-plugin/dsh-tools/plugins/dsh-personal-agent/client.js`'
  const kept = keepReportTail(long, 12000)
  assert.ok(kept.endsWith('改动文件：`/data/ida/dsh-plugin/dsh-tools/plugins/dsh-personal-agent/client.js`'))
  s.tasks.push(freshTask('t2', { streamId: st.id, title: '修复前后端设置标题', report: kept, acceptedAt: 10 }))
  acceptTask(s, s.tasks[0], { by: 'secretary' })
  const item = st.brief.decisions.find(d => d.key === 'accept:t2')
  assert.ok(item)
  assert.equal(item.text, '完成。')
})

test('changed file parsing handles mixed separators, backticks, explicit base dir and ignores prose', () => {
  const raw = '`lib/adapters.mjs`、`index.js`、`test/tasks.test.mjs`（均位于 /data/ida/dsh-plugin/dsh-tools/plugins/dsh-personal-agent）'
  assert.deepEqual(parseChangedFiles(raw), ['/data/ida/dsh-plugin/dsh-tools/plugins/dsh-personal-agent/lib/adapters.mjs', '/data/ida/dsh-plugin/dsh-tools/plugins/dsh-personal-agent/index.js', '/data/ida/dsh-plugin/dsh-tools/plugins/dsh-personal-agent/test/tasks.test.mjs'])
  assert.deepEqual(parseChangedFiles('未修改生产代码'), [])
  const many = Array.from({ length: 18 }, (_, i) => 'lib/very-long-module-' + i + '.mjs')
  assert.equal(parseChangedFiles(many.join('、')).length, 18)
})

test('acceptTaskGroup merges same-delivery conclusions and files into one entry and repeats are idempotent', () => {
  const s = createSeed(); const st = ensureStream(s, '项目')
  s.tasks.push(freshTask('a', { streamId: st.id, deliveryId: 'd1', title: '甲', report: '结论：甲结论。\n改动文件：/a/x.js', acceptedAt: 20 }))
  s.tasks.push(freshTask('b', { streamId: st.id, deliveryId: 'd1', title: '乙结论', report: '结论：乙结论。\n改动文件：/a/y.js', acceptedAt: 21 }))
  s.tasks.push(freshTask('c', { streamId: st.id, title: '丙', report: '结论：丙结论。\n改动文件：/a/z.js', acceptedAt: 22 }))
  acceptTaskGroup(s, s.tasks[0])
  acceptTask(s, s.tasks[2], { by: 'secretary' })
  const items = st.brief.decisions.filter(d => /^accept/.test(d.key))
  assert.equal(items.length, 2)
  const g = items.find(d => d.key === 'accept-group:d1')
  assert.ok(g)
  assert.equal(g.text, '甲结论。；乙结论。')
  assert.deepEqual(g.taskIds, ['a', 'b'])
  assert.ok(items.some(d => d.key === 'accept:c' && d.text === '丙结论。'))
  const v = st.brief.version
  acceptTaskGroup(s, s.tasks[0]); acceptTask(s, s.tasks[1]); acceptTask(s, s.tasks[2])
  assert.equal(st.brief.version, v)
  assert.equal(st.brief.decisions.filter(d => /^accept/.test(d.key)).length, 2)
  assert.equal(st.brief.links.tasks.length, 3)
})

test('restored older state / brief re-sediments missing history and does not duplicate existing', () => {
  const s = createSeed(); const st = ensureStream(s, '项目')
  s.tasks.push(freshTask('t1', { streamId: st.id, report: '结论：已完成。\n改动文件：/a/b.js', acceptedAt: 50 }))
  acceptTask(s, s.tasks[0]); acceptTask(s, s.tasks[0])
  const b = st.brief
  assert.equal(b.decisions.filter(d => d.key === 'accept:t1').length, 1)
  // 底稿被恢复成更早备份：新版本号重新开始，旧沉淀不见了 → 再验收/迁移要能补回
  const snapshot = { decisions: [], links: { sessions: [], files: [], tasks: [] } }
  st.brief = { ...st.brief, ...snapshot, version: 1 }
  delete s.tasks[0].briefSedimentedAt
  acceptTask(s, s.tasks[0])
  assert.ok(st.brief.decisions.some(d => d.key === 'accept:t1' && /已完成。/.test(d.text)))
  assert.ok(st.brief.decisions.some(d => /已完成。/.test(d.text)) && st.brief.links.files.includes('/a/b.js'))
})

test('compaction evicts old auto sediment before manual decisions and rejects oversize safely', () => {
  const s = createSeed(); const st = ensureStream(s, '项目')
  const manual = [{ key: 'm1', text: '手工决定一' }, { key: 'm2', text: '手工决定二' }]
  applyBriefPatch(s, st, { decisions: manual }, { at: 1 })
  for (let i = 0; i < 50; i++) {
    s.tasks.push(freshTask('t' + i, { streamId: st.id, report: '结论：第 ' + i + ' 条验收。\n改动文件：/a/' + i + '.js', acceptedAt: 10 + i }))
    acceptTask(s, s.tasks.at(-1), { by: 'secretary' })
  }
  assert.ok(st.brief.decisions.length <= BRIEF_LIMITS.decisions)
  assert.ok(st.brief.decisions.some(d => d.key === 'm1') && st.brief.decisions.some(d => d.key === 'm2'))
  assert.ok(st.brief.decisions.some(d => d.key === 'accept:t49'))
  assert.ok(briefChars(st.brief) <= BRIEF_LIMITS.totalChars)
})

test('integration: task_accept tool (secretary path) sediments real report and keeps working on repeat', async () => {
  const { apply } = await import('../index.js')
  const { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const dir = mkdtempSync(join(tmpdir(), 'pa-sediment-tool-'))
  mkdirSync(join(dir, 'personal-agent'), { recursive: true })
  const stateFile = join(dir, 'personal-agent', 'state.json')
  const seed = {
    version: 2, secretarySessionId: 'sec-1', secretarySessionNamed: true, approvals: [], gate: [], chat: [], handled: [], learningLog: [], suggestions: [], consultations: [], reviewRejections: [], notes: [], qa: { reports: [], signals: [] },
    streams: [{ id: 's1', title: 'life-partner', brief: { version: 1, decisions: [{ id: 'd1', key: 'no-popup', text: '不主动弹窗', active: true }], links: { sessions: [], files: [], tasks: [] }, updatedAt: 1, updatedBy: 'user' } }],
    tasks: [
      { id: 't1', title: '去掉设置里的「秘书模型」设置', deliveryId: 'dl-e2e', owner: 'ai', state: 'doing', flag: 'done', flagText: '待验收', streamId: 's1', sessionId: 'sess-1', createdAt: 1, events: [], report: '前面很长的汇报正文……\n结论：秘书模型设置已去掉，验证通过。\n新决定：无\n新问题：无\n改动文件：[index.js](/data/ida/dsh-plugin/dsh-tools/plugins/dsh-personal-agent/index.js)、[client.js](/data/ida/dsh-plugin/dsh-tools/plugins/dsh-personal-agent/client.js)' },
      { id: 't2', title: '同交付追加：docs 同步', deliveryId: 'dl-e2e', owner: 'ai', state: 'doing', flag: 'done', flagText: '待验收', streamId: 's1', sessionId: 'sess-2', createdAt: 2, events: [], report: '结论：文档同步完成。\n新决定：无\n新问题：无\n改动文件：README.md' },
    ],
  }
  writeFileSync(stateFile, JSON.stringify(seed))
  let handler = null; const tools = new Map(); const followups = []; const events = {}
  const ctx = {
    logger: () => ({ info() {}, warn() {}, error() {} }),
    get(name) {
      if (name === 'webServer') return { register(route) { handler = route.handler; return () => {} } }
      if (name === 'tools') return { register(def) { tools.set(def.name, def) } }
      if (name === 'agents') return { get: () => undefined, list: () => [] }
      if (name === 'sessionController') return { create: async () => ({ sessionId: 'sec-1' }), rename: async () => {}, selectModel: async () => {}, prompt: async () => ({ accepted: true }), resolveAgent: async () => ({ agent: { followup: (m) => followups.push(m) } }) }
      if (name === 'workspaceRegistry') return { create: async () => ({ id: 'ws-1' }) }
      return undefined
    },
    on(name, cb) { if (name === 'agent/created') events['agent/created'] = cb; return () => {} },
    inject(deps, cb) { if (Array.isArray(deps)) { if (deps.includes('webServer')) { cb({ webServer: ctx.get('webServer'), effect: ctx.effect }); return } if (deps.includes('tools')) { cb({ tools: ctx.get('tools') }); return } return } cb(ctx) },
    effect(fn) { return fn() },
  }
  try {
    apply(ctx, { stateFile })
    await events['agent/created']({ agent: { session: { id: 'sec-1' }, ctx: { tools: ctx.get('tools') } } })
    const tool = (name, args, exec = {}) => tools.get(name).execute(args, exec || {})
    const res = await tool('task_accept', { id: 't1' }, { agent: { session: { id: 'sec-1' } } })
    assert.match(res.text, /已验收/)
    const saved = JSON.parse(readFileSync(stateFile, 'utf8'))
    const b = saved.streams[0].brief
    assert.ok(b.decisions.some(d => d.key === 'no-popup'))
    const g = b.decisions.find(d => d.key === 'accept-group:dl-e2e')
    assert.ok(g, 'group sediment entry should exist after task_accept tool')
    assert.equal(g.text, '秘书模型设置已去掉，验证通过。；文档同步完成。')
    assert.deepEqual(g.taskIds.sort(), ['t1', 't2'])
    assert.ok(b.links.files.includes('/data/ida/dsh-plugin/dsh-tools/plugins/dsh-personal-agent/index.js'))
    assert.ok(b.links.tasks.some(x => x.id === 't1' && x.accepted))
    const v = b.version
    const again = await tool('task_accept', { id: 't1' }, { agent: { session: { id: 'sec-1' } } })
    const saved2 = JSON.parse(readFileSync(stateFile, 'utf8'))
    assert.equal(saved2.streams[0].brief.version, v)
    assert.equal(saved2.streams[0].brief.decisions.filter(d => d.key === 'accept-group:dl-e2e').length, 1)
  } finally { rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) }
})