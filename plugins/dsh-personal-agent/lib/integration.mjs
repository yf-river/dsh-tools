/** 把任务系统接入 index.js 的若干纯函数：人类任务回答、显式 skill、DSH 本地 skill 读写。 */
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { addTaskEvent, ensureTaskShape } from './core.mjs'

/** 在 handleChat 里：用户回复一张派给你的任务时，找到它并由调用方走 answerHumanTask。 */
export function findOpenHumanTaskForText(tasks = [], text = '') {
  const t = String(text || '').trim()
  if (!t) return null
  return tasks.find(x => x && x.owner === 'human' && x.status === 'open' && x.kind !== 'suggestion') || null
}

function safeName(name) {
  const safe = String(name || '').replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 64)
  if (!safe) throw new Error('bad skill name')
  return safe
}
function skillDir(skillsDir, name) { return join(skillsDir, safeName(name)) }

function parseFrontmatter(text) {
  const m = String(text || '').match(/^---\s*\n([\s\S]*?)\n---/)
  if (!m) return { name: '', description: '' }
  const lines = m[1].split(/\n/)
  const pick = (key) => {
    const line = lines.find(l => l.startsWith(key + ':'))
    if (!line) return ''
    let v = line.slice(key.length + 1).trim()
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) { try { v = JSON.parse(v) } catch { v = v.slice(1, -1) } }
    return v
  }
  return { name: pick('name'), description: pick('description') }
}

/** 读 DSH 本地 skill 的 SKILL.md 全文；不存在返回空串。 */
export async function readLocalSkill(skillsDir, name) {
  try { return await fs.readFile(join(skillDir(skillsDir, name), 'SKILL.md'), 'utf8') } catch (error) { if (error && error.code === 'ENOENT') return ''; throw error }
}

/** 写 DSH 本地 skill（目录包 + SKILL.md，原子替换）；返回可写进任务账的 ref。 */
export async function writeLocalSkill(skillsDir, name, content) {
  const dir = skillDir(skillsDir, name)
  await fs.mkdir(dir, { recursive: true })
  const target = join(dir, 'SKILL.md')
  const tmp = target + '.tmp-' + Date.now()
  await fs.writeFile(tmp, String(content || ''), 'utf8')
  await fs.rename(tmp, target)
  return { ok: true, ref: 'dsh-skill:' + safeName(name) }
}

/** 删除本地 skill 目录（回退新建的 skill 时用）。 */
export async function deleteLocalSkill(skillsDir, name) {
  await fs.rm(skillDir(skillsDir, name), { recursive: true, force: true })
  return { ok: true }
}

/** 列出 DSH 本地 skills 目录下的能力目录与单文件 skill，供派活与复盘已知情况使用。 */
export async function listLocalSkills(skillsDir) {
  let entries
  try { entries = await fs.readdir(skillsDir, { withFileTypes: true }) } catch (error) { if (error && error.code === 'ENOENT') return []; throw error }
  const out = []
  for (const e of entries) {
    if (e.name.startsWith('.')) continue
    if (e.isDirectory()) {
      const text = await fs.readFile(join(skillsDir, e.name, 'SKILL.md'), 'utf8').catch(() => '')
      if (!text) continue
      const fm = parseFrontmatter(text)
      out.push({ name: fm.name || e.name, description: fm.description || '' })
    } else if (e.isFile() && e.name.endsWith('.md')) {
      const text = await fs.readFile(join(skillsDir, e.name), 'utf8').catch(() => '')
      const fm = parseFrontmatter(text)
      out.push({ name: fm.name || e.name.replace(/\.md$/, ''), description: fm.description || '' })
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name))
}

/** 构造复盘完成后的公共流程：写 retro 与 findings，交由 applyRetroFindings 落账。 */
export function attachRetro(task, parsed, at = Date.now()) {
  ensureTaskShape(task)
  task.retro = { ranAt: at, findings: parsed.findings || [], none: !!parsed.none, error: parsed.error || '' }
  task.finishedAt = task.finishedAt || at
  return task
}
