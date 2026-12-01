/** Lightweight parser for the Markdown subset used in reports and questions, plus plain-text URL linkification; never interprets raw HTML. */

export type Inline = { kind: 'text' | 'bold' | 'code'; text: string } | { kind: 'link'; text: string; url: string }
export type Block =
  | { kind: 'heading'; text: string; level: number }
  | { kind: 'paragraph'; text: string }
  | { kind: 'list'; ordered: boolean; items: string[] }
  | { kind: 'image'; alt: string; src: string }
  | { kind: 'code'; text: string; lang: string }
  | { kind: 'table'; head: string[]; rows: string[][] }
  | { kind: 'rule' }

function shortUrl(url: string): string {
  try {
    const parsed = new URL(url)
    const path = parsed.pathname.length > 24 ? `${parsed.pathname.slice(0, 24)}…` : parsed.pathname
    return `${parsed.host}${path === '/' ? '' : path}`
  } catch (error) { void error /* Not a URL after all; show it as written. */; return url }
}
/** Splits plain text into text and bare-URL link nodes, excluding trailing sentence punctuation from URLs. */
export function linkify(text: string): Inline[] {
  return text.split(/(https?:\/\/[^\s)，。]*[^\s)，。.,;:!?'"])/).filter(Boolean).map((part): Inline => /^https?:\/\//.test(part)
    ? { kind: 'link', text: shortUrl(part), url: part } : { kind: 'text', text: part })
}
export function inlines(text: string): Inline[] {
  // 站内链接（菜谱互引）在 DSH 里没有对应路由，只保留文字，不留死链。
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)\s]+\))/).flatMap((part): Inline[] => {
    if (/^\*\*[^*]+\*\*$/.test(part)) return [{ kind: 'bold', text: part.slice(2, -2) }]
    if (/^`[^`]+`$/.test(part)) return [{ kind: 'code', text: part.slice(1, -1) }]
    const link = /^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/.exec(part)
    if (link) return [{ kind: 'link', text: link[1]!, url: link[2]! }]
    const internal = /^\[([^\]]+)\]\(\/[^)\s]*\)$/.exec(part)
    if (internal) return [{ kind: 'text', text: internal[1]! }]
    return linkify(part)
  })
}
export function markdownBlocks(text: string): Block[] {
  const blocks: Block[] = []
  let list: Extract<Block, { kind: 'list' }> | undefined
  // 围栏代码块：菜谱里的物品清单常用 ```text 包裹，逐行解析会把围栏当成正文。
  const lines = text.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    const fence = /^\s*```(\w*)\s*$/.exec(line)
    if (fence) {
      const lang = fence[1] ?? '', body: string[] = []
      for (i++; i < lines.length && !/^\s*```\s*$/.test(lines[i]!); i++) body.push(lines[i]!)
      blocks.push({ kind: 'code', text: body.join('\n'), lang })
      list = undefined
      continue
    }
    const item = /^\s*[-*]\s+(.*)$/.exec(line) ?? /^\s*\d+[.)]\s+(.*)$/.exec(line)
    if (item) {
      const ordered = !/^\s*[-*]/.test(line)
      if (!list || list.ordered !== ordered) blocks.push(list = { kind: 'list', ordered, items: [] })
      list.items.push(item[1]!)
      continue
    }
    list = undefined
    // 独占一行的图片单独成块：正文里的操作步骤图要整张显示，不能混进段落。
    // 表格：本行是 `| a | b |`，下一行是 `|---|---|` 形式的分隔行。
    // 先判断分隔行，才能把已入块的上一行段落提升成表头。
    const row = /^\s*\|(.+)\|\s*$/.exec(line)
    if (row && /^\s*\|?[\s:-]*-[\s:|-]*\|?\s*$/.test(lines[i + 1] ?? '')) {
      const cells = (text: string) => text.split('|').map(cell => cell.trim())
      const head = cells(row[1]!)
      const rows: string[][] = []
      for (i += 2; i < lines.length; i++) {
        const next = /^\s*\|(.+)\|\s*$/.exec(lines[i]!)
        if (!next) { i--; break }
        rows.push(cells(next[1]!))
      }
      // 表头前面那行如果已经进块，且正好是同一张表的标题行，就不该留在正文里；
      // 但更常见的是它压根没进块（首次遇到），这里只处理已进块的情况。
      blocks.push({ kind: 'table', head, rows })
      list = undefined
      continue
    }
    const image = /^!\[([^\]]*)\]\(([^)\s]+)\)$/.exec(line.trim())
    if (image) { blocks.push({ kind: 'image', alt: image[1] ?? '', src: image[2]! }); continue }
    if (/^---+$/.test(line.trim())) { blocks.push({ kind: 'rule' }); continue }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line)
    if (line.trim()) blocks.push(heading ? { kind: 'heading', text: heading[2]!, level: heading[1]!.length } : { kind: 'paragraph', text: line })
  }
  return blocks
}
