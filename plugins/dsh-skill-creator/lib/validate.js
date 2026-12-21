import { existsSync } from 'node:fs'
import { readdir, readFile, stat } from 'node:fs/promises'
import { basename, dirname, isAbsolute, normalize, relative, resolve, sep } from 'node:path'
import { parseFrontmatter } from './frontmatter.js'
import { isValidSkillName, MAX_DESCRIPTION_LENGTH, MAX_NAME_LENGTH } from './names.js'

const TODO_PLACEHOLDER = /^[ \t]{0,3}\[TODO:[^\n]*\][ \t]*$/m
const RESOURCE_REF = /`((?:scripts|references|assets)\/[^`\s]+)`/g

async function isFile(path) {
  try {
    return (await stat(path)).isFile()
  } catch {
    return false
  }
}

/** Validate a skill directory. Never throws for content problems; reports checks. */
export async function validateSkillDir(dir) {
  const root = resolve(dir)
  const checks = []
  const errors = []
  const warnings = []
  const check = (name, ok, detail) => {
    checks.push({ name, ok, detail })
    if (!ok) errors.push(name + ': ' + detail)
  }
  const skillFile = resolve(root, 'SKILL.md')
  const exists = await isFile(skillFile)
  check('SKILL.md exists', exists, exists ? skillFile : 'missing ' + skillFile)
  let text
  if (exists) {
    try {
      text = await readFile(skillFile, 'utf8')
    } catch (error) {
      check('SKILL.md readable', false, error.message)
    }
  }
  if (text !== undefined) checks.push({ name: 'SKILL.md readable', ok: true, detail: skillFile })
  let parsed
  if (text !== undefined) {
    try {
      parsed = parseFrontmatter(text)
      checks.push({ name: 'frontmatter', ok: true, detail: 'valid YAML mapping' })
    } catch (error) {
      check('frontmatter', false, error.message)
    }
  }
  let name
  let description
  if (parsed) {
    name = parsed.data.name
    description = parsed.data.description
    const nameOk = isValidSkillName(name)
    if (!nameOk) {
      const why = typeof name !== 'string' || name.length === 0
        ? 'name is required'
        : name.length > MAX_NAME_LENGTH
          ? 'name is longer than ' + MAX_NAME_LENGTH + ' characters'
          : 'name must be kebab-case: ' + JSON.stringify(name)
      check('name', false, why)
    } else {
      checks.push({ name: 'name', ok: true, detail: name })
    }
    const dirName = basename(root)
    if (nameOk && dirName !== name && dirName !== '.') {
      check('name matches directory', false, 'directory is ' + JSON.stringify(dirName) + ' but name is ' + JSON.stringify(name))
    } else if (nameOk) {
      checks.push({ name: 'name matches directory', ok: true, detail: dirName })
    }
    const descOk = typeof description === 'string' && description.trim().length > 0 && description.length <= MAX_DESCRIPTION_LENGTH
    if (!descOk) {
      const why = typeof description !== 'string' || description.trim().length === 0
        ? 'description is required'
        : 'description is longer than ' + MAX_DESCRIPTION_LENGTH + ' characters'
      check('description', false, why)
    } else {
      checks.push({ name: 'description', ok: true, detail: description.length + ' characters' })
    }
    const body = parsed.body
    if (TODO_PLACEHOLDER.test(body)) {
      warnings.push('body still contains a [TODO: ...] placeholder')
    }
    for (const match of body.matchAll(RESOURCE_REF)) {
      const rel = normalize(match[1])
      if (isAbsolute(rel) || rel.startsWith('..' + sep)) continue
      const target = resolve(root, rel)
      if (relative(root, target).startsWith('..')) continue
      if (!existsSync(target)) warnings.push('referenced file does not exist: ' + match[1])
    }
  }
  return { ok: errors.length === 0, dir: root, name: name ?? null, description: description ?? null, checks, errors, warnings }
}

/** Format a validation result as plain text for humans and agents. */
export function formatValidation(result) {
  const lines = result.checks.map((c) => (c.ok ? 'PASS ' : 'FAIL ') + c.name + (c.detail ? ' — ' + c.detail : ''))
  for (const w of result.warnings) lines.push('WARN ' + w)
  lines.push(result.ok ? 'Skill is valid' + (result.warnings.length ? ' (with warnings)' : '') : 'Skill is invalid')
  return lines.join('\n')
}
