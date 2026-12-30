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

/** Scan one TS type line for bracket depth, ignoring quoted text. */
function scanTypeLine(line, state) {
  let depth = state.depth
  let quote = state.quote
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index]
    if (quote !== '') {
      if (char === '\\') { index += 1; continue }
      if (char === quote) quote = ''
      continue
    }
    if (char === '"' || char === "'" || char === '`') { quote = char; continue }
    if (char === '{' || char === '[' || char === '(') depth += 1
    else if (char === '}' || char === ']' || char === ')') depth -= 1
  }
  return { depth, quote }
}

/**
 * Split an interface body into complete members, preserving blank lines around
 * them. Returns null when any member is not a `name: type;` declaration.
 * @param body - text between the interface braces.
 * @returns parsed members with a trailing blank-line suffix, or null.
 */
function parseOutputMembers(body) {
  const lines = body.split('\n')
  const members = []
  let prefix = ''
  let index = 0
  while (index < lines.length) {
    const line = lines[index]
    if (line.trim() === '') {
      prefix += line + '\n'
      index += 1
      continue
    }
    const match = /^(  )((?:[A-Za-z_$][\w$]*|"[^"]+"): )(.*)$/u.exec(line)
    if (!match) return null
    const gap = prefix
    const head = match[1] + match[2]
    const typeLines = [match[3]]
    const state = scanTypeLine(match[3], { depth: 0, quote: '' })
    let depth = state.depth
    let quote = state.quote
    while (depth > 0 || quote !== '' || !/;\s*$/u.test(typeLines.at(-1))) {
      index += 1
      if (index >= lines.length) return null
      const next = lines[index]
      typeLines.push(next)
      const scanned = scanTypeLine(next, { depth, quote })
      depth = scanned.depth
      quote = scanned.quote
    }
    const last = typeLines.length - 1
    typeLines[last] = typeLines[last].replace(/;(\s*)$/u, '$1')
    members.push({ prefix: gap, head, type: typeLines.join('\n') })
    prefix = ''
    index += 1
  }
  return members.length > 0 ? { members, suffix: prefix } : null
}

/** Free deterministic alias name that does not appear in the SDK text. */
function sdkAlias(start, text) {
  let index = start
  while (text.includes(`SdkShared${index}`)) index += 1
  return { name: `SdkShared${index}`, index }
}

/** Only object literals are hoisted; the gain check decides if it pays off. */
function hoistable(type) {
  return type.startsWith('{') && type.endsWith('}') && type.includes('\n')
}

/**
 * Hoist object type literals repeated in the `tools:sdk` output declarations
 * into shared named types, declared once above `ToolOutputMap`. Every member
 * that used the literal references the alias. Unparsable or unprofitable text
 * is returned unchanged; the transform is byte-stable and idempotent.
 * @param text - SDK prompt text.
 * @returns transformed text and the number of members replaced by an alias.
 */
export function dedupeSdkOutputTypes(text) {
  if (typeof text !== 'string') return { text, changed: 0 }
  const start = text.indexOf('interface ToolOutputMap {')
  if (start < 0) return { text, changed: 0 }
  const open = start + 'interface ToolOutputMap '.length
  let depth = 0
  let quote = ''
  let close = -1
  for (let index = open; index < text.length; index += 1) {
    const char = text[index]
    if (quote !== '') {
      if (char === '\\') { index += 1; continue }
      if (char === quote) quote = ''
      continue
    }
    if (char === '"' || char === "'" || char === '`') { quote = char; continue }
    if (char === '{') depth += 1
    else if (char === '}') {
      depth -= 1
      if (depth === 0) { close = index; break }
    }
  }
  if (close < 0 || quote !== '') return { text, changed: 0 }
  const parsed = parseOutputMembers(text.slice(open + 1, close))
  if (parsed === null) return { text, changed: 0 }
  const groups = new Map()
  for (const member of parsed.members) {
    if (!hoistable(member.type)) continue
    const count = groups.get(member.type) ?? 0
    groups.set(member.type, count + 1)
  }
  const repeated = [...groups.entries()].filter(([type, count]) => count > 1)
  if (repeated.length === 0) return { text, changed: 0 }

  let aliasIndex = 1
  const aliases = new Map()
  for (const [type, count] of repeated) {
    const alias = sdkAlias(aliasIndex, text)
    const declaration = `type ${alias.name} = ${type}`
    const gain = type.length * (count - 1) - declaration.length - 2
    if (gain <= 0) continue
    aliases.set(type, alias.name)
    aliasIndex = alias.index + 1
  }
  if (aliases.size === 0) return { text, changed: 0 }
  const declarations = [...aliases.entries()].map(([type, alias]) => `type ${alias} = ${type}`)
  let changed = 0
  const body = parsed.members.map(member => {
    const alias = aliases.get(member.type)
    if (alias === undefined) return `${member.prefix}${member.head}${member.type};`
    changed += 1
    return `${member.prefix}${member.head}${alias};`
  }).join('\n') + parsed.suffix
  const result = text.slice(0, start) + declarations.join('\n\n') + '\n\n'
    + text.slice(start, open + 1) + body + text.slice(close)
  return result.length < text.length ? { text: result, changed } : { text, changed: 0 }
}
