import { lstat, mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { validateSkillDir, formatValidation } from './validate.js'
import { buildZip } from './zip.js'

export const PACKAGE_EXCLUDE_DIRS = new Set(['node_modules', '__pycache__', '.git'])
export const PACKAGE_EXCLUDE_FILES = new Set(['.DS_Store'])

export function shouldExcludeSkillPath(rel) {
  const parts = rel.split('/')
  if (parts.some((p) => PACKAGE_EXCLUDE_DIRS.has(p))) return true
  const leaf = parts[parts.length - 1]
  if (PACKAGE_EXCLUDE_FILES.has(leaf)) return true
  if (leaf.endsWith('.pyc') || leaf.endsWith('.skill')) return true
  return false
}

export async function collectSkillFiles(skillDir, root = resolve(skillDir)) {
  const files = []
  async function walk(dir) {
    const entries = await readdir(dir, { withFileTypes: true })
    entries.sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      const abs = join(dir, entry.name)
      const rel = relative(root, abs).split(sep).join('/')
      if (shouldExcludeSkillPath(rel)) continue
      const info = await lstat(abs)
      if (info.isSymbolicLink()) {
        throw new Error('symbolic link inside skill directory is not packaged: ' + rel)
      }
      if (info.isDirectory()) {
        await walk(abs)
      } else if (info.isFile()) {
        files.push({ abs, rel })
      }
    }
  }
  await walk(root)
  return files
}

/** Validate, then write <name>.skill (ZIP, stored entries) next to the skill or into outDir. */
export async function packSkillDir(skillDir, outDir) {
  const root = resolve(skillDir)
  const validation = await validateSkillDir(root)
  if (!validation.ok) {
    return { ok: false, validation, errors: validation.errors, text: 'Packaging refused: validation failed\n' + formatValidation(validation) }
  }
  const name = basename(root)
  const files = await collectSkillFiles(root)
  if (files.length === 0) throw new Error('no files to package in ' + root)
  const entries = [{ name: name + '/', data: new Uint8Array(0) }]
  for (const file of files) {
    const content = await readFile(file.abs)
    entries.push({ name: name + '/' + file.rel, data: new Uint8Array(content.buffer, content.byteOffset, content.byteLength) })
  }
  const zipBytes = buildZip(entries)
  const outPath = resolve(outDir && String(outDir).trim() ? outDir : dirname(root), name + '.skill')
  await mkdir(dirname(outPath), { recursive: true })
  await writeFile(outPath, zipBytes)
  return {
    ok: true,
    skillName: name,
    outPath,
    entries: entries.map((e) => e.name),
    validation,
    text: 'Packaged ' + name + ' -> ' + outPath + ' (' + entries.length + ' entries, ' + zipBytes.length + ' bytes)',
  }
}
