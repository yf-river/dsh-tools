import test from 'node:test'
import assert from 'node:assert/strict'
import { createSeed, ensureState } from '../lib/core.mjs'
import { parseQaVerdictDetailed, parseQaVerdict, qaVerdictJsonCandidates, syncHandbookCards, handbookCandidateIdOf, handbookCardOf, handbookReviewOf, HANDBOOK_REVIEWS, HANDBOOK_CARD_SOURCE, appendHandbookCandidate } from '../lib/qa.mjs'

const candidate = (id, overrides = {}) => ({ id, section: '习惯', text: '查同一文件一次读足范围，不要反复切片。', evidence: '一轮内 9 次 bash 反复 sed 同一段', turn: 7, windowKey: '2026-12-29 09:30', state: 'pending', createdAt: 1798480000000, ...overrides })
const handbookDoc = () => ['# 手册', '', '## 一、队伍与分工', '- 秘书接话。', '', '## 二、轻地图', '- 找插件先看清单。', '', '## 三、工作习惯', '1. 先定位。', '', '## 四、高频剧本', '- 找插件：查清单。', ''].join('\n')

test('qa: non-JSON verdict strips fences, slices JSON and reports a reason', () => {
  const verdict = { verdict: 'soft', findings: [{ level: 'soft', kind: '绕路', turn: 2, evidence: '重复查三次', why: '绕路', suggestion: '一次查完' }], handbook: [{ section: '习惯', text: '一次读足范围。', turn: 2, evidence: '反复 sed' }] }
  const fenced = '这是我先解释一下：\n```json\n' + JSON.stringify(verdict) + '\n```\n希望有用。'
  const parsed = parseQaVerdictDetailed(fenced)
  assert.equal(parsed.reason, '')
  assert.equal(parsed.verdict.verdict, 'soft')
  assert.equal(parsed.verdict.findings.length, 1)
  assert.equal(parsed.verdict.handbook.length, 1)
  assert.equal(parseQaVerdict(fenced).findings.length, 1, 'old parseQaVerdict stays compatible')
  const prefaced = '说明：' + JSON.stringify(verdict) + ' 以上。'
  assert.equal(parseQaVerdictDetailed(prefaced).verdict.findings[0].kind, '绕路')
  assert.equal(qaVerdictJsonCandidates('只有解释文字').reason, '评审返回里截不出 JSON 对象')
  const malformed = '评审失败：```json\n{"verdict": "ok", "findings": [}\n```'
  const failed = parseQaVerdictDetailed(malformed)
  assert.equal(failed.verdict, null)
  assert.match(failed.reason, /JSON 解析失败/)
  assert.equal(parseQaVerdict(malformed), null)
  assert.equal(parseQaVerdictDetailed('').reason, '评审没有返回文本')
  assert.equal(parseQaVerdictDetailed('{"a":1}').reason, 'JSON 缺少 findings/verdict/handbook 字段')
})

test('qa: syncHandbookCards is idempotent, keeps original text/evidence/section and closes decided cards', () => {
  const s = ensureState(createSeed())
  s.qa.handbook = [candidate('hc-1'), candidate('hc-2', { section: '分工', text: '明确指令直接派活。', evidence: '6 次 bash 后才 task_create' })]
  assert.deepEqual(syncHandbookCards(s), { created: 2, closed: 0 })
  const cards = s.tasks.filter(t => t.source?.adapter === HANDBOOK_CARD_SOURCE)
  assert.equal(cards.length, 2)
  for (const c of s.qa.handbook) {
    const card = s.tasks.find(t => t.id === handbookCandidateIdOf(c.id))
    assert.equal(card.kind, 'suggestion')
    assert.equal(card.status, 'open')
    assert.equal(card.title, handbookCardOf(c).title, 'card title is the retrospective improvement title')
    assert.equal(card.card.action, '做法：' + c.text)
    assert.match(card.card.evidence, new RegExp(c.evidence))
    assert.match(card.card.evidence, new RegExp('所属小节：' + c.section))
    for (const label of ['依据', '差距', '好处', '风险']) assert.match(card.card.why, new RegExp(label + '：'))
    assert.equal(card.suggestion.section, c.section)
    for (const field of ['basis', 'gap', 'benefit', 'how', 'risk']) assert.ok(card.suggestion[field], 'structured field ' + field)
    assert.deepEqual(card.options.map(o => [o.label, o.value]), [['采纳', 'accept'], ['不改', 'reject']])
  }
  assert.deepEqual(syncHandbookCards(s), { created: 0, closed: 0 }, 'repeat sync does not duplicate existing cards')
  assert.equal(s.tasks.filter(t => t.source?.adapter === HANDBOOK_CARD_SOURCE).length, 2)
  s.qa.handbook[0].state = 'accepted'
  assert.deepEqual(syncHandbookCards(s), { created: 0, closed: 1 })
  const accepted = s.tasks.find(t => t.id === handbookCandidateIdOf('hc-1'))
  assert.equal(accepted.status, 'done')
  assert.equal(accepted.answerValue, 'accept')
  s.qa.handbook[1].state = 'dismissed'
  assert.deepEqual(syncHandbookCards(s), { created: 0, closed: 1 })
  const dismissed = s.tasks.find(t => t.id === handbookCandidateIdOf('hc-2'))
  assert.equal(dismissed.status, 'done')
  assert.equal(dismissed.answerValue, 'reject')
})

test('qa: handbook card copy and accepted candidate write into the named section', () => {
  const c = candidate('hc-3', { section: '分工', text: '改源码的活无论大小都交 Worker。' })
  const body = handbookCardOf(c)
  assert.match(body.title, /手册候选 · 分工/)
  assert.equal(body.action, '做法：' + c.text)
  assert.match(body.evidence, new RegExp(c.evidence))
  assert.match(body.evidence, /所属小节：分工/)
  for (const label of ['依据', '差距', '好处', '风险']) assert.match(body.why, new RegExp(label + '：'))
  const doc = appendHandbookCandidate(handbookDoc(), c.section, c.text)
  assert.match(doc, /## 一、队伍与分工\n- 秘书接话。\n- 改源码的活无论大小都交 Worker。/)
})

test('qa: eight handbook candidates have one decision each, conflict is dropped and rest are retrospective cards', () => {
  const ids = ['hc-f7782cdd', 'hc-ee4f7abb', 'hc-e49f5558', 'hc-fbbe8ab0', 'hc-b4e97d92', 'hc-c6b26783', 'hc-13d072d5', 'hc-d1f788fe']
  assert.equal(Object.keys(HANDBOOK_REVIEWS).length, 8)
  for (const id of ids) {
    const review = handbookReviewOf({ id })
    assert.ok(review, 'missing decision for ' + id)
    if (id === 'hc-e49f5558') { assert.equal(review.decision, 'drop'); assert.match(review.reason, /所有任务先出卡/); continue }
    assert.equal(review.decision, 'keep')
    for (const field of ['basis', 'gap', 'benefit', 'how', 'risk']) assert.ok(review[field], 'missing ' + field + ' for ' + id)
    const card = handbookCardOf(candidate(id))
    assert.equal(card.action, '做法：' + review.how)
    for (const label of ['依据', '差距', '好处', '风险']) assert.match(card.why, new RegExp(label + '：'))
  }
  const s = ensureState(createSeed())
  s.qa.handbook = ids.map(id => candidate(id))
  assert.deepEqual(syncHandbookCards(s), { created: 7, closed: 0 })
  const dropped = s.qa.handbook.find(c => c.id === 'hc-e49f5558')
  assert.equal(dropped.state, 'dismissed')
  assert.match(dropped.reason, /冲突/)
  assert.equal(s.tasks.filter(t => t.id === handbookCandidateIdOf('hc-e49f5558')).length, 0, 'dropped candidate has no pending card')
  const refreshedBefore = s.tasks.find(t => t.id === handbookCandidateIdOf('hc-f7782cdd'))
  assert.match(refreshedBefore.card.why, /依据：/)
  assert.deepEqual(syncHandbookCards(s), { created: 0, closed: 0 }, 'repeated migration is idempotent')
  assert.equal(s.tasks.filter(t => t.source?.adapter === HANDBOOK_CARD_SOURCE).length, 7, 'no duplicate cards after repeat sync')
  assert.match(s.tasks.find(t => t.id === handbookCandidateIdOf('hc-f7782cdd')).card.why, /依据：/)
})
