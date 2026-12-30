import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { doneTaskRow, doneDisplayTitle, donePlainConclusion, doneArtifactsOf, doneArtifactPath, doneTaskAdmissible, doneTaskNoChangeNeeded, doneTasksByDay } from '../lib/core.mjs'

const core = readFileSync(new URL('../lib/core.mjs', import.meta.url), 'utf8')
const client = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
const server = readFileSync(new URL('../index.js', import.meta.url), 'utf8')

const done = (extra = {}) => ({ id: 't', title: '原始任务名', owner: 'ai', state: 'done', flag: 'done', acceptedAt: 100, effectiveAt: 200, events: [], ...extra })

test('标题归纳：用回收段给人看的结论，多件事分号隔开，屏蔽过程词', () => {
  const t = done({ review: { conclusion: '弹窗重复收起已去掉；另一处顺序也调好；8081 双宽度实测与全量单测通过。' } })
  assert.equal(doneDisplayTitle(t), '弹窗重复收起已去掉；另一处顺序也调好')
  assert.equal(doneTaskRow(t, 200).title, '弹窗重复收起已去掉；另一处顺序也调好')
  assert.equal(doneDisplayTitle(done({ review: { conclusion: '8081 双宽度实测与全量单测通过，node --check 通过。' } })), '原始任务名')
})

test('标题归纳：无结论的新数据回退原标题，不改任务记录', () => {
  const t = done()
  assert.equal(doneDisplayTitle(t), '原始任务名')
  assert.equal(t.title, '原始任务名')
  assert.equal(t.review, undefined)
})

test('通俗结论：只留一两句话，验收批语并入结论，不含技术细节与需要我定的', () => {
  const t = done({ acceptNote: '主线要求逐条完成，可自动验收。', review: { conclusion: '弹窗重复收起已去掉；另一处顺序也调好；全量单测通过，node --check 与 8081 双宽度实测通过。' } })
  const row = doneTaskRow(t, 200)
  assert.equal(row.conclusion, '弹窗重复收起已去掉；另一处顺序也调好。')
  for (const noise of ['node --check', '8081', '单测', 'test/', '需要我定的', '已生效', '待生效', '秘书验收批语', '改动文件']) assert.ok(!row.conclusion.includes(noise), noise)
  assert.ok(row.comment.length >= 0)
  assert.match(core, /donePlainConclusion\(t, state\)/)
})

test('结论渲染：右栏与工作台都渲染结论，不再渲染状态行和技术性批语', () => {
  assert.match(client, /aria-label': '给人看的结论'/)
  assert.match(client, /className: 'dspa-done-artifacts'/)
  assert.match(client, /className: 'dspa-done-artifact-view'/)
  assert.equal((client.match(/秘书验收批语/g) || []).length, 0)
  assert.equal((client.match(/'aria-label': '给人看的结论'/g) || []).length, 2)
  const rail = client.slice(client.indexOf('function RecentDoneSection'), client.indexOf('function normalizeDoneGroups') + 2000)
  assert.ok(!/statusText/.test(rail))
  assert.ok(!/dspa-done-state/.test(rail))
  const table = client.slice(client.indexOf('const doneTable ='), client.indexOf("return h('div', { className: 'dspa-wb'"))
  assert.ok(!/已生效|待生效|row\.comment/.test(table))
  assert.match(table, /aria-label': '给人看的结论'/)
  assert.match(table, /doneArtifactPanel\(row\)/)
})

test('准入收紧：只收已验收且已生效或无需生效，未验收/待生效/旧推定/待拍板都不进列表', () => {
  const now = new Date(2026, 11, 28, 16, 0).getTime()
  const tasks = [
    done({ id: 'ok', acceptedAt: now - 1000, effectiveAt: now - 500, effectiveMethod: 'restart' }),
    done({ id: 'no-change', acceptedAt: now - 2000, effectiveMethod: 'no-change', effectiveEvidence: '纯只读调研无代码改动' }),
    done({ id: 'await-effect', acceptedAt: now - 3000, effectiveAt: 0 }),
    done({ id: 'unaccepted', acceptedAt: 0, effectiveAt: 0 }),
    done({ id: 'legacy', acceptedAt: 0, effectiveAt: 0, effectiveMethod: '', events: [{ type: 'verified', at: now - 4000 }] }),
    done({ id: 'decision', acceptedAt: now - 5000, effectiveAt: now - 4500, review: { decisionCardId: 'h1' } }),
    { id: 'h1', owner: 'human', state: 'doing', status: 'open', parentTaskId: 'decision', events: [] },
  ]
  const state = { tasks }
  const g = doneTasksByDay(state, now)
  assert.deepEqual(g.today.map(x => x.task.id).sort(), ['no-change', 'ok'])
  assert.equal(g.earlier.length, 0)
  for (const id of ['await-effect', 'unaccepted', 'legacy', 'decision']) assert.equal(doneTaskAdmissible(state, tasks.find(t => t.id === id)), false, id)
  assert.equal(doneTaskAdmissible(state, tasks.find(t => t.id === 'ok')), true)
  assert.equal(doneTaskNoChangeNeeded(tasks.find(t => t.id === 'no-change')), true)
  assert.match(core, /doneTaskAdmissible\(state, t\)/)
  assert.match(client, /doneTaskAdmissibleOf\(state, t\)/)
})

test('产物位置：只开放证据目录，友好名称可点开看，不贴路径清单', () => {
  const t = done({ report: '交付说明见 [REPORT.md](</data/ida/ai/secretary-workspace/evidence/demo-20261229/REPORT.md>)，证据在 evidence/demo-20261229/。' })
  const artifacts = doneArtifactsOf(t)
  assert.deepEqual(artifacts, [{ label: '看交付说明', path: '/data/ida/ai/secretary-workspace/evidence/demo-20261229/REPORT.md' }])
  assert.equal(doneArtifactPath('/etc/passwd'), '')
  assert.equal(doneArtifactPath('/data/ida/dsh-plugin/dsh-tools/plugins/dsh-personal-agent/client.js'), '')
  assert.ok(!/REPORT\.md|\/data\//.test(doneTaskRow(t, 200).conclusion))
  assert.match(server, /case 'doneArtifact'/)
  assert.match(server, /doneArtifactsOf\(t\)/)
  assert.match(server, /resolve\(rawPath\)/)
  assert.match(client, /action: 'doneArtifact'/)
  assert.match(client, /api\('doneArtifact'/)
})

test('不新增收件箱、不推送、不弹窗：改动只落在既有两个完成列表入口', () => {
  assert.equal((client.match(/function RecentDoneSection/g) || []).length, 1)
  assert.equal((client.match(/const doneTable =/g) || []).length, 1)
  assert.match(client, /h\('span', \{ className: 'dspa-rsec-count' \}/)
})