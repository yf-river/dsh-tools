const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
export const MAX_NAME_LENGTH = 64
export const MAX_DESCRIPTION_LENGTH = 1024

export function isValidSkillName(name) {
  return typeof name === 'string' && name.length <= MAX_NAME_LENGTH && SKILL_NAME.test(name)
}

export function slugifySkillName(text) {
  const slug = String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return slug.slice(0, MAX_NAME_LENGTH).replace(/-+$/g, '')
}

export function suggestSkillName(text, used = new Set()) {
  let stem = slugifySkillName(text) || 'new-skill'
  if (stem.length < 3) stem = 'skill-' + stem
  if (!isValidSkillName(stem)) stem = 'new-skill'
  if (!used.has(stem)) return stem
  for (let n = 2; n < 1000; n += 1) {
    const suffix = '-' + n
    const candidate = stem.slice(0, MAX_NAME_LENGTH - suffix.length).replace(/-+$/g, '') + suffix
    if (!used.has(candidate)) return candidate
  }
  return stem
}
