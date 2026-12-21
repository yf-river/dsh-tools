import { mkdir, readdir, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { renderSkillMarkdown } from './frontmatter.js'
import { isValidSkillName, suggestSkillName } from './names.js'

export const ALLOWED_RESOURCES = ['scripts', 'references', 'assets']

const STEP_LINE = /^\s*(?:[-*•]|\d+[.)])\s+(.*)$/
const NUMBERED_STEP = /^\d+[.、]\s*(.*)$/
const TOOL_BACKTICK = /`([a-zA-Z][a-zA-Z0-9_.-]*)`/g

/** Heuristic extraction of steps and named tools from a free-form workflow description. */
export function extractIntent(goal) {
  const steps = []
  const tools = new Set()
  for (const raw of String(goal).split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    const m = STEP_LINE.exec(line) || NUMBERED_STEP.exec(line)
    if (m) steps.push(m[1].trim())
    for (const t of line.matchAll(TOOL_BACKTICK)) tools.add(t[1])
  }
  if (steps.length === 0) {
    const sentences = String(goal).split(/[。；;\n]/).map((s) => s.trim()).filter(Boolean)
    for (const s of sentences.slice(0, 8)) steps.push(s)
  }
  const hasOutput = /输出|返回|产出|output|result/i.test(goal)
  const hasInput = /输入|参数|给定|input|argument/i.test(goal)
  const hasBoundary = /不要|禁止|不得|仅|只|boundary|never|only/i.test(goal)
  const gaps = []
  if (!hasInput) gaps.push('what inputs the skill receives')
  if (!hasOutput) gaps.push('the expected output format')
  if (!hasBoundary) gaps.push('what the skill must not do')
  if (steps.length < 2) gaps.push('the concrete step-by-step procedure')
  return { steps, tools: [...tools], gaps }
}

export function buildClarifyingQuestions(goal, extraction = extractIntent(goal)) {
  const questions = []
  if (extraction.gaps.includes('what inputs the skill receives')) questions.push('这个技能接收什么输入？例如文件路径、需求描述或参数。')
  if (extraction.gaps.includes('the expected output format')) questions.push('期望的输出是什么？格式、结构或示例。')
  if (extraction.gaps.includes('what the skill must not do')) questions.push('有哪些边界或禁止事项？')
  if (extraction.gaps.includes('the concrete step-by-step procedure')) questions.push('能否把流程拆成 3–6 个具体步骤，并列出用到的工具？')
  if (questions.length === 0) questions.push('确认触发场景：用户在什么情况下应该加载这个技能？')
  return questions
}

function truncate(text, max) {
  const s = String(text).replace(/\s+/g, ' ').trim()
  return s.length <= max ? s : s.slice(0, max - 1).trimEnd() + '…'
}

export function buildTriggerDescription(goal, opts = {}) {
  if (opts.description && opts.description.trim()) return opts.description.trim()
  const summary = truncate(String(goal).replace(/\s+/g, ' '), 180)
  return 'Use when the user needs this workflow: ' + summary
}

export function renderSkillBody({ title, steps, tools }) {
  const lines = [
    '# ' + title,
    '',
    '[TODO: One sentence on what this skill helps the agent do.]',
    '',
    '## Workflow',
    '',
  ]
  if (steps.length > 0) {
    steps.forEach((s, i) => lines.push((i + 1) + '. ' + s))
  } else {
    lines.push('1. [TODO: Describe the first concrete step.]')
  }
  if (tools.length > 0) lines.push('', 'Tools used: ' + tools.map((t) => '`' + t + '`').join(', '))
  lines.push(
    '',
    '## Inputs and outputs',
    '',
    '- Input: [TODO: what the skill receives.]',
    '- Output: [TODO: what the skill produces, with format or example.]',
    '',
    '## Boundaries',
    '',
    '- [TODO: what the skill must not do.]',
    '',
    '## Example',
    '',
    '[TODO: one short example request and the expected result.]',
  )
  return lines.join('\n') + '\n'
}

export function buildSkillDraft(goal, opts = {}) {
  const extraction = extractIntent(goal)
  const name = opts.name && opts.name.trim() ? opts.name.trim() : suggestSkillName(opts.nameHint || goal, opts.used || new Set())
  const description = buildTriggerDescription(goal, opts)
  const title = name.split('-').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')
  const body = renderSkillBody({ title, steps: extraction.steps, tools: extraction.tools })
  return { name, description, extraction, markdown: renderSkillMarkdown({ name, description }, body) }
}

export async function pathExists(path) {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}

/** Create the skill directory and files. Refuses to touch an existing target unless overwrite. */
export async function writeSkillDraft(root, draft, opts = {}) {
  const target = join(root, draft.name)
  if (await pathExists(target)) {
    if (!opts.overwrite) throw new Error('skill directory already exists: ' + target + ' (pass overwrite=true to replace SKILL.md and add missing resources)')
  } else {
    await mkdir(target, { recursive: true })
  }
  await writeFile(join(target, 'SKILL.md'), draft.markdown, 'utf8')
  const resources = Array.isArray(opts.resources) ? opts.resources : []
  const created = ['SKILL.md']
  for (const r of resources) {
    if (!ALLOWED_RESOURCES.includes(r)) throw new Error('unknown resource directory: ' + r)
    await mkdir(join(target, r), { recursive: true })
    created.push(r + '/')
  }
  if (opts.examples) {
    if (resources.includes('scripts')) {
      const example = join(target, 'scripts', 'example.py')
      if (!(await pathExists(example))) {
        await writeFile(example, '#!/usr/bin/env python3\n"""Replace this placeholder with a real helper script or delete it."""\n\n\ndef main():\n    print("example script for ' + draft.name + '")\n\n\nif __name__ == "__main__":\n    main()\n', 'utf8')
        created.push('scripts/example.py')
      }
    }
    if (resources.includes('references')) {
      const example = join(target, 'references', 'example.md')
      if (!(await pathExists(example))) {
        await writeFile(example, '# Reference: ' + draft.name + '\n\n[TODO: replace with the detailed reference the agent loads on demand.]\n', 'utf8')
        created.push('references/example.md')
      }
    }
    if (resources.includes('assets')) {
      const example = join(target, 'assets', 'example.txt')
      if (!(await pathExists(example))) {
        await writeFile(example, 'Replace this placeholder asset or delete it.\n', 'utf8')
        created.push('assets/example.txt')
      }
    }
  }
  return { dir: target, path: join(target, 'SKILL.md'), created }
}
