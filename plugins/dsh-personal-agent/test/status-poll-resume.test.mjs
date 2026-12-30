import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const src = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
function extractFn(name) {
  const start = src.indexOf('function ' + name + '(')
  if (start < 0) throw new Error('missing function ' + name)
  const i = src.indexOf('{', src.indexOf(')', start))
  let depth = 0
  let quote = ''
  for (let j = i; j < src.length; j++) {
    const ch = src[j]
    if (quote) { if (ch === quote && src[j - 1] !== '\\') quote = ''; continue }
    if (ch === "'" || ch === '"' || ch === '`') { quote = ch; continue }
    if (ch === '{') depth++
    else if (ch === '}') { depth--; if (depth === 0) return src.slice(start, j + 1) }
  }
  throw new Error('unbalanced function ' + name)
}
const names = ['pad2', 'fmtElapsed', 'fmtClockTime', 'shouldThrottlePoll', 'shouldResumePoll']
const body = names.map(extractFn).join('\n') + '\nreturn {' + names.join(',') + '}'
const F = new Function(body)()

test('fmtClockTime formats last successful poll time as mm:ss', () => {
  assert.equal(F.fmtClockTime(new Date(2026, 11, 29, 9, 5, 30).getTime()), '09:05')
  assert.equal(F.fmtClockTime(new Date(2026, 11, 29, 23, 59, 0).getTime()), '23:59')
})

test('shouldThrottlePoll prevents duplicate pulls inside 1s or while inflight', () => {
  assert.equal(F.shouldThrottlePoll({ inflight: true, lastFetchAt: 0, now: 10000 }), true)
  assert.equal(F.shouldThrottlePoll({ inflight: false, lastFetchAt: 9500, now: 10000 }), true)
  assert.equal(F.shouldThrottlePoll({ inflight: false, lastFetchAt: 9000, now: 10000 }), false)
  assert.equal(F.shouldThrottlePoll({ inflight: false, lastFetchAt: 0, now: 10000 }), false)
})

test('shouldResumePoll pulls on visibility recovery and failure recovery only', () => {
  const base = { visible: true, hadFailure: false, inflight: false, lastFetchAt: 0, now: 10000 }
  assert.equal(F.shouldResumePoll({ ...base, visible: false, hadFailure: true }), false)
  assert.equal(F.shouldResumePoll({ ...base, inflight: true, hadFailure: true }), false)
  assert.equal(F.shouldResumePoll({ ...base, lastFetchAt: 9500, hadFailure: true }), false)
  assert.equal(F.shouldResumePoll({ ...base, lastFetchAt: 9000, hadFailure: true }), true)
  assert.equal(F.shouldResumePoll({ ...base, lastFetchAt: 8000 }), false)
  assert.equal(F.shouldResumePoll({ ...base, lastFetchAt: 6000 }), true)
  assert.equal(F.shouldResumePoll({ ...base, lastFetchAt: 9000, intervalMs: 5000, hadFailure: true }), true)
})

test('fmtElapsed renders last-update age as mm:ss', () => {
  assert.equal(F.fmtElapsed(0), '00:00')
  assert.equal(F.fmtElapsed(9000), '00:09')
  assert.equal(F.fmtElapsed(125000), '02:05')
})

test('both status screens wire last-updated display and visibility resume without changing polling intervals', () => {
  assert.equal((src.match(/data-status-updated/g) || []).length >= 2, true)
  assert.equal((src.match(/data-status-age/g) || []).length >= 2, true)
  assert.match(src, /'上次更新 ' \+ fmtElapsed/)
  assert.equal((src.match(/visibilitychange/g) || []).length >= 4, true)
  assert.equal((src.match(/上次更新 /g) || []).length >= 2, true)
  assert.match(src, /setInterval\(\(\) => \{ void load\(\) \}, 4000\)/)
  assert.match(src, /api\('state'\)\.catch\(\(\) => \{\}\) \}, 3000\)/)
  assert.match(src, /setInterval\(tick, 5000\)/)
  assert.doesNotMatch(src, /setInterval\(tick, 4000\)/)
  assert.match(src, /document\.visibilityState !== 'visible'\) \{ stop\(\); return \}/)
})
