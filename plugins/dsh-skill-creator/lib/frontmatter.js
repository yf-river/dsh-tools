import { parse as parseYaml, stringify as stringifyYaml } from 'yaml'

export class FrontmatterError extends Error {}

/** Split a SKILL.md into its YAML frontmatter text and Markdown body. */
export function splitFrontmatter(raw) {
  const text = String(raw ?? '').replace(/^\uFEFF/, '')
  const open = /^---[ \t]*\r?\n/.exec(text)
  if (!open) throw new FrontmatterError('SKILL.md must start with a --- frontmatter block')
  const rest = text.slice(open[0].length)
  const close = /(^|\r?\n)---[ \t]*(\r?\n|$)/.exec(rest)
  if (!close) throw new FrontmatterError('frontmatter block is missing its closing ---')
  return {
    frontmatterText: rest.slice(0, close.index),
    body: rest.slice(close.index + close[0].length),
  }
}

/** Parse frontmatter with the maintained yaml parser; must yield a mapping. */
export function parseFrontmatter(raw) {
  const { frontmatterText, body } = splitFrontmatter(raw)
  let data
  try {
    data = parseYaml(frontmatterText)
  } catch (error) {
    throw new FrontmatterError('invalid YAML in frontmatter: ' + error.message)
  }
  if (data === null || data === undefined) data = {}
  if (typeof data !== 'object' || Array.isArray(data)) {
    throw new FrontmatterError('frontmatter must be a YAML mapping')
  }
  return { data, body }
}

/** Render a complete SKILL.md from frontmatter fields and a Markdown body. */
export function renderSkillMarkdown(data, body) {
  const frontmatter = stringifyYaml(data).trimEnd()
  return '---\n' + frontmatter + '\n---\n\n' + String(body ?? '').replace(/^\r?\n/, '')
}
