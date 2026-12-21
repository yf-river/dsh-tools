/**
 * Pure transformation: omit historical reasoning blocks from model requests.
 *
 * DSH stores assistant reasoning durably, and the pi-ai openai-completions
 * adapter replays it as `reasoning_content` on every later step. Older
 * reasoning is not needed to continue a task, so each request rebuilds the
 * message list with historical reasoning removed and the provider replay
 * state aligned to the remaining content blocks.
 *
 * The session log is never edited: this runs on the detached request envelope
 * at the adapter boundary, so the durable transcript still contains the full
 * reasoning for the user and for later sessions.
 */

/** Whether one content block is a reasoning block. */
function isReasoningBlock(block) {
  return block !== null && typeof block === 'object' && block.type === 'reasoning'
}

/**
 * Whether a reasoning block is cryptographically bound by the provider and
 * must be replayed verbatim (Anthropic-style signed/redacted thinking).
 * @param block - the reasoning content block.
 * @param replay - the aligned adapter replay entry, when present.
 * @returns true when the block carries a signature, redaction, or opaque data.
 */
function isProtectedReasoningBlock(block, replay) {
  if (block !== null && typeof block === 'object') {
    for (const key of ['signature', 'thinkingSignature', 'redacted', 'encrypted', 'opaque']) {
      if (block[key] !== undefined && block[key] !== null && block[key] !== '') return true
    }
  }
  return replay !== null && typeof replay === 'object' && replay.redacted !== undefined
}

/** Whether one message is an assistant message that carries reasoning blocks. */
function hasHistoricalReasoning(message) {
  return message !== null
    && typeof message === 'object'
    && message.role === 'assistant'
    && Array.isArray(message.content)
    && message.content.some(isReasoningBlock)
}

/**
 * Drop reasoning blocks from one assistant message and align its replay state.
 * @param message - assistant message from the request envelope.
 * @returns the rewritten message, or undefined when it would become empty.
 */
function stripMessageReasoning(message) {
  const source = message.source
  const replayState = source !== null && typeof source === 'object' ? source.replayState : undefined
  const replayBlocks = replayState !== null && typeof replayState === 'object' && Array.isArray(replayState.blocks)
    ? replayState.blocks
    : undefined
  const aligned = replayBlocks !== undefined && replayBlocks.length === message.content.length
  const removable = message.content.map((block, index) => (
    isReasoningBlock(block) && !(aligned && isProtectedReasoningBlock(block, replayBlocks[index]))
  ))
  const content = message.content.filter((_, index) => !removable[index])
  if (content.length === 0) return undefined
  let nextSource = source
  if (nextSource !== null && typeof nextSource === 'object' && source.replayState !== undefined) {
    if (aligned) {
      const keptBlocks = replayBlocks.filter((_, index) => !removable[index])
      nextSource = { ...source, replayState: { ...replayState, blocks: keptBlocks } }
    } else {
      const { replayState: _dropped, ...base } = source
      nextSource = base
    }
  }
  const next = { ...message, content }
  if (nextSource !== undefined) next.source = nextSource
  return next
}

/**
 * Remove reasoning blocks from every assistant message that carries them.
 * @param messages - ordered request messages.
 * @returns the rewritten list plus counters of stripped blocks and dropped messages.
 */
export function stripHistoricalReasoning(messages) {
  const unchanged = { messages, strippedBlocks: 0, droppedMessages: 0 }
  if (!Array.isArray(messages)) return unchanged
  if (!messages.some(hasHistoricalReasoning)) return unchanged
  let strippedBlocks = 0
  let droppedMessages = 0
  const output = []
  for (const message of messages) {
    if (!hasHistoricalReasoning(message)) {
      output.push(message)
      continue
    }
    const strippedBefore = message.content.filter(isReasoningBlock).length
    const next = stripMessageReasoning(message)
    const remainingReasoning = next === undefined ? 0 : next.content.filter(isReasoningBlock).length
    const removed = strippedBefore - remainingReasoning
    if (removed <= 0) {
      output.push(message)
      continue
    }
    strippedBlocks += removed
    if (next === undefined) {
      droppedMessages += 1
      continue
    }
    output.push(next)
  }
  return { messages: output, strippedBlocks, droppedMessages }
}
