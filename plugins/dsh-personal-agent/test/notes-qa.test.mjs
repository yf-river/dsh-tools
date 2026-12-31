import test from 'node:test'
import assert from 'node:assert/strict'
import { createSeed, ensureState } from '../lib/core.mjs'
import { ensureNotes, addNote, updateNote, completeNote, restoreNote, removeNote, noteStats, promoteNoteToFocus, linkNoteToTask, markNoteDelegated, findNote } from '../lib/notes.mjs'
import { qaBucketKey, qaBucketRange, qaBucketLabel, collectTurns, sliceBucket, detectSignals, effectsDigest, buildQaReviewInput, parseQaVerdict, pruneQa, appendHandbookCandidate, handbookCandidateKey, QA_BUCKET_MS, QA_KINDS, QA_REVIEW_SYSTEM } from '../lib/qa.mjs'

test('ensureState backfills notes and qa containers without touching existing state', () => {
  const s = ensureState({ version: 2, tasks: [], decisions: [], approvals: [], gate: [], chat: [], handled: [], streams: [], focus: { date: '', items: [] } })
  assert.deepEqual(s.notes, [])
  assert.deepEqual(s.qa.reports, [])
  assert.deepEqual(s.qa.signals, [])
  assert.equal(s.qa.lastError, '')
})

test('notes: add, duplicate, blank, complete, restore and remove', () => {
  const s = createSeed()
  assert.equal(addNote(s, { text: '   ' }, 1000), null)
  const a = addNote(s, { text: '  以后想试试每周消费小结  ' }, 1000)
  assert.equal(a.duplicate, false)
  assert.equal(a.note.text, '以后想试试每周消费小结')
  assert.equal(a.note.status, 'open')
  const dup = addNote(s, { text: '以后想试试每周消费小结' }, 2000)
  assert.equal(dup.duplicate, true)
  assert.equal(s.notes.length, 1)
  completeNote(s, a.note.id, 3000)
  assert.equal(findNote(s, a.note.id).status, 'done')
  assert.equal(addNote(s, { text: '以后想试试每周消费小结' }, 4000).duplicate, false, 'a done note no longer blocks re-adding the same thought')
  restoreNote(s, a.note.id, 5000)
  assert.equal(findNote(s, a.note.id).status, 'open')
  const st = noteStats(s)
  assert.equal(st.total, 2)
  assert.equal(removeNote(s, a.note.id), true)
  assert.equal(removeNote(s, a.note.id), false)
})

test('notes: updateNote edits text in place, trims/clips, keeps metadata, rejects blank/missing', () => {
  const s = createSeed()
  const a = addNote(s, { text: '原来写的那句话', source: 'assistant' }, 1000).note
  const b = addNote(s, { text: '另一条不动', source: 'user' }, 1500).note
  const snapshot = { ...a }
  assert.equal(updateNote(s, a.id, { text: '  改好了  的   一句话  ' }, 2000).text, '改好了 的 一句话')
  assert.equal(a.text, '改好了 的 一句话')
  assert.equal(a.updatedAt, 2000)
  assert.equal(a.editedAt, 2000)
  assert.equal(a.createdAt, snapshot.createdAt)
  assert.equal(a.status, 'open')
  assert.equal(a.source, 'assistant')
  assert.equal(b.text, '另一条不动', 'editing one note leaves the others alone')
  assert.equal(updateNote(s, a.id, { text: '想'.repeat(400) }, 3000).text.length, 280)
  assert.equal(s.notes.length, 2)
  const before = { ...a }
  assert.equal(updateNote(s, a.id, { text: '   ' }, 4000), null)
  assert.equal(updateNote(s, a.id, {}, 4000), null)
  assert.deepEqual(a, before, 'blank text does not touch the note')
  assert.equal(updateNote(s, 'missing-id', { text: '随便改' }, 5000), null)
  assert.equal(s.notes.length, 2)
  completeNote(s, a.id, 6000)
  assert.equal(updateNote(s, a.id, { text: '划掉了也能顺手改字' }, 7000).status, 'done')
})

test('notes: timeout-safe long text is clipped and stored as-is otherwise', () => {
  const s = createSeed()
  const long = '想'.repeat(400)
  const r = addNote(s, { text: long }, 1000)
  assert.equal(r.note.text.length, 280)
})

test('note -> today focus keeps the original wording and refuses when focus is full', () => {
  const s = createSeed()
  const n = addNote(s, { text: '把桌面收拾一下' }, 1000).note
  const a = promoteNoteToFocus(s, n.id, 1100)
  assert.equal(a.ok, true)
  assert.equal(findNote(s, n.id).status, 'focused')
  assert.equal(s.focus.items.length, 1)
  assert.equal(s.focus.items[0].text, '把桌面收拾一下')
  completeNote(s, n.id, 1200)
  assert.equal(promoteNoteToFocus(s, n.id, 1300).ok, false, 'done notes cannot be promoted')
})

test('note -> delegate marks the note delegated, survives done/restore and counts in stats', () => {
  const s = createSeed()
  const n = addNote(s, { text: '帮我看看附近哪里适合周末走走' }, 1000).note
  assert.equal(markNoteDelegated(s, n.id, 1100).status, 'delegated')
  assert.equal(noteStats(s).delegated, 1)
  assert.equal(noteStats(s).open, 0)
  completeNote(s, n.id, 1200)
  restoreNote(s, n.id, 1300)
  assert.equal(findNote(s, n.id).status, 'delegated', 'restoring a done delegated note keeps it delegated')
  completeNote(s, n.id, 1400)
  assert.equal(markNoteDelegated(s, n.id, 1500), null, 'done notes cannot be delegated')
})

test('note -> task creates a real todo task once and marks the note tasked', () => {
  const s = createSeed()
  const n = addNote(s, { text: '研究一下旅行路线' }, 1000).note
  linkNoteToTask(s, n.id, 't-1', 1100)
  assert.equal(findNote(s, n.id).status, 'tasked')
  assert.equal(findNote(s, n.id).taskId, 't-1')
})

function sampleEvents() {
  const base = 1798200000000
  return [
    { type: 'turn/start', time: base, data: { turn: 1 } },
    { type: 'user/message', time: base + 1000, data: { message: { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '今天有哪些主线？' }] } } },
    { type: 'user/message', time: base + 1100, data: { message: { role: 'user', source: { kind: 'time-context' }, content: [{ type: 'text', text: 'time injection' }] } } },
    { type: 'tool/call', time: base + 2000, data: { callId: 'c1', name: 'task_list', arguments: '{"group":"all"}' } },
    { type: 'tool/result', time: base + 2100, data: { message: { role: 'tool', toolCallId: 'c1', isError: false, content: [{ type: 'text', text: '两件任务' }] } } },
    { type: 'assistant/message', time: base + 3000, data: { message: { role: 'assistant', content: [{ type: 'reasoning', text: 'x' }, { type: 'text', text: '你有两件任务在等你。' }] }, usage: { inputTokens: 100, outputTokens: 20, cacheReadTokens: 5 } } },
    { type: 'turn/end', time: base + 3200, data: { reason: { kind: 'completed' } } },
  ]
}

test('qa: collectTurns ignores non-user injections and keeps user/assistant/tool timeline', () => {
  const turns = collectTurns(sampleEvents())
  assert.equal(turns.length, 1)
  assert.equal(turns[0].users.length, 1)
  assert.equal(turns[0].userText, '今天有哪些主线？')
  assert.equal(turns[0].calls.length, 1)
  assert.equal(turns[0].calls[0].name, 'task_list')
  assert.equal(turns[0].calls[0].isError, false)
  assert.equal(turns[0].replyText, '你有两件任务在等你。')
  assert.equal(turns[0].usage.input, 100)
  assert.equal(turns[0].durationMs, 3200)
})

test('qa: bucket keys and ranges align to local half hours', () => {
  const t = new Date(2026, 11, 25, 19, 47, 30).getTime()
  assert.equal(qaBucketKey(t), '2026-12-25 19:30')
  assert.equal(qaBucketLabel('2026-12-25 19:30'), '19:30–20:00')
  const r = qaBucketRange('2026-12-25 19:30')
  assert.equal(r.end - r.start, QA_BUCKET_MS)
  assert.equal(new Date(r.start).getMinutes(), 30)
})

test('qa: tool errors are flagged as tool faults, not hidden or guessed', () => {
  const events = sampleEvents().map(e => e.type === 'tool/result' ? { ...e, data: { ...e.data, error: { name: 'ToolNotFoundError', code: 'UNKNOWN_TOOL' } } } : e)
  const turns = collectTurns(events)
  const det = detectSignals(turns, {})
  assert.equal(det.hard.length, 1)
  assert.equal(det.hard[0].kind, 'tool_error')
  assert.match(det.hard[0].evidence, /task_list 报错/)
})

test('qa: text-pattern judgements are left to the semantic reviewer, not regex signals', () => {
  const events = sampleEvents().map(e => e.type === 'assistant/message' ? { ...e, data: { ...e.data, message: { ...e.data.message, content: [{ type: 'text', text: '已派给 Worker 去处理，等它回来。' }] } } } : e)
  const det = detectSignals(collectTurns(events), { tasks: [] })
  assert.equal(det.hard.length, 0)
  assert.match(QA_REVIEW_SYSTEM, /结合用户原话、秘书回复、工具顺序和账本上下文判断成立与否/)
})

test('qa: clean turn has no signals and prompt includes evidence and effects', () => {
  const turns = collectTurns(sampleEvents())
  const det = detectSignals(turns, { tasks: [] })
  assert.equal(det.signals.length, 0)
  const fx = effectsDigest({ tasks: [{ id: 't1', title: '新任务', createdAt: 1798200000500 }], notes: [{ id: 'n1', text: '新速记', createdAt: 1798200000600 }] }, 1798200000000, 1798201800000)
  assert.match(fx.lines.join(' '), /新建任务.*新任务/)
  assert.match(fx.lines.join(' '), /新增速记.*新速记/)
  const input = buildQaReviewInput({ key: '2026-12-25 19:30' }, turns, det, fx)
  assert.match(input, /turn 1/)
  assert.match(input, /今天有哪些主线/)
  assert.match(input, /task_list/)
})

test('qa: six kinds, semantic-first prompt and objective ledger facts', () => {
  assert.deepEqual(QA_KINDS, ['职责越界', '该落账没落账', '绕路', '派活组织', '沟通质量', '工具故障'])
  for (const phrase of ['验收后必须核对生产实例', '安静原则', '结论强度与样本匹配', '派活组织', '重复卡', '以模型对窗口事实的语义判断为主', '替换式任务若只新增一层实现', '本轮新产生兼容层', '归入「派活组织」类 finding']) assert.ok(QA_REVIEW_SYSTEM.includes(phrase), phrase)
  assert.equal(parseQaVerdict('{"findings":[{"level":"soft","kind":"派活组织","evidence":"两件无关的事共用一个交付组","why":"阻塞验收","suggestion":"拆卡"}]}').findings[0].kind, '派活组织')
  const start = 1798200000000, end = start + QA_BUCKET_MS
  const state = {
    tasks: [
      { id: 't1', title: '改质检提示词', createdAt: start + 100, deliveryId: 'd1', relatedTaskId: 't2', plan: '先改提示词再验证', card: { goal: '评审语义化' }, queuedAt: start + 120, queueBlockedBy: ['t2'], acceptedAt: start + 200, effectiveAt: 0, effectiveEvidence: '' },
      { id: 't2', title: '改事实输入', createdAt: start + 110, deliveryId: 'd1', parentTaskId: 't1' },
      { id: 'h1', title: '采纳：重复卡先查账本', kind: 'suggestion', status: 'done', answerValue: 'accept', options: [{ label: '采纳', value: 'accept' }], events: [{ type: 'answered', at: start + 300, value: 'accept', key: 'answered' }], createdAt: start + 100 },
    ],
    notes: [], focus: { date: '', items: [{ text: '核对生效证据', createdAt: start + 220 }] },
    streams: [{ title: 'life-partner', brief: { version: 3, goal: '安静推进', decisions: [{ text: '验收必须核对生效', at: start + 250, source: '任务验收', kind: 'accept' }], openQuestions: [{ text: '重复卡口径' }], next: [{ text: '补生效证据' }] } }],
    qa: { handbook: [{ section: '习惯', text: '验收后核对生产实例', state: 'pending', createdAt: start + 260 }] },
    suggestionFeedback: [{ at: start + 310, taskId: 'h1', feedback: 'accept' }],
    gate: [{ at: start + 320, title: '做完了：质检升级', tier: 'inapp', category: 'other', status: 'delivered' }],
  }
  const fx = effectsDigest(state, start, end)
  const joined = fx.lines.join('\n')
  for (const phrase of ['新建任务清单', 'deliveryId=d1', 'relatedTaskId=t2', 'plan=', '生效核对=未记录', 'effectiveEvidence=空', '项目底稿决策变化', '关注项变化', '建议卡处理结果', '手册候选状态', '通知记录', '近期已处理建议卡标题']) assert.ok(joined.includes(phrase), phrase)
  assert.deepEqual(fx.recentSuggestionTitles, ['采纳：重复卡先查账本'])
  const turns = collectTurns(sampleEvents())
  const input = buildQaReviewInput({ key: '2026-12-25 19:30' }, turns, detectSignals(turns, {}), fx)
  assert.match(input, /客观账本事实/)
  assert.match(input, /逐轮对话与动作/)
})

test('qa: handbook candidates are parsed, clamped to known sections and deduped', () => {
  const out = parseQaVerdict(JSON.stringify({ verdict: 'ok', findings: [], handbook: [
    { section: '习惯', text: '先查当前实例的插件清单，不要先全盘搜索。', turn: 3, evidence: '全盘 find' },
    { section: '习惯', text: '先查当前实例的插件清单，不要先全盘搜索。', turn: 4, evidence: '重复' },
    { section: '不存在', text: '忽略我' },
    { section: '地图', text: '按当前 profile 的 package.json 定位插件名。', turn: null, evidence: '' }
  ] }))
  assert.equal(out.handbook.length, 2)
  assert.deepEqual(out.handbook.map(h => h.section), ['习惯', '地图'])
  assert.equal(out.handbook[0].turn, 3)
  assert.equal(out.handbook[1].turn, null)
  assert.deepEqual(parseQaVerdict('{"verdict":"ok","findings":[]}').handbook, [])
})

test('qa: appendHandbookCandidate appends to the named section idempotently and refuses unknown sections', () => {
  const doc = ['# 手册', '', '## 一、队伍与分工', '- 秘书：接话。', '', '## 二、轻地图', '| 要找什么 | 先去哪 |', '', '## 三、工作习惯', '1. 先定位。', '', '## 四、高频剧本', '- 找插件：查清单。', ''].join('\n')
  const added = appendHandbookCandidate(doc, '习惯', '探索有上限，查不清就转派。')
  assert.match(added, /## 三、工作习惯\n1\. 先定位。\n- 探索有上限，查不清就转派。\n\n## 四、高频剧本/)
  assert.equal(appendHandbookCandidate(added, '习惯', '探索有上限，查不清就转派。'), added)
  assert.equal(appendHandbookCandidate(doc, '不存在', 'x'), null)
  assert.equal(appendHandbookCandidate(doc, '习惯', '   '), null)
  assert.equal(handbookCandidateKey(' 先查 插件清单 '), handbookCandidateKey('先查插件清单'))
})
test('qa: parseQaVerdict accepts strict JSON and clamps level/kind', () => {
  assert.equal(parseQaVerdict('not json'), null)
  const ok = parseQaVerdict('{"verdict":"ok","findings":[]}')
  assert.equal(ok.verdict, 'ok')
  const mixed = parseQaVerdict('{"findings":[{"level":"soft","kind":"绕路","turn":2,"evidence":"重复查同一状态三次","why":"绕路","suggestion":"一次查完"}]}')
  assert.equal(mixed.verdict, 'soft')
  const bad = parseQaVerdict('{"findings":[{"level":"high","kind":"不存在的类型","evidence":"e"}]}')
  assert.equal(bad.findings[0].kind, '沟通质量')
  assert.equal(bad.verdict, 'high')
})

test('qa: prune keeps only the latest windows and signals', () => {
  const s = ensureState(createSeed())
  s.qa.reports = Array.from({ length: 12 }, (_, i) => ({ key: 'k' + i, start: i * QA_BUCKET_MS }))
  s.qa.signals = [{ at: 1 }, { at: Date.now() }]
  pruneQa(s, Date.now())
  assert.equal(s.qa.reports.length, 8)
  assert.equal(s.qa.reports[0].key, 'k4')
  assert.equal(s.qa.signals.length, 1)
})

test('qa: pending turn in current bucket is not reported as finished', () => {
  const base = new Date(2026, 11, 25, 19, 30, 0).getTime()
  const ev = [{ type: 'turn/start', time: base + 1000, data: { turn: 7 } }, { type: 'user/message', time: base + 2000, data: { message: { source: { kind: 'user' }, content: [{ type: 'text', text: '还在进行' }] } } }]
  const r = sliceBucket(ev, base, base + QA_BUCKET_MS)
  assert.equal(r.turns.length, 0)
  assert.equal(r.pending.length, 1)
})