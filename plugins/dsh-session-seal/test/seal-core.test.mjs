import test from 'node:test'
import assert from 'node:assert/strict'

import { buildSealSeed, currentAgentPreset } from '../seal-core.js'

/** A minimal valid surface: system prompt, one turn, and a compaction checkpoint. */
function surface({ preset } = {}) {
  const events = [
    { seq: 0, type: 'system/message', surfaceOp: 'append', data: { message: { role: 'system', content: [{ type: 'text', text: 'sys' }] } } },
    { seq: 1, type: 'user/message', surfaceOp: 'append', data: { content: [{ type: 'text', text: 'first question' }] } },
    { seq: 2, type: 'assistant/message', surfaceOp: 'append', data: { message: { role: 'assistant', content: [{ type: 'text', text: 'answer' }] } } },
    { seq: 3, type: 'compaction/summary', data: { shadowedRange: { start: 1, end: 2 } } },
    { seq: 4, type: 'user/message', surfaceOp: { op: 'replace', startSeq: 1, endSeq: 2 }, data: { content: [{ type: 'text', text: 'summary' }] } },
  ]
  if (preset !== undefined) events.push({ seq: 5, type: 'agent-preset/selected', data: { agentPreset: preset } })
  return events
}

test('currentAgentPreset reads the newest selection, never the header', () => {
  assert.equal(currentAgentPreset(surface()), undefined)
  assert.equal(currentAgentPreset(surface({ preset: 'ptc' })), 'ptc')
  const switched = [
    { seq: 0, type: 'agent-preset/selected', data: { agentPreset: 'standard' } },
    { seq: 1, type: 'agent-preset/selected', data: { agentPreset: 'ptc' } },
  ]
  assert.equal(currentAgentPreset(switched), 'ptc')
})

test('a sealed volume carries the preset the source had switched to', () => {
  const sealed = buildSealSeed(surface({ preset: 'ptc' }), { now: 1 })
  const carried = sealed.events.filter(event => event.type === 'agent-preset/selected')
  assert.deepEqual(carried.map(event => event.data), [{ agentPreset: 'ptc' }])
})

test('a source that never selected a preset carries none', () => {
  const sealed = buildSealSeed(surface(), { now: 1 })
  assert.equal(sealed.events.some(event => event.type === 'agent-preset/selected'), false)
})

import { bareTitle, retiredTitle } from '../index.js'

test('retired titles carry the full local date and time', () => {
  const when = new Date(2026, 11, 18, 9, 5, 7).getTime()
  assert.equal(retiredTitle('季度复盘', when), '季度复盘 2026-12-18 09:05:07')
  assert.equal(retiredTitle('', when), '对话 2026-12-18 09:05:07')
})

test('bareTitle strips the new stamp and the older date-only stamps', () => {
  assert.equal(bareTitle('季度复盘 2026-12-18 09:05:07'), '季度复盘')
  assert.equal(bareTitle('季度复盘 2026-12-18 09:05'), '季度复盘')
  assert.equal(bareTitle('季度复盘 2026-12-18'), '季度复盘')
  assert.equal(bareTitle('季度复盘'), '季度复盘')
})

