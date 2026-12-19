import test from 'node:test'
import assert from 'node:assert/strict'
import { createSeed, ensureState, ensureTaskShape, addTaskEvent, createHumanTask, answerHumanTask, createAdapterRegistry, setNow } from '../lib/core.mjs'
import { makeTaskFromSource, decideSink, pickSkillsFor, normalizeRetro, createDefaultRegistry } from '../lib/adapters.mjs'
import { applyRetroFindings, recordSuggestionFeedback, shouldSkipSuggestion } from '../lib/learning.mjs'

test('ensureTaskShape backfills new fields on old task records', () => {
  const s = createSeed()
  s.tasks.push({ id: 't1', title: '旧任务', state: 'doing', flag: 'run', flagText: '运行中' })
  const back = ensureState(JSON.parse(JSON.stringify(s)))
  const t = back.tasks[0]
  assert.equal(t.owner, 'ai'); assert.equal(t.kind, 'work'); assert.deepEqual(t.childIds, []); assert.deepEqual(t.events, [])
  assert.equal(t.waiting.on, null); assert.equal(t.source.adapter, 'dsh-session'); assert.equal(t.executor.adapter, 'dsh-worker'); assert.deepEqual(t.skills, [])
  assert.deepEqual(back.learningLog, []); assert.deepEqual(back.suggestions, [])
})

test('addTaskEvent appends once per key and keeps order', () => {
  const s = createSeed(); s.tasks.push({ id: 't1', title: 'x' })
  assert.ok(addTaskEvent(s, 't1', 'dispatched', { key: 'd1' }))
  assert.equal(addTaskEvent(s, 't1', 'dispatched', { key: 'd1' }), null)
  addTaskEvent(s, 't1', 'report', { key: 'r1', text: 'done' })
  assert.deepEqual(s.tasks[0].events.map(e => e.type), ['dispatched', 'report'])
  assert.equal(addTaskEvent(s, 'missing', 'x'), null)
})

test('creating a human task for a parent pauses the parent on human; answering resumes it exactly once', () => {
  const s = createSeed()
  const parent = makeTaskFromSource('dsh-session', { title: '发布核对', state: 'doing', flag: 'run', flagText: '运行中' })
  s.tasks.push(parent)
  const child = createHumanTask(s, { title: '灰度口径按哪种核对？', parentTaskId: parent.id, reason: '你更清楚发布单', options: [{ label: '按建议办', value: 'accept' }, { label: '先放着', value: 'later' }], at: 1000 })
  assert.equal(child.owner, 'human'); assert.equal(child.kind, 'decision'); assert.equal(child.flagText, '等你')
  assert.equal(parent.waiting.on, 'human')
  assert.ok(parent.childIds.includes(child.id))
  assert.ok(parent.events.some(e => e.type === 'question'))
  const first = answerHumanTask(s, child.id, 'accept', 2000)
  assert.ok(first); assert.equal(first.answer.label, '按建议办')
  assert.equal(parent.waiting.on, 'worker'); assert.equal(parent.state, 'doing'); assert.equal(parent.flag, 'run')
  assert.ok(parent.events.some(e => e.type === 'resumed'))
  // 同一个决定点再回一遍：不再处理、不重复记
  const eventsBefore = parent.events.length
  assert.equal(answerHumanTask(s, child.id, 'accept', 3000), null)
  assert.equal(parent.events.length, eventsBefore)
})

test('answering "later" records the choice but does not auto-resume the parent', () => {
  const s = createSeed()
  const parent = makeTaskFromSource('dsh-session', { title: 'P', state: 'doing', flag: 'run', flagText: '运行中' }); s.tasks.push(parent)
  const child = createHumanTask(s, { title: 'Q', parentTaskId: parent.id, options: ['accept', 'later', 'reject'], at: 1000 })
  const out = answerHumanTask(s, child.id, 'later', 2000)
  assert.ok(out); assert.equal(out.task.status, 'done'); assert.equal(out.task.answer, '先放着')
  assert.notEqual(parent.flag, 'run')
})

test('sink permission: private skill auto, shared skill / prompt / preference / tool need confirmation', () => {
  assert.deepEqual(decideSink({ target: 'skill' }), { sink: 'dsh-skill', permission: 'auto', scope: 'private' })
  assert.equal(decideSink({ target: 'skill', shared: true }).permission, 'confirm')
  assert.equal(decideSink({ target: 'prompt' }).permission, 'confirm')
  assert.equal(decideSink({ target: 'preference' }).sink, 'openviking-preference')
  assert.equal(decideSink({ target: 'tool' }).sink, 'tool-proposal')
})

test('registry accepts adapters per kind and returns them', () => {
  const reg = createDefaultRegistry()
  const off = reg.register('source', 'fake-im', { start() {} })
  assert.ok(reg.has('source', 'fake-im')); assert.equal(reg.get('source', 'fake-im').start instanceof Function, true)
  off(); assert.equal(reg.has('source', 'fake-im'), false)
  assert.throws(() => reg.register('nope', 'x', {}))
  const r2 = createAdapterRegistry(); r2.register('executor', 'e1', { start() {} }); assert.equal(r2.list('executor').length, 1)
})

test('pickSkillsFor attaches skills explicitly by name or tags, capped', () => {
  const catalog = [{ name: 'product-ui-design', description: 'product UI design review' }, { name: 'sop-init', description: '初始化 SOP 骨架' }, { name: 'tapd-cli', description: 'TAPD queries' }]
  assert.deepEqual(pickSkillsFor({ title: '做 UI 页面并审查', detail: 'product-ui-design' }, catalog), ['product-ui-design'])
  assert.deepEqual(pickSkillsFor({ title: '随便', skillTags: ['sop-init'] }, catalog), ['sop-init'])
  assert.deepEqual(pickSkillsFor({ title: '初始化 SOP 骨架' }, catalog, 1), ['sop-init'])
  assert.deepEqual(pickSkillsFor({ title: '无关' }, catalog), [])
})

test('normalizeRetro keeps at most two findings with valid dimensions and types', () => {
  const r = normalizeRetro({ findings: [
    { dimension: '路径', type: '走了弯路', evidence: 'e1', suggestion: '先查再改', target: 'skill' },
    { dimension: '乱写', type: '乱写', evidence: 'e2', suggestion: '补检查', target: 'prompt' },
    { dimension: '结果', type: '方案可以更优', suggestion: '第三条应被丢掉', target: 'skill' }
  ] })
  assert.equal(r.findings.length, 2); assert.equal(r.none, false)
  assert.equal(r.findings[0].dimension, '路径'); assert.equal(r.findings[1].dimension, '结果')
  assert.deepEqual(normalizeRetro({ none: true }).findings, [])
  assert.equal(normalizeRetro(null).none, true)
})

test('applyRetroFindings: private skill applied automatically; others become human tasks with suggestion fields', () => {
  const s = createSeed()
  const parent = makeTaskFromSource('dsh-session', { title: '发布核对', state: 'doing', flag: 'run', flagText: '运行中' }); s.tasks.push(parent)
  const appliedCalls = []
  const out = applyRetroFindings(s, parent, [
    { dimension: '路径', type: '走了弯路', evidence: '多翻了三页', suggestion: '先查路由表', target: 'skill', shared: false },
    { dimension: '工具', type: '下次可以更省力', evidence: '手工翻页', suggestion: '做一个发布状态一屏核对工具', target: 'tool', basis: '行业常规做法是先看一屏汇总', gap: '现在要翻三个页面', benefit: '十秒出证据', how: '聚合三个接口', risk: '只读，无风险' }
  ], { applyAuto: (f, sink) => { appliedCalls.push(f.target); return { ok: true, ref: 'viking://user/default/skills/demo/SKILL.md' } } })
  assert.deepEqual(appliedCalls, ['skill'])
  assert.equal(out.applied.length, 1); assert.equal(out.applied[0].applied, true)
  assert.equal(out.created.length, 1)
  const child = out.created[0]
  assert.equal(child.kind, 'suggestion'); assert.equal(child.parentTaskId, parent.id)
  assert.equal(child.options.length, 3)
  assert.equal(child.suggestion.basis, '行业常规做法是先看一屏汇总'); assert.equal(child.suggestion.risk, '只读，无风险')
  assert.equal(parent.waiting.on, 'human')
  assert.ok(s.learningLog.some(e => e.applied === true))
  assert.ok(parent.learning.some(l => l.applied === true))
})

test('shared skill edit requires confirmation instead of auto-applying', () => {
  const s = createSeed()
  const parent = makeTaskFromSource('dsh-session', { title: 'P', state: 'doing', flag: 'run', flagText: '运行中' }); s.tasks.push(parent)
  let called = 0
  const out = applyRetroFindings(s, parent, [{ dimension: '沉淀', type: '方案可以更优', suggestion: '改共享 SOP', target: 'skill', shared: true }], { applyAuto: () => { called++; return { ok: true } } })
  assert.equal(called, 0); assert.equal(out.created.length, 1); assert.equal(out.created[0].suggestion.shared, true)
})

test('suggestion feedback: reject hides that dimension from future suggestions', () => {
  const s = createSeed()
  const child = createHumanTask(s, { title: '建议：做工具', kind: 'suggestion', suggestion: { dimension: '工具', target: 'tool-proposal' }, options: ['accept', 'reject'] })
  assert.equal(shouldSkipSuggestion(s, '工具'), false)
  recordSuggestionFeedback(s, child, 'reject', 1000)
  assert.equal(shouldSkipSuggestion(s, '工具'), true)
  assert.equal(shouldSkipSuggestion(s, '路径'), false)
})

test('S8 retro findings apply recorded: private skill auto-applied, shared skill waits for confirmation, tool suggestion has five elements', () => {
  const state = createSeed()
  const task = { id: 't1', title: '任务', state: 'done', owner: 'ai' }
  state.tasks.push(task)
  const findings = [
    { dimension: '工具', type: '方案可以更优', evidence: '用了 3 次 bash 才完成', suggestion: '改用专用脚本一步完成', target: 'skill', shared: false, basis: '三步变一步', gap: '多两次调用', benefit: '省 2 次调用', how: '写一个脚本', risk: '低' },
    { dimension: '路径', type: '走了弯路', evidence: '先做错方向再回头', suggestion: '先读文档', target: 'skill', shared: true },
    { dimension: '工具', type: '下次可以更省力', evidence: '重复手工整理', suggestion: '新增整理工具', target: 'tool', basis: '同类任务每周都做', gap: '没有现成工具', benefit: '省半小时', how: '写脚本', risk: '低' }
  ]
  const res = applyRetroFindings(state, task, findings, { at: 100, applyAuto: (f) => f.shared ? { ok: true, ref: 'should-not-run' } : { ok: true, ref: 'ov://skill/1', before: 'old', after: 'new' } })
  assert.equal(res.applied.length, 1)
  assert.equal(res.applied[0].target, 'dsh-skill')
  assert.equal(res.created.length, 2)
  assert.equal(res.created[0].suggestion.shared, true)
  assert.equal(res.created[1].suggestion.how, '写脚本')
  assert.ok(res.created[1].suggestion.gap && res.created[1].suggestion.benefit && res.created[1].suggestion.risk)
  assert.ok(task.learning.some(l => l.applied === true))
  assert.ok(state.learningLog.length >= 3)
});

test('S10 suggestion rejection suppresses same dimension in future', () => {
  const state = createSeed()
  const task = { id: 't2', title: '任务2', state: 'done', owner: 'ai' }
  state.tasks.push(task)
  const child = applyRetroFindings(state, task, [{ dimension: '上下文', type: '走了弯路', suggestion: '先读 skill', target: 'prompt' }], { at: 200 }).created[0]
  recordSuggestionFeedback(state, child, 'reject', 300)
  assert.equal(shouldSkipSuggestion(state, '上下文'), true)
  assert.equal(shouldSkipSuggestion(state, '工具'), false)
  assert.equal(state.suggestionFeedback.length, 1)
  assert.ok(state.rejectedSuggestionTypes.includes('上下文'))
});

test('S1-S6 ledger invariants: answered only once, later keeps parent, shared write decision, adapter registry classes', () => {
  const state = createSeed()
  const parent = { id: 'tp', title: '父', state: 'doing', flag: 'run', owner: 'ai' }
  state.tasks.push(parent)
  const child = createHumanTask(state, { title: '问', kind: 'decision', parentTaskId: 'tp', options: [{ label: 'A', value: 'a' }, { label: 'B', value: 'b' }], recommend: 'a' })
  assert.equal(parent.waiting.on, 'human')
  const first = answerHumanTask(state, child.id, 'a', 10)
  assert.equal(first.answer.value, 'a')
  assert.equal(parent.state, 'doing')
  const second = answerHumanTask(state, child.id, 'b', 11)
  assert.equal(second, null)
  assert.equal(child.answer, 'A')
  const parent2 = { id: 'tp2', title: '父2', state: 'doing', flag: 'wait', owner: 'ai' }
  state.tasks.push(parent2)
  const child2 = createHumanTask(state, { title: '问2', kind: 'decision', parentTaskId: 'tp2', options: [{ label: 'A', value: 'a' }, { label: '以后', value: 'later' }] })
  answerHumanTask(state, child2.id, 'later', 12)
  assert.notEqual(parent2.flag, 'run')
  const reg = createDefaultRegistry()
  for (const k of ['source', 'executor', 'sink', 'presentation']) assert.ok(Array.isArray(reg.list(k)))
});
