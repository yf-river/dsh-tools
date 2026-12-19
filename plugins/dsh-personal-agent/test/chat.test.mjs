import { test } from 'node:test'
import assert from 'node:assert/strict'
import { projectEvents, projectStream } from '../lib/chat.mjs'

test('projects user and assistant messages with tool steps and usage', () => {
  const events = [
    { type: 'user/message', seq: 1, time: 1000, data: { content: [{ type: 'text', text: 'hi' }], source: { kind: 'user' } } },
    { type: 'turn/start', seq: 2, time: 1001, data: { turn: 1 } },
    { type: 'user/message', seq: 3, time: 1002, data: { content: [{ type: 'text', text: 'ctx' }], source: { kind: 'runtime-context' } } },
    { type: 'assistant/message', seq: 4, time: 1100, data: { message: { content: [{ type: 'text', text: '好的' }, { type: 'tool-call', id: 'c1', name: 'task_list', arguments: '{}' }], source: { kind: 'model', provider: 'p', model: 'm' } }, usage: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 2, totalTokens: 15 } } },
    { type: 'tool/call', seq: 5, time: 1101, data: { callId: 'c1', name: 'task_list', arguments: '{}' } },
    { type: 'tool/result', seq: 6, time: 1200, data: { message: { toolCallId: 'c1', content: [{ type: 'text', text: 'ok' }], isError: false } } },
    { type: 'turn/end', seq: 7, time: 1300, data: { turn: 1, reason: { kind: 'completed' } } },
  ]
  const out = projectEvents(events)
  assert.equal(out.messages.length, 2)
  assert.equal(out.messages[0].role, 'user')
  assert.equal(out.messages[0].text, 'hi')
  assert.equal(out.messages[1].role, 'bot')
  assert.equal(out.messages[1].text, '好的')
  assert.equal(out.messages[1].steps.length, 1)
  assert.equal(out.messages[1].steps[0].name, 'task_list')
  assert.equal(out.messages[1].steps[0].done, true)
  assert.equal(out.messages[1].meta.usage.inputTokens, 10)
  assert.equal(out.running, false)
  assert.equal(out.usage.inputTokens, 10)
  assert.equal(out.lastTurnAt, 1300)
})

test('filters runtime context and keeps cancelled/error state', () => {
  const events = [
    { type: 'user/message', seq: 1, time: 10, data: { content: [{ type: 'text', text: '<openviking-context>x</openviking-context>' }], source: { kind: 'plugin:openviking-memory', plugin: 'openviking-memory', form: 'instructions' } } },
    { type: 'user/message', seq: 2, time: 11, data: { content: [{ type: 'text', text: '看看' }], source: { kind: 'user' } } },
    { type: 'turn/start', seq: 3, time: 12, data: { turn: 2 } },
    { type: 'turn/end', seq: 4, time: 20, data: { turn: 2, reason: { kind: 'error', message: 'boom' } } },
    { type: 'user/message', seq: 5, time: 30, data: { content: [{ type: 'text', text: '再来' }], source: { kind: 'user' } } },
  ]
  const out = projectEvents(events)
  assert.deepEqual(out.messages.map(m => m.text), ['看看', '再来'])
  assert.equal(out.running, true)
  assert.equal(out.messages[0].notice, 'boom')
})

test('projectStream accumulates live text chunks', () => {
  const chunks = [
    { type: 'chunk', chunk: { type: 'block-start', index: 0, blockType: 'text' } },
    { type: 'text-chunks', texts: ['你', '好'], index: 0 },
    { type: 'chunk', chunk: { type: 'block-end', index: 0, block: { type: 'text', text: '你好' } } },
  ]
  assert.equal(projectStream(chunks), '你好')
  assert.equal(projectStream([{ type: 'chunk', chunk: { type: 'block-end', index: 0, block: { type: 'text', text: '完成' } } }]), '完成')
})
