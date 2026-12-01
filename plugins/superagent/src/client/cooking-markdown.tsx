/**
 * 菜谱正文渲染。
 *
 * 不经过 `widgets.tsx` 的 `MarkdownLite`：它内部走 `usePanel()` 取语言，而在没有面板上下文的
 * 位置渲染会抛 `rendered outside its panel` 把整个 slot 打崩。这里只用 `markdown.ts` 的纯解析函数。
 *
 * Markdown 解析逻辑与原先一致：标题分级、列表分有序无序、图片独占一块、围栏代码块整段保留。
 * 版式走 `.dt-prose` 一族类，颜色全部来自 token。
 */
import { Fragment, type ReactNode } from 'react'
import { inlines, markdownBlocks, type Inline } from './markdown.ts'

/** 行内片段：加粗、代码、链接。菜谱正文只需要这三种。 */
function InlineParts({ parts }: { parts: Inline[] }) {
  return <>{parts.map((part, index) => part.kind === 'bold' ? <strong key={index}>{part.text}</strong>
    : part.kind === 'code' ? <code key={index} className="dt-code">{part.text}</code>
    : part.kind === 'link' ? <a key={index} className="dt-inline-link" href={part.url} target="_blank" rel="noopener noreferrer">{part.text}</a>
    : <Fragment key={index}>{part.text}</Fragment>)}</>
}

/** 标题按层级给字号：正文里最大到二级（一级是菜名，外层抽屉已给）。 */
const headingClass = (level: number) => level <= 2 ? 'dt-prose-h2' : level === 3 ? 'dt-prose-h3' : 'dt-prose-h4'

/**
 * 图片地址解析：正文里的 `![图](/cooking/xxx.webp)` 是随包资产，
 * 交给 `resolveImage` 换成 data URL；解析不出来就跳过，不留破图。
 */
export interface MarkdownImageProps {
  /** 把正文里的图片路径换成可直接显示的地址；返回空串表示这张图没有。 */
  resolveImage: (src: string) => ReactNode
  /** 图片说明，用作 alt 兜底。 */
  label: string
}

/**
 * 把菜谱正文按块渲染。
 *
 * 标题按层级给字号，列表按有序/无序分别渲染，图片独占一块（步骤图要整张显示），
 * 段落之间留 0.75em，中文行高 1.8。
 */
export function CookingMarkdown({ text, image, skipTitle }: { text: string; image?: MarkdownImageProps; /** 外层已显示菜名时跳过正文首个一级标题。 */ skipTitle?: boolean }) {
  const blocks = markdownBlocks(text)
  // 正文开头的 `# 菜名` 与外层标题重复，跳过它。
  const start = skipTitle && blocks[0]?.kind === 'heading' && blocks[0].level === 1 ? 1 : 0
  return <div className="dt-prose">
    {blocks.slice(start).map((block, index) => {
      if (block.kind === 'image') {
        if (!image) return null
        const content = image.resolveImage(block.src)
        return content ? <figure key={index} className="dt-figure">
          {content}
          {block.alt && <figcaption className="dt-figure-caption">{block.alt}</figcaption>}
        </figure> : null
      }
      if (block.kind === 'rule') return <hr key={index} className="dt-prose-rule"/>
      // 表格：深度研究报告里大量用它做对比，单元格也要走行内解析，否则 `**x**`
      // 和 `[文字](链接)` 会按原始符号显示。
      if (block.kind === 'table') return <div key={index} className="dt-prose-tablewrap">
        <table className="dt-prose-table">
          <thead><tr>{block.head.map((cell, at) => <th key={at}><InlineParts parts={inlines(cell)}/></th>)}</tr></thead>
          <tbody>{block.rows.map((cells, at) => <tr key={at}>{cells.map((cell, i) => <td key={i}><InlineParts parts={inlines(cell)}/></td>)}</tr>)}</tbody>
        </table>
      </div>
      // 菜谱里的 ```text 块装的是一串物品清单，按原样保留换行更贴近原意。
      // `dt-pre` 自带 pre-wrap 与 overflow-wrap，围栏里的清单不会被横向挤爆。
      if (block.kind === 'code') return <pre key={index} className="dt-pre"><code>{block.text}</code></pre>
      if (block.kind === 'list') {
        const items = block.items.map((item, at) => <li key={at}><InlineParts parts={inlines(item)}/></li>)
        return block.ordered ? <ol key={index}>{items}</ol> : <ul key={index}>{items}</ul>
      }
      if (block.kind === 'heading') return <p key={index} className={headingClass(block.level)}>{block.text}</p>
      return <p key={index}><InlineParts parts={inlines(block.text)}/></p>
    })}
  </div>
}
