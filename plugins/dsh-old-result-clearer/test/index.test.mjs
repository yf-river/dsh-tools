import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { CLEARED_MESSAGE, OldResultClearer, OldResultClearerCore } from '../index.js'

/**
 * 构造最小 session double：只实现 clearer 实际使用的 API。
 *
 * @param {object[]} events - 按顺序的事件数组（序号从 1 开始）。
 * @returns {object} session double。
 */
function createSession(events) {
  const log = new Map(events.map((event, index) => [index + 1, event]))
  const appended = []
  let nextSeq = log.size + 1
  return {
    surface: { nodes: [...log.keys()] },
    eventAt(seq) {
      return log.get(seq)
    },
    deriveEventMessage(event) {
      return event.message ?? null
    },
    append(type, data, options) {
      appended.push({ type, data, options })
      const seq = nextSeq
      nextSeq += 1
      return { seq }
    },
    appended,
  }
}

/** 构造一对 tool/call + tool/result 事件。 */
function pair(callId, toolName, text) {
  return [
    { type: 'tool/call', data: { callId, name: toolName, arguments: '{}' } },
    {
      type: 'tool/result',
      data: { message: { role: 'tool', source: { kind: 'tool', callId }, content: [{ type: 'text', text }] } },
      message: { role: 'tool', source: { kind: 'tool', callId }, content: [{ type: 'text', text }] },
    },
  ]
}

/** 构造只带 tool/result 的事件。 */
function resultOnly(callId, text) {
  return {
    type: 'tool/result',
    data: { message: { role: 'tool', source: { kind: 'tool', callId }, content: [{ type: 'text', text }] } },
    message: { role: 'tool', source: { kind: 'tool', callId }, content: [{ type: 'text', text }] },
  }
}

/** 构造带固定 tokenMeter 的内核。 */
function createCore(config = {}) {
  return new OldResultClearerCore({ tokenMeter: { estimateMessage: () => 100 } }, config)
}

describe('常量', () => {
  it('占位文本与上游逐字一致', () => {
    assert.equal(CLEARED_MESSAGE, '[Old tool result content cleared]')
  })
})

describe('isClearable', () => {
  it('默认列表覆盖上游 COMPACTABLE_TOOLS', () => {
    const core = createCore()
    for (const tool of ['read', 'bash', 'grep', 'glob', 'web_search', 'web_fetch', 'edit', 'write']) {
      assert.equal(core.isClearable(tool), true, `${tool} 应可清理`)
    }
  })

  it('未列入的工具不可清理', () => {
    const core = createCore()
    assert.equal(core.isClearable('subagent'), false)
    assert.equal(core.isClearable('todo_write'), false)
  })

  it('支持自定义列表', () => {
    const core = createCore({ clearableTools: ['bash'] })
    assert.equal(core.isClearable('bash'), true)
    assert.equal(core.isClearable('read'), false)
  })
})

describe('pruneSession 核心行为', () => {
  it('不超过 keepRecent 时一条都不清', () => {
    const core = createCore({ keepRecent: 5 })
    const session = createSession([...pair('c1', 'bash', 'a'.repeat(200)), ...pair('c2', 'bash', 'b'.repeat(200))])
    const outcome = core.pruneSession(session)
    assert.equal(outcome.cleared.length, 0)
    assert.equal(session.appended.length, 0)
  })

  it('超出后清理最旧的，保留最近 keepRecent 条', () => {
    const core = createCore({ keepRecent: 2 })
    const session = createSession([
      ...pair('c1', 'bash', 'one'.repeat(50)),
      ...pair('c2', 'bash', 'two'.repeat(50)),
      ...pair('c3', 'bash', 'three'.repeat(50)),
      ...pair('c4', 'bash', 'four'.repeat(50)),
    ])
    const outcome = core.pruneSession(session)
    assert.equal(outcome.cleared.length, 2)
    // 保留的是最后两条（c3 / c4 的 result），清理的是 c1 / c2。
    assert.deepEqual(outcome.cleared.map((entry) => entry.callId), ['c1', 'c2'])
  })

  it('清理后写入固定占位文本', () => {
    const core = createCore({ keepRecent: 1 })
    const session = createSession([...pair('c1', 'bash', 'old output'.repeat(30)), ...pair('c2', 'bash', 'new output'.repeat(30))])
    core.pruneSession(session)
    const replacement = session.appended.find((entry) => entry.type === 'tool/result')
    assert.equal(replacement.data.message.content[0].text, CLEARED_MESSAGE)
  })

  it('keepRecent 为 0 时下限抬到 1（上游注释的行为）', () => {
    const core = createCore({ keepRecent: 0 })
    const session = createSession([...pair('c1', 'bash', 'a'.repeat(200)), ...pair('c2', 'bash', 'b'.repeat(200))])
    const outcome = core.pruneSession(session)
    assert.equal(outcome.cleared.length, 1)
    assert.equal(outcome.cleared[0].callId, 'c1')
  })

  it('负数 keepRecent 同样抬到 1', () => {
    const core = createCore({ keepRecent: -5 })
    const session = createSession([...pair('c1', 'bash', 'a'.repeat(200)), ...pair('c2', 'bash', 'b'.repeat(200))])
    assert.equal(core.pruneSession(session).cleared.length, 1)
  })

  it('不可清理的工具永不被动', () => {
    const core = createCore({ keepRecent: 1 })
    const session = createSession([
      ...pair('c1', 'subagent', 'keep me'),
      ...pair('c2', 'bash', 'a'.repeat(200)),
      ...pair('c3', 'bash', 'b'.repeat(200)),
    ])
    const outcome = core.pruneSession(session)
    assert.deepEqual(outcome.cleared.map((entry) => entry.callId), ['c2'])
    assert.equal(outcome.cleared.some((entry) => entry.callId === 'c1'), false)
  })

  it('已是占位文本的跳过，避免重复清理', () => {
    const core = createCore({ keepRecent: 1 })
    const session = createSession([
      ...pair('c1', 'bash', CLEARED_MESSAGE),
      ...pair('c2', 'bash', 'a'.repeat(200)),
      ...pair('c3', 'bash', 'b'.repeat(200)),
    ])
    const outcome = core.pruneSession(session)
    assert.equal(outcome.cleared.some((entry) => entry.callId === 'c1'), false)
  })

  it('没有对应 call 的结果跳过', () => {
    const core = createCore({ keepRecent: 1 })
    const session = createSession([resultOnly('c9', 'orphan'), ...pair('c1', 'bash', 'a'.repeat(200))])
    assert.equal(core.pruneSession(session).cleared.length, 0)
  })

  it('deriveEventMessage 返回 null 时跳过', () => {
    const core = createCore({ keepRecent: 0 })
    const session = createSession([
      { type: 'tool/call', data: { callId: 'c1', name: 'bash', arguments: '{}' } },
      { type: 'tool/result', data: {}, message: null },
      ...pair('c2', 'bash', 'a'.repeat(200)),
    ])
    assert.equal(core.pruneSession(session).cleared.length, 0)
  })

  it('enabled 为 false 时完全不动', () => {
    const core = createCore({ enabled: false, keepRecent: 0 })
    const session = createSession([...pair('c1', 'bash', 'a'.repeat(200)), ...pair('c2', 'bash', 'b'.repeat(200))])
    const outcome = core.pruneSession(session)
    assert.deepEqual(outcome, { cleared: [], charsRemoved: 0 })
    assert.equal(session.appended.length, 0)
  })
})

describe('会话事件契约', () => {
  it('每条清理先写 compaction/prune 影子计价事件', () => {
    const core = createCore({ keepRecent: 1 })
    const session = createSession([...pair('c1', 'bash', 'a'.repeat(200)), ...pair('c2', 'bash', 'b'.repeat(200))])
    core.pruneSession(session)
    const pruneEvent = session.appended[0]
    assert.equal(pruneEvent.type, 'compaction/prune')
    assert.deepEqual(pruneEvent.data.shadowedSeqs, [2])
    assert.deepEqual(pruneEvent.data.shadowedRange, { start: 2, end: 2 })
    assert.equal(pruneEvent.data.shadowedTokenCount, 100)
  })

  it('替换事件用 surfaceOp replace 指向原序号', () => {
    const core = createCore({ keepRecent: 1 })
    const session = createSession([...pair('c1', 'bash', 'a'.repeat(200)), ...pair('c2', 'bash', 'b'.repeat(200))])
    core.pruneSession(session)
    const replacement = session.appended[1]
    assert.equal(replacement.type, 'tool/result')
    assert.deepEqual(replacement.options.surfaceOp, { op: 'replace', startSeq: 2, endSeq: 2 })
    assert.deepEqual(replacement.options.sourceEventSeqs, [2])
  })

  it('事件顺序为 prune 后 result，且成对出现', () => {
    const core = createCore({ keepRecent: 1 })
    const session = createSession([
      ...pair('c1', 'bash', 'a'.repeat(200)),
      ...pair('c2', 'bash', 'b'.repeat(200)),
      ...pair('c3', 'bash', 'c'.repeat(200)),
    ])
    core.pruneSession(session)
    assert.deepEqual(
      session.appended.map((entry) => entry.type),
      ['compaction/prune', 'tool/result', 'compaction/prune', 'tool/result'],
    )
  })

  it('保留的 tool/result 数据其余字段不变', () => {
    const core = createCore({ keepRecent: 1 })
    const session = createSession([...pair('c1', 'bash', 'a'.repeat(200)), ...pair('c2', 'bash', 'b'.repeat(200))])
    core.pruneSession(session)
    const replacement = session.appended[1]
    assert.equal(replacement.data.message.source.callId, 'c1')
    assert.equal(replacement.data.message.role, 'tool')
  })

  it('非文本块原样保留', () => {
    const core = createCore({ keepRecent: 0 })
    const image = { type: 'image', attachment: 'a.png' }
    const session = createSession([
      { type: 'tool/call', data: { callId: 'c1', name: 'read', arguments: '{}' } },
      {
        type: 'tool/result',
        data: { message: { role: 'tool', source: { kind: 'tool', callId: 'c1' }, content: [{ type: 'text', text: 'body'.repeat(100) }, image] } },
        message: { role: 'tool', source: { kind: 'tool', callId: 'c1' }, content: [{ type: 'text', text: 'body'.repeat(100) }, image] },
      },
      ...pair('c2', 'bash', 'a'.repeat(200)),
    ])
    core.pruneSession(session)
    const replacement = session.appended.find((entry) => entry.type === 'tool/result')
    assert.deepEqual(replacement.data.message.content[1], image)
    assert.equal(replacement.data.message.content[0].text, CLEARED_MESSAGE)
  })

  it('charsRemoved 等于清理掉的正文字符数', () => {
    const core = createCore({ keepRecent: 1 })
    const session = createSession([...pair('c1', 'bash', 'x'.repeat(1000)), ...pair('c2', 'bash', 'b'.repeat(200))])
    const outcome = core.pruneSession(session)
    assert.equal(outcome.cleared[0].charsBefore, 1000)
    assert.equal(outcome.cleared[0].charsAfter, CLEARED_MESSAGE.length)
    assert.equal(outcome.charsRemoved, 1000 - CLEARED_MESSAGE.length)
  })
})

describe('Cordis 服务包装', () => {
  it('注册到 toolResultPruner 服务名并转发', () => {
    const registered = []
    const fakeCtx = {
      tokenMeter: { estimateMessage: () => 1 },
      reflect: {
        provide(name) {
          registered.push(name)
        },
      },
      logger: { info() {} },
    }
    const service = new OldResultClearer(fakeCtx, { keepRecent: 1 })
    assert.deepEqual(registered, ['toolResultPruner'])
    assert.equal(service.config.keepRecent, 1)
    const session = createSession([...pair('c1', 'bash', 'a'.repeat(200)), ...pair('c2', 'bash', 'b'.repeat(200))])
    assert.equal(service.pruneSession(session).cleared.length, 1)
  })
})

describe('消息冻结（与官方 pruner 一致）', () => {
  it('替换后的消息被冻结，不可就地修改', () => {
    const core = createCore({ keepRecent: 1 })
    const session = createSession([...pair('c1', 'bash', 'a'.repeat(200)), ...pair('c2', 'bash', 'b'.repeat(200))])
    core.pruneSession(session)
    const replacement = session.appended.find((entry) => entry.type === 'tool/result')
    assert.throws(() => {
      'use strict'
      replacement.data.message.content[0].text = 'mutated'
    })
  })

  it('冻结的是深拷贝，不改动原事件数据', () => {
    const core = createCore({ keepRecent: 1 })
    const session = createSession([...pair('c1', 'bash', 'original'.repeat(50)), ...pair('c2', 'bash', 'b'.repeat(200))])
    core.pruneSession(session)
    const replacement = session.appended.find((entry) => entry.type === 'tool/result')
    assert.notEqual(replacement.data.message, session.eventAt(2).message)
    assert.equal(session.eventAt(2).message.content[0].text, 'original'.repeat(50))
  })
})

describe('体积守卫', () => {
  it('正文短于占位文本时不清理（避免反而变大）', () => {
    const core = createCore({ keepRecent: 1 })
    const session = createSession([...pair('c1', 'bash', 'ok'), ...pair('c2', 'bash', 'b')])
    const outcome = core.pruneSession(session)
    assert.equal(outcome.cleared.length, 0)
    assert.equal(outcome.charsRemoved, 0)
  })

  it('正文恰好等于占位长度时也不清理', () => {
    const core = createCore({ keepRecent: 1 })
    const session = createSession([...pair('c1', 'bash', 'x'.repeat(CLEARED_MESSAGE.length)), ...pair('c2', 'bash', 'b')])
    assert.equal(core.pruneSession(session).cleared.length, 0)
  })

  it('正文比占位长一个字以上时才清理', () => {
    const core = createCore({ keepRecent: 1 })
    const session = createSession([...pair('c1', 'bash', 'x'.repeat(CLEARED_MESSAGE.length + 1)), ...pair('c2', 'bash', 'b')])
    assert.equal(core.pruneSession(session).cleared.length, 1)
  })

  it('守卫不影响长结果', () => {
    const core = createCore({ keepRecent: 1 })
    const session = createSession([...pair('c1', 'bash', 'y'.repeat(5000)), ...pair('c2', 'bash', 'b')])
    const outcome = core.pruneSession(session)
    assert.equal(outcome.cleared.length, 1)
    assert.ok(outcome.charsRemoved > 0)
  })
})
