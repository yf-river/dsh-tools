import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const src = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
function extractFn(name) {
  const start = src.indexOf('function ' + name + '(')
  if (start < 0) throw new Error('missing function ' + name)
  let i = src.indexOf('{', start)
  let depth = 0
  for (let j = i; j < src.length; j++) {
    const ch = src[j]
    if (ch === '{') depth++
    else if (ch === '}') { depth--; if (depth === 0) return src.slice(start, j + 1) }
  }
  throw new Error('unbalanced function ' + name)
}
const names = ['waitConditionOf', 'waitCondReasonOf', 'waitCondTimeTextOf', 'aiRunningOf']
const F = new Function(names.map(extractFn).join('\n') + '\nreturn {' + names.join(',') + '}')()

test('waitConditionOf keeps only AI doing tasks waiting on external conditions or due recheck', () => {
  const tasks = [
    { id: 'ext', owner: 'ai', state: 'doing', flag: 'wait', flagText: '等外部', waitFor: '只读调研交回', waitAt: 1798517900000 },
    { id: 'due', owner: 'ai', state: 'doing', flag: 'run', flagText: '到点复查', waitFor: '环境恢复' },
    { id: 'legacy-due', owner: 'ai', state: 'doing', flag: 'wait', flagText: '到点复查', waitFor: '旧数据' },
    { id: 'you', owner: 'ai', state: 'doing', flag: 'wait', flagText: '等你' },
    { id: 'human', owner: 'human', state: 'doing', flag: 'wait', flagText: '等外部' },
    { id: 'queued', owner: 'ai', state: 'doing', flag: 'wait', flagText: '等外部', workerState: 'queued' },
    { id: 'run', owner: 'ai', state: 'doing', flag: 'run', flagText: '运行中' },
    { id: 'todo', owner: 'ai', state: 'todo', flag: 'wait', flagText: '等外部' },
    { id: 'done', owner: 'ai', state: 'done', flag: 'wait', flagText: '等外部' },
    { id: 'other', owner: 'ai', state: 'doing', flag: 'wait', flagText: '未启动' },
  ]
  assert.deepEqual(F.waitConditionOf({ tasks }).map(t => t.id), ['ext', 'due', 'legacy-due'])
  assert.deepEqual(F.aiRunningOf({ tasks }).map(t => t.id), ['run'])
  assert.deepEqual(F.waitConditionOf({}), [])
  assert.deepEqual(F.waitConditionOf(null), [])
})

test('waitConditionOf does not overlap queued or human-waiting sets', () => {
  const s = { tasks: [
    { id: 'q', owner: 'ai', state: 'doing', flag: 'wait', flagText: '等外部', workerState: 'queued' },
    { id: 'h', owner: 'ai', state: 'doing', flag: 'wait', flagText: '等你' },
    { id: 'w', owner: 'ai', state: 'doing', flag: 'wait', flagText: '等外部', waitFor: '评审回复' },
  ] }
  const wait = new Set(F.waitConditionOf(s).map(t => t.id))
  assert.equal(wait.has('q'), false)
  assert.equal(wait.has('h'), false)
  assert.equal(wait.has('w'), true)
})

test('waitCondReasonOf falls back to 外部条件 and trims', () => {
  assert.equal(F.waitCondReasonOf({ waitFor: '  只读调研交回  ' }), '只读调研交回')
  assert.equal(F.waitCondReasonOf({ waitFor: '' }), '外部条件')
  assert.equal(F.waitCondReasonOf({}), '外部条件')
  assert.equal(F.waitCondReasonOf(null), '外部条件')
})

test('waitCondTimeTextOf renders due time and overdue/without-time copy', () => {
  const at = new Date(2026, 11, 29, 15, 5, 0).getTime()
  assert.equal(F.waitCondTimeTextOf({ waitAt: at, flagText: '等外部' }, at - 3600000), '到 12月29日 15:05 复查')
  assert.equal(F.waitCondTimeTextOf({ waitAt: at, flagText: '等外部' }, at + 1), '到点复查：12月29日 15:05（已到点）')
  assert.equal(F.waitCondTimeTextOf({ flagText: '到点复查' }, at), '已到点，等你决定要不要继续')
  assert.equal(F.waitCondTimeTextOf({ flagText: '等外部' }, at), '')
})

test('rail renders 等条件 section right after AI 正在做 and before 排队中, with gray dot and no actions', () => {
  const iRun = src.indexOf("sec('sec-run', 'AI 正在做'")
  const iWait = src.indexOf("sec('sec-waitcond', '等条件'")
  const iQueued = src.indexOf("sec('sec-queued', '排队中'")
  assert.ok(iRun > 0 && iWait > iRun && iQueued > iWait, 'section order')
  const secLine = src.slice(iWait, src.indexOf('\n', iWait))
  assert.match(secLine, /waitCond\.length \+ ' 项'/)
  assert.match(secLine, /waitCondItems/)
  assert.match(secLine, /'is-gray'/)
  const start = src.indexOf('const waitCondItems = waitCond.map')
  const end = src.indexOf('const runningRow = (t) =>', start)
  const block = src.slice(start, end)
  assert.match(block, /is-idle/)
  assert.doesNotMatch(block, /<button|onClick|role: 'button'|tabIndex|dspa-elapsed/)
  assert.match(block, /'在等：' \+ waitCondReasonOf\(t\)/)
  assert.match(block, /waitCondTimeTextOf\(t, clockNow\)/)
})
