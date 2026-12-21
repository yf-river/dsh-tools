/**
 * Pure content helpers shared by the optimizer's post-execute and prompt
 * hooks: bounded tool-result text and compaction of the PTC SDK declarations.
 */

/** Total Unicode code points across text blocks. */
export function textLength(blocks) {
  let chars = 0
  for (const block of blocks) {
    if (block !== null && typeof block === 'object' && block.type === 'text' && typeof block.text === 'string') {
      chars += Array.from(block.text).length
    }
  }
  return chars
}

/** Concatenated text of every text block, in order. */
export function fullText(blocks) {
  let text = ''
  for (const block of blocks) {
    if (block !== null && typeof block === 'object' && block.type === 'text' && typeof block.text === 'string') text += block.text
  }
  return text
}

/**
 * Keep the head and tail of oversized tool-result text while preserving every
 * non-text block in order. Returns null when the content is within budget or
 * when no notice leaves room for meaningful output.
 * @param blocks - tool-result content blocks.
 * @param options - `maxChars`, `headChars`, `tailChars`, and `notice(omittedChars) -> string`.
 * @returns truncated content or null.
 */
export function truncateContent(blocks, options) {
  const total = textLength(blocks)
  if (total <= options.maxChars) return null
  const noticeFor = (omitted) => {
    const value = options.notice(omitted)
    return typeof value === 'string' ? value : ''
  }
  // Room for the notice text and its surrounding newlines.
  const reserve = (text) => Array.from(text).length + 2
  const plan = (marker) => {
    const budget = Math.max(0, options.maxChars - reserve(marker))
    const head = Math.min(options.headChars, Math.floor(budget * 0.7))
    const tail = Math.min(options.tailChars, budget - head)
    return { head, tail }
  }
  // Prefer the real notice, then a bare marker, then leave the result unchanged.
  let markerText = noticeFor(0)
  let { head, tail } = plan(markerText)
  const filled = noticeFor(Math.max(0, total - head - tail))
  if (reserve(filled) < options.maxChars) {
    markerText = filled
    ;({ head, tail } = plan(markerText))
  } else if (reserve('\n[omitted]\n') < options.maxChars) {
    markerText = '\n[omitted]\n'
    ;({ head, tail } = plan(markerText))
  } else {
    return null
  }
  if (head + tail <= 0) return null
  const output = []
  let consumed = 0
  let markerInserted = false
  const tailStartGlobal = total - tail
  for (const block of blocks) {
    if (block === null || typeof block !== 'object' || block.type !== 'text' || typeof block.text !== 'string') {
      output.push(block)
      continue
    }
    const points = Array.from(block.text)
    const start = consumed
    const end = start + points.length
    const headCount = Math.max(0, Math.min(points.length, head - start))
    const tailStart = Math.max(0, Math.min(points.length, tailStartGlobal - start))
    const intersects = start < tailStartGlobal && end > head
    const marker = intersects && !markerInserted ? markerText : ''
    if (marker.length > 0) markerInserted = true
    const text = points.slice(0, headCount).join('') + marker + points.slice(tailStart).join('')
    if (text.length > 0) output.push({ ...block, text })
    consumed = end
  }
  if (!markerInserted) return null
  return textLength(output) < total ? output : null
}

/**
 * Compress JSDoc blocks inside the PTC SDK declarations to a single short
 * line each. The declarations, parameter names, and types are unchanged; only
 * description prose is shortened.
 * @param text - SDK prompt text.
 * @param maxChars - maximum characters kept from the first sentence.
 * @returns compressed text and how many JSDoc blocks changed.
 */
export function compressSdkDocs(text, maxChars = 180) {
  let changed = 0
  const compressed = text.replace(/\/\*\*([\s\S]*?)\*\//g, (match, body) => {
    const normalized = body
      .split('\n')
      .map(line => line.replace(/^\s*\*\s?/, '').trim())
      .filter(line => line.length > 0 && !line.startsWith('@'))
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim()
    if (normalized.length === 0) return ''
    const firstSentence = normalized.split(/(?<=[.!?。！？])\s+/u)[0]
    const kept = Array.from(firstSentence).slice(0, maxChars).join('')
    const next = `/** ${kept} */`
    if (next.length >= match.length) return match
    changed += 1
    return next
  })
  return { text: compressed, changed }
}
