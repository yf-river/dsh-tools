/**
 * L2：压缩期的旧工具结果清理。
 *
 * 一比一移植自 Claude Code 的 `microCompact`（`src/services/compact/microCompact.ts`，
 * 逆向源码 v2.1.76，commit d0a2351）。核心逻辑只有三步：
 *
 * 1. 按出现顺序收集"可清理工具"的工具调用 id；
 * 2. 保留最近 `keepRecent` 条（下限 1）；
 * 3. 其余替换成固定占位文本 `[Old tool result content cleared]`。
 *
 * 上游刻意不做内容判断——不分析错误、不识别文件路径、不区分命令类型。
 * 这里同样不做，因为任何启发式都会引入误删，而误删的代价高于多留几条。
 *
 * 时机：注册 `toolResultPruner` 服务，只在 `dsh-compaction-basic` 判定需要压缩时
 * 被调用。逐轮清理会打断缓存前缀（上游 time-based 路径也要先确认缓存已冷），
 * 本实现刻意不做。
 *
 * @module dsh-old-result-clearer
 */

import { Service } from '@deepseek-ai/cordis'
import { freezeMessage } from '@deepseek-ai/dsh-llm'
import z from '@deepseek-ai/schemastery'

export const name = 'old-result-clearer'
export const inject = ['tokenMeter']

/** 清理后写入的占位文本，与上游逐字一致。 */
export const CLEARED_MESSAGE = '[Old tool result content cleared]'

export const Config = z.object({
  /** 总开关；false 时服务仍注册但不清理任何内容。 */
  enabled: z.boolean().default(true),
  /** 保留最近多少条可清理结果，上游默认 5。 */
  keepRecent: z.number().default(5),
  /** 可清理的工具名；不在列表里的工具结果永不清理。 */
  clearableTools: z
    .array(z.string())
    .default(['read', 'bash', 'pwsh', 'shell', 'grep', 'glob', 'web_search', 'web_fetch', 'edit', 'write']),
})

/**
 * 取一段内容里所有文本块拼接后的文本。
 *
 * @param {readonly any[]} content - 内容块数组。
 * @returns {string} 拼接文本。
 */
function textOf(content) {
  const parts = []
  for (const block of content) {
    if (block !== null && typeof block === 'object' && block.type === 'text' && typeof block.text === 'string') {
      parts.push(block.text)
    }
  }
  return parts.join('\n')
}

/**
 * 清理逻辑内核。与 Cordis 服务解耦，便于直接测试。
 */
export class OldResultClearerCore {
  /**
   * @param {object} deps - 依赖。
   * @param {{ estimateMessage: (message: any) => number }} deps.tokenMeter - 估算器。
   * @param {object} [config] - 已校验配置。
   */
  constructor(deps, config = {}) {
    this.ctx = deps
    this.config = Config(config)
  }

  /**
   * 判断一条工具结果是否可清理。
   *
   * @param {string} toolName - 工具名。
   * @returns {boolean} 是否可清理。
   */
  isClearable(toolName) {
    return this.config.clearableTools.includes(toolName)
  }

  /**
   * 扫描当前 surface，把超出的旧工具结果替换成占位文本。
   *
   * @param {any} session - 待处理的会话。
   * @returns {{ cleared: any[], charsRemoved: number }} 清理明细。
   */
  pruneSession(session) {
    if (!this.config.enabled) return { cleared: [], charsRemoved: 0 }

    const events = []
    const calls = new Map()
    for (const seq of [...session.surface.nodes]) {
      const event = session.eventAt(seq)
      if (event?.type === 'tool/call') {
        calls.set(event.data?.callId, event.data)
      } else if (event?.type === 'tool/result') {
        events.push({ seq, event })
      }
    }

    // 收集可清理结果的序号，保持出现顺序（上游 collectCompactableToolIds）。
    const candidates = []
    for (const entry of events) {
      const callId = entry.event.data?.message?.source?.callId
      const call = calls.get(callId)
      if (call === undefined) continue
      if (!this.isClearable(call.name)) continue
      const message = session.deriveEventMessage(entry.event)
      if (message === null) continue
      const text = textOf(message.content)
      // 已经是占位文本的跳过，避免重复清理。
      if (text === CLEARED_MESSAGE) continue
      candidates.push({ ...entry, message, callId })
    }

    // 上游注释：下限 1，因为清空全部会让模型失去工作上下文。
    const keepRecent = Math.max(1, this.config.keepRecent)
    const keepSet = new Set(candidates.slice(-keepRecent).map((entry) => entry.seq))

    const cleared = []
    let charsRemoved = 0
    for (const entry of candidates) {
      if (keepSet.has(entry.seq)) continue
      const content = entry.message.content
      const charsBefore = textOf(content).length
      // 守卫：正文比占位文本还短时清理会放大上下文，跳过。
      // 上游没有这条，因为它的占位文本同样短；这里保留是为了让收益恒为正。
      if (charsBefore <= CLEARED_MESSAGE.length) continue
      const replacement = content.map((block) =>
        block !== null && typeof block === 'object' && block.type === 'text' ? { ...block, text: CLEARED_MESSAGE } : block,
      )
      // 与官方 pruner 一致：发布前深拷贝并冻结，避免后续被就地改动。
      const message = freezeMessage({ ...entry.message, content: replacement })
      session.append('compaction/prune', {
        shadowedRange: { start: entry.seq, end: entry.seq },
        shadowedSeqs: [entry.seq],
        shadowedTokenCount: this.ctx.tokenMeter.estimateMessage(entry.message),
      })
      const replacementEvent = session.append(
        'tool/result',
        { ...entry.event.data, message },
        {
          surfaceOp: { op: 'replace', startSeq: entry.seq, endSeq: entry.seq },
          sourceEventSeqs: [entry.seq],
        },
      )
      const charsAfter = textOf(message.content).length
      cleared.push({
        originalSeq: entry.seq,
        replacementSeq: replacementEvent.seq,
        callId: entry.callId,
        charsBefore,
        charsAfter,
      })
      charsRemoved += charsBefore - charsAfter
    }

    return { cleared, charsRemoved }
  }
}

/** Cordis 服务提供者：把内核挂到 `toolResultPruner` 服务名下。 */
export class OldResultClearer extends Service {
  static inject = ['tokenMeter']

  static Config = Config

  /**
   * @param {import('@deepseek-ai/cordis').Context} ctx - 插件上下文。
   * @param {object} [config] - 已校验配置。
   */
  constructor(ctx, config = {}) {
    super(ctx, 'toolResultPruner')
    this.core = new OldResultClearerCore({ tokenMeter: ctx.tokenMeter }, config)
    ctx.logger?.info?.(
      'old-result-clearer: active (keepRecent=%d, enabled=%s)',
      this.core.config.keepRecent,
      String(this.core.config.enabled),
    )
  }

  /** 转发到内核配置。 */
  get config() {
    return this.core.config
  }

  /**
   * 转发到内核的 `pruneSession`。
   *
   * @param {any} session - 待处理的会话。
   * @returns {{ cleared: any[], charsRemoved: number }} 清理明细。
   */
  pruneSession(session) {
    return this.core.pruneSession(session)
  }
}

export default OldResultClearer
