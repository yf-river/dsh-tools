import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { stripHistoricalReasoning } from '../src/reasoning.js'
import { truncateContent, compressSdkDocs, dedupeSdkOutputTypes, textLength } from '../src/content.js'
import { apply, resolveConfig, DEFAULT_TRUNCATE_EXCLUDE, BUDGET_RULES } from '../src/index.js'

function assistant(content, extra = {}) { return { role: 'assistant', content, ...extra } }
const reasoning = { type: 'reasoning', text: 'secret plan' }
const text = { type: 'text', text: 'visible' }

function makeCtx(extra = {}) {
  const handlers = {}
  const ctx = {
    llm: { prepareCall: async () => ({}), stream: async () => ({}) },
    on(event, handler) { (handlers[event] ??= []).push(handler) },
    effect() {},
    logger: { debug() {}, warn() {} },
    get(name) { return extra[name] },
    ...extra,
  }
  return { ctx, handlers }
}

test('stripHistoricalReasoning drops reasoning blocks and aligns replay state', () => {
  const message = assistant([reasoning, text], { source: { kind: 'model', provider: 'p', model: 'm', replayState: { response: {}, blocks: [{ type: 'reasoning' }, { type: 'text' }] } } })
  const result = stripHistoricalReasoning([{ role: 'user', content: [{ type: 'text', text: 'hi' }] }, message])
  assert.equal(result.strippedBlocks, 1)
  assert.equal(result.messages[1].content.length, 1)
  assert.equal(result.messages[1].source.replayState.blocks.length, 1)
  assert.equal(result.messages[1].source.replayState.blocks[0].type, 'text')
})

test('stripHistoricalReasoning leaves messages without reasoning untouched', () => {
  const input = [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }, assistant([text])]
  const result = stripHistoricalReasoning(input)
  assert.equal(result.messages, input)
  assert.equal(result.strippedBlocks, 0)
})

test('stripHistoricalReasoning keeps signed or redacted reasoning blocks', () => {
  const signed = { type: 'reasoning', text: 'signed', signature: 'sig-1' }
  const message = assistant([signed, text], { source: { kind: 'model', provider: 'p', model: 'm', replayState: { response: {}, blocks: [{ type: 'reasoning', thinkingSignature: 'sig-1' }, { type: 'text' }] } } })
  const result = stripHistoricalReasoning([message])
  assert.equal(result.strippedBlocks, 0)
  assert.equal(result.messages[0].content.length, 2)
  const replayRedacted = assistant([reasoning, text], { source: { kind: 'model', provider: 'p', model: 'm', replayState: { response: {}, blocks: [{ type: 'reasoning', redacted: true }, { type: 'text' }] } } })
  assert.equal(stripHistoricalReasoning([replayRedacted]).strippedBlocks, 0)
})

test('truncateContent keeps head and tail and reports a notice', () => {
  const blocks = [{ type: 'text', text: 'a'.repeat(400) }]
  const notice = (omitted) => '\n[omitted ' + omitted + ' chars]\n'
  assert.equal(truncateContent(blocks, { maxChars: 500, headChars: 100, tailChars: 50, notice }), null)
  const out = truncateContent(blocks, { maxChars: 120, headChars: 60, tailChars: 40, notice })
  assert.ok(out !== null)
  assert.ok(out[0].text.includes('omitted'))
  assert.ok(textLength(out) <= 120)
  assert.equal(out[0].text.startsWith('a'.repeat(60)), true)
})

test('truncateContent preserves non-text blocks and multiple text blocks', () => {
  const image = { type: 'image', url: 'x' }
  const notice = () => '\n[omitted]\n'
  const out = truncateContent([{ type: 'text', text: 'a'.repeat(200) }, image, { type: 'text', text: 'b'.repeat(200) }], { maxChars: 140, headChars: 60, tailChars: 40, notice })
  assert.ok(out !== null)
  assert.equal(out.some(block => block.type === 'image'), true)
  assert.ok(textLength(out) <= 140)
})

test('truncateContent falls back to a bare marker when the notice does not fit', () => {
  const out = truncateContent([{ type: 'text', text: 'x'.repeat(9000) }], { maxChars: 200, headChars: 100, tailChars: 40, notice: () => 'y'.repeat(500) })
  assert.ok(out !== null)
  assert.ok(textLength(out) <= 200)
  assert.ok(out[0].text.includes('[omitted]'))
})

test('compressSdkDocs shortens JSDoc but keeps declarations', () => {
  const sdk = '/** ' + 'long prose '.repeat(50) + '*/\ninterface X { a: string }'
  const result = compressSdkDocs(sdk, 40)
  assert.equal(result.changed, 1)
  assert.ok(result.text.length < sdk.length)
  assert.ok(result.text.includes('interface X { a: string }'))
})

test('compressSdkDocs leaves short docs unchanged', () => {
  const sdk = '/** short */\ninterface X { a: string }'
  assert.equal(compressSdkDocs(sdk, 180).changed, 0)
})


const sharedOutput = [
  '{',
  '    id: string;',
  '    revision: number;',
  '    objective: string;',
  '    phase: "active" | "paused" | "blocked" | "complete";',
  '}',
].join('\n')

function sdkWithShared(count) {
  const members = Array.from({ length: count }, (_, index) => '  tool' + index + ': ' + sharedOutput + ';')
  return [
    '## Writing code for run_code',
    '',
    'type JsonValue = null | string',
    '',
    'interface ToolArgsMap {',
    '  tool0: { x: string };',
    '}',
    '',
    'interface ToolOutputMap {',
    ...members,
    '  plain: string;',
    '}',
    '',
    'type ToolName = keyof ToolOutputMap',
    '',
    'declare const tools: { [K in ToolName]: () => Promise<ToolOutputMap[K]>; }',
  ].join('\n')
}

test('dedupeSdkOutputTypes hoists a repeated output type into one named alias', () => {
  const sdk = sdkWithShared(3)
  const result = dedupeSdkOutputTypes(sdk)
  assert.equal(result.changed, 3)
  assert.ok(result.text.length < sdk.length)
  assert.equal((result.text.match(/type SdkShared1 = /g) ?? []).length, 1)
  assert.equal((result.text.match(/tool\d: SdkShared1;/g) ?? []).length, 3)
  assert.equal(result.text.includes(sharedOutput + ';\n  tool1'), false)
  assert.ok(result.text.includes('  plain: string;'))
  assert.ok(result.text.startsWith('## Writing code for run_code'))
  assert.ok(result.text.endsWith('declare const tools: { [K in ToolName]: () => Promise<ToolOutputMap[K]>; }'))
})

test('dedupeSdkOutputTypes is deterministic and idempotent', () => {
  const sdk = sdkWithShared(4)
  const first = dedupeSdkOutputTypes(sdk)
  assert.equal(dedupeSdkOutputTypes(sdk).text, first.text)
  assert.equal(dedupeSdkOutputTypes(first.text).text, first.text)
  assert.equal(dedupeSdkOutputTypes(first.text).changed, 0)
})

test('dedupeSdkOutputTypes handles several distinct repeated types', () => {
  const other = sharedOutput.replace('objective: string', 'summary: string')
  const sdk = sdkWithShared(3).replace('  plain: string;', '  tool3: ' + other + ';\n  tool4: ' + other + ';\n  tool5: ' + other + ';\n  plain: string;')
  const result = dedupeSdkOutputTypes(sdk)
  assert.equal(result.changed, 6)
  assert.ok(result.text.includes('type SdkShared1 = '))
  assert.ok(result.text.includes('type SdkShared2 = '))
  assert.equal((result.text.match(/SdkShared\d;/g) ?? []).length, 6)
})

test('dedupeSdkOutputTypes leaves unique types and unparsable text unchanged', () => {
  const unique = sdkWithShared(1)
  assert.equal(dedupeSdkOutputTypes(unique).text, unique)
  assert.equal(dedupeSdkOutputTypes(unique).changed, 0)
  const broken = sdkWithShared(3).replace('  plain: string;', '  broken: { unclosed;\n  plain: string;')
  assert.deepEqual(dedupeSdkOutputTypes(broken), { text: broken, changed: 0 })
  assert.equal(dedupeSdkOutputTypes('interface ToolOutputMap {\n  x: {\n    y: string;\n  };\n').text, 'interface ToolOutputMap {\n  x: {\n    y: string;\n  };\n')
  assert.equal(dedupeSdkOutputTypes(123).text, 123)
})

test('SDK hook applies dedupe and docs compression together', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'token-optimizer-'))
  const statsFile = join(dir, 'stats.jsonl')
  const sdk = '/** ' + 'long prose '.repeat(30) + '*/\n' + sdkWithShared(3)
  const { ctx, handlers } = makeCtx()
  apply(ctx, { stripHistoricalReasoning: false, toolResultMaxChars: 0, statsFile })
  const handler = handlers['system-prompt/assemble'][0]
  const sections = [{ name: 'tools:sdk', order: 5000, text: sdk }]
  const result = await handler({ sections }, {}, async () => ({ sections }))
  assert.ok(result.sections[0].text.includes('type SdkShared1 = '))
  assert.equal((result.sections[0].text.match(/SdkShared1;/g) ?? []).length, 3)
  assert.ok(result.sections[0].text.length < sdk.length)
  const rows = readFileSync(statsFile, 'utf8').trim().split('\n').map(line => JSON.parse(line))
  const row = rows.find(entry => entry.phase === 'ptc-sdk')
  assert.equal(row.sharedTypes, 3)
  assert.ok(row.changedDocs > 0)
  assert.ok(row.removedChars > 0)
})

test('resolveConfig defaults are the recommended profile', () => {
  const config = resolveConfig({})
  assert.equal(config.configName, 'default')
  assert.equal(config.enabled, true)
  assert.equal(config.stripHistoricalReasoning, true)
  assert.equal(config.toolResultMaxChars, 8000)
  assert.equal(config.toolResultHeadChars, 4000)
  assert.equal(config.toolResultTailChars, 1200)
  assert.deepEqual(config.toolResultExcludeTools, DEFAULT_TRUNCATE_EXCLUDE)
  assert.equal(config.compressPtcSdkDocs, true)
  assert.equal(config.ptcSdkDocMaxChars, 160)
  assert.equal(config.cacheTelemetry, true)
  assert.equal(config.outputBudgetRules, true)
})

test('resolveConfig ignores removed keys without failing', () => {
  const config = resolveConfig({ denyTools: ['workflow'], keepRecentReasoning: 2, reasoningSkipProviders: ['p'], dropPromptSectionsForDeniedTools: true, maskOldToolResults: true, maskBlockSize: 1 })
  for (const key of ['denyTools', 'keepRecentReasoning', 'reasoningSkipProviders', 'dropPromptSectionsForDeniedTools', 'maskOldToolResults', 'maskBlockSize']) {
    assert.equal(key in config, false)
  }
  assert.equal(config.toolResultMaxChars, 8000)
})

test('apply() no longer registers tool restriction handlers', () => {
  const { ctx, handlers } = makeCtx()
  apply(ctx, { stripHistoricalReasoning: false, toolResultMaxChars: 0, denyTools: ['workflow'] })
  assert.equal(handlers['agent/created'], undefined)
  assert.equal(handlers['tools/change'], undefined)
})

test('tool-result truncation saves the full text to the spill store and points the model at it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'token-optimizer-'))
  const statsFile = join(dir, 'stats.jsonl')
  const full = 'x'.repeat(500)
  let spilled
  const { ctx, handlers } = makeCtx({
    spillStore: {
      saveText: async (input) => {
        spilled = input
        return { locator: '/spill/bash.txt', bytes: 500, retrievalHint: 'grepping helps' }
      },
    },
  })
  apply(ctx, { stripHistoricalReasoning: false, toolResultMaxChars: 200, toolResultHeadChars: 80, toolResultTailChars: 40, statsFile })
  const handler = handlers['tools/post-execute'][0]
  const out = await handler({ name: 'bash', callId: 'c1', agent: { session: { id: 's1' } } }, { content: [{ type: 'text', text: full }] }, async () => ({ kind: 'accept' }))
  assert.equal(spilled.owner.sessionId, 's1')
  assert.equal(spilled.source.toolName, 'bash')
  assert.equal(spilled.source.callId, 'c1')
  assert.equal(spilled.content, full)
  assert.equal(out.content[0].text.includes('/spill/bash.txt'), true)
  assert.equal(out.content[0].text.includes('grepping helps'), true)
  assert.equal(out.content[0].text.includes('omitted'), true)
  assert.ok(textLength(out.content) <= 200)
  const rows = readFileSync(statsFile, 'utf8').trim().split('\n').map(line => JSON.parse(line))
  assert.equal(rows[0].phase, 'post-execute')
  assert.equal(rows[0].spilled, true)
  assert.equal(rows[0].tool, 'bash')
})

test('tool-result truncation degrades to plain truncation when spill fails or is missing', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'token-optimizer-'))
  const statsFile = join(dir, 'stats.jsonl')
  const { ctx, handlers } = makeCtx({
    spillStore: { saveText: async () => { throw new Error('ENOSPC') } },
  })
  apply(ctx, { stripHistoricalReasoning: false, toolResultMaxChars: 200, toolResultHeadChars: 80, toolResultTailChars: 40, statsFile })
  const handler = handlers['tools/post-execute'][0]
  const out = await handler({ name: 'bash', callId: 'c1', agent: { session: { id: 's1' } } }, { content: [{ type: 'text', text: 'x'.repeat(500) }] }, async () => ({ kind: 'accept' }))
  assert.ok(out.content[0].text.includes('omitted'))
  assert.ok(out.content[0].text.includes('narrower command'))
  assert.ok(textLength(out.content) <= 200)
  const rows = readFileSync(statsFile, 'utf8').trim().split('\n').map(line => JSON.parse(line))
  assert.equal(rows[0].spilled, false)

  const { ctx: ctx2, handlers: handlers2 } = makeCtx()
  apply(ctx2, { stripHistoricalReasoning: false, toolResultMaxChars: 100, toolResultHeadChars: 60, toolResultTailChars: 20 })
  const out2 = await handlers2['tools/post-execute'][0]({ name: 'bash', callId: 'c2', agent: { session: { id: 's1' } } }, { content: [{ type: 'text', text: 'x'.repeat(500) }] }, async () => ({ kind: 'accept' }))
  assert.ok(out2.content[0].text.includes('omitted'))
})

test('tool-result truncation excludes read by default, accepts custom exclusions and skips small results', async () => {
  const { ctx, handlers } = makeCtx({ spillStore: { saveText: async () => { throw new Error('should not be called') } } })
  apply(ctx, { stripHistoricalReasoning: false, toolResultMaxChars: 100, toolResultHeadChars: 60, toolResultTailChars: 20 })
  const handler = handlers['tools/post-execute'][0]
  const delegate = async () => ({ kind: 'accept' })
  assert.deepEqual(await handler({ name: 'read' }, { content: [{ type: 'text', text: 'x'.repeat(500) }] }, delegate), { kind: 'accept' })
  assert.deepEqual(await handler({ name: 'bash' }, { content: [{ type: 'text', text: 'x'.repeat(50) }] }, delegate), { kind: 'accept' })
  assert.deepEqual(await handler({ name: 'bash' }, { content: [{ type: 'image', url: 'x' }] }, delegate), { kind: 'accept' })
  const { ctx: ctx2, handlers: handlers2 } = makeCtx()
  apply(ctx2, { stripHistoricalReasoning: false, toolResultMaxChars: 100, toolResultHeadChars: 60, toolResultTailChars: 20, toolResultExcludeTools: ['bash'] })
  assert.deepEqual(await handlers2['tools/post-execute'][0]({ name: 'bash' }, { content: [{ type: 'text', text: 'x'.repeat(500) }] }, delegate), { kind: 'accept' })
})

test('apply() writes request stats and usage stats and never masks tool results', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'token-optimizer-'))
  const statsFile = join(dir, 'stats.jsonl')
  const handlers = {}
  let seenRequest
  const ctx = {
    llm: {
      prepareCall: async () => ({ config: {}, stream: (request) => (async function* () {
        seenRequest = request
        yield { type: 'text-delta', index: 0, text: 'ok' }
        yield { type: 'usage', usage: { inputTokens: 100, outputTokens: 20, cacheReadTokens: 700, cacheWriteTokens: 30 } }
      })() }),
      stream: () => (async function* () {})(),
    },
    on(event, handler) { (handlers[event] ??= []).push(handler) },
    effect() {}, logger: { debug() {}, warn() {} },
  }
  apply(ctx, { configName: 'test-ptc', stripHistoricalReasoning: true, maskOldToolResults: true, maskBlockSize: 1, maskKeepBlocks: 0, toolResultMaxChars: 0, statsFile })
  const prepared = await ctx.llm.prepareCall({ provider: 'p', model: 'm', messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }] }, undefined)
  const messages = []
  for (let index = 0; index < 4; index += 1) {
    messages.push({ role: 'assistant', content: [{ type: 'tool-call', id: 'c' + index, name: 'bash', arguments: '{}' }] })
    messages.push({ role: 'tool', toolCallId: 'c' + index, source: { kind: 'tool', callId: 'c' + index }, content: [{ type: 'text', text: 'x'.repeat(3000) }] })
  }
  messages.push(assistant([reasoning, text], { source: { kind: 'model', provider: 'p', model: 'm', replayState: { response: {}, blocks: [{ type: 'reasoning' }, { type: 'text' }] } } }))
  const chunks = []
  for await (const chunk of prepared.stream({ provider: 'p', model: 'm', messages, sessionId: 's1' })) chunks.push(chunk)
  assert.equal(chunks.length, 2)
  const toolMessages = seenRequest.messages.filter(message => message.role === 'tool')
  assert.equal(toolMessages.length, 4)
  assert.equal(toolMessages.every(message => message.content[0].text.length === 3000), true)
  const rows = readFileSync(statsFile, 'utf8').trim().split('\n').map(line => JSON.parse(line))
  const preparedRow = rows.find(row => row.phase === 'prepared')
  const usageRow = rows.find(row => row.phase === 'usage')
  assert.equal(preparedRow.config, 'test-ptc')
  assert.equal('maskedResults' in preparedRow, false)
  assert.equal(preparedRow.reasoningBlocks, 1)
  assert.ok(preparedRow.charsAfter < preparedRow.charsBefore)
  assert.equal(usageRow.config, 'test-ptc')
  assert.equal(usageRow.inputTokens, 100)
  assert.equal(usageRow.cacheReadTokens, 700)
})

test('cacheTelemetry reports stable prefix reuse and flags a changed head as cacheBreak', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'token-optimizer-'))
  const statsFile = join(dir, 'stats.jsonl')
  let reply
  const ctx = {
    llm: {
      prepareCall: async () => ({ config: {}, stream: (request) => (async function* () {
        reply = request
        yield { type: 'usage', usage: { inputTokens: 50, outputTokens: 5, cacheReadTokens: 950, cacheWriteTokens: 0 } }
      })() }),
      stream: () => (async function* () {})(),
    },
    on() {}, effect() {}, logger: { debug() {}, warn() {} },
  }
  apply(ctx, { stripHistoricalReasoning: false, toolResultMaxChars: 0, statsFile })
  const prepared = await ctx.llm.prepareCall({ provider: 'p', model: 'm', messages: [] }, undefined)
  const base = [{ role: 'system', content: [{ type: 'text', text: 'sys' }] }, { role: 'user', content: [{ type: 'text', text: 'q1' }] }]
  for await (const _ of prepared.stream({ provider: 'p', model: 'm', messages: base, sessionId: 's1' })) { /* drain */ }
  for await (const _ of prepared.stream({ provider: 'p', model: 'm', messages: [...base, { role: 'assistant', content: [{ type: 'text', text: 'a1' }] }], sessionId: 's1' })) { /* drain */ }
  for await (const _ of prepared.stream({ provider: 'p', model: 'm', messages: [{ role: 'system', content: [{ type: 'text', text: 'sys-changed' }] }, { role: 'user', content: [{ type: 'text', text: 'q1' }] }], sessionId: 's1' })) { /* drain */ }
  const rows = readFileSync(statsFile, 'utf8').trim().split('\n').map(line => JSON.parse(line))
  const preparedRows = rows.filter(row => row.phase === 'prepared')
  assert.equal(preparedRows[0].firstRequest, true)
  assert.equal(preparedRows[1].headStable, true)
  assert.equal(preparedRows[1].prefixReuseRatio, 1)
  assert.equal(preparedRows[1].cacheBreak, false)
  assert.equal(preparedRows[2].headStable, false)
  assert.equal(preparedRows[2].cacheBreak, true)
  const usageRows = rows.filter(row => row.phase === 'usage')
  assert.equal(usageRows[0].hitRate, 0.95)
  assert.ok(reply !== undefined)
})

test('outputBudgetRules appends one stable section to the assembled prompt', async () => {
  const { ctx, handlers } = makeCtx()
  apply(ctx, { stripHistoricalReasoning: false, toolResultMaxChars: 0, compressPtcSdkDocs: false })
  const handler = handlers['system-prompt/assemble'][0]
  const result = await handler({ sections: [{ name: 'deployment:persona-suffix', order: 10200, text: 'existing' }] }, {}, async () => ({ sections: [{ name: 'deployment:persona-suffix', order: 10200, text: 'existing' }] }))
  const added = result.sections.filter(section => section.name === 'optimizer:budget-rules')
  assert.equal(added.length, 1)
  assert.equal(added[0].text, BUDGET_RULES)
  assert.equal(added[0].order, 10100)
  assert.equal(added[0].interpolate, false)
  const again = await handler({}, {}, async () => result)
  assert.equal(again.sections.filter(section => section.name === 'optimizer:budget-rules').length, 1)
})
