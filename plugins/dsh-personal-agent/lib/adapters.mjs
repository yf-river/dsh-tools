/** 适配器接口与内置实现的挂载点：内核只通过注册表调用来源、执行者、沉淀去向与呈现。 */
import { createAdapterRegistry, ADAPTER_KINDS } from './core.mjs'

export { ADAPTER_KINDS }

/** 默认注册表。每一项的契约见各 handle 函数：入参是标准记录，出参是标准结果。 */
export function createDefaultRegistry() {
  return createAdapterRegistry()
}

/** 来源适配器（dsh-session）：把一条外部发生的事翻译成标准任务记录（未入账）。 */
export function makeTaskFromSource(source, input = {}) {
  const now = input.at || Date.now()
  return {
    id: input.id || ('t' + now + Math.floor(Math.random() * 1000)),
    title: String(input.title || '未命名任务').slice(0, 120), state: input.state || 'todo', flag: input.flag || 'wait', flagText: input.flagText || '待办',
    sub: String(input.sub || '').slice(0, 160), detail: String(input.detail || '').slice(0, 600), goal: input.goal || '', steps: Array.isArray(input.steps) ? input.steps : [],
    owner: 'ai', kind: 'work', parentTaskId: '', childIds: [], waiting: { on: null, since: 0, parentTaskId: '' },
    source: { adapter: source || 'dsh-session', ref: input.ref || '', at: now }, executor: { adapter: 'dsh-worker', ref: '' },
    skills: Array.isArray(input.skills) ? input.skills.slice() : [], events: [{ type: 'created', at: now }], learning: [], retro: null, createdAt: now
  }
}

/** 沉淀去向权限：skill 且私有 → 自动；共享 skill、提示词、规则、偏好、工具 → 需你确认。 */
export function decideSink(finding = {}) {
  const kind = String(finding.target || finding.kind || '').trim()
  const shared = !!finding.shared
  if (kind === 'skill') return { sink: 'dsh-skill', permission: shared ? 'confirm' : 'auto', scope: shared ? 'shared' : 'private' }
  if (kind === 'prompt') return { sink: 'dsh-prompt', permission: 'confirm', scope: 'private' }
  if (kind === 'preference') return { sink: 'openviking-preference', permission: 'confirm', scope: 'private' }
  if (kind === 'tool') return { sink: 'tool-proposal', permission: 'confirm', scope: 'private' }
  if (kind === 'rule') return { sink: 'dsh-rule', permission: 'confirm', scope: 'private' }
  return { sink: 'dsh-skill', permission: 'confirm', scope: 'private' }
}

/** 按能力标签挑出该带上的 skill（显式附带，不靠语义召回）。纯函数，供任务建好后调用。 */
export function pickSkillsFor(task = {}, catalog = [], limit = 4) {
  const tags = []
  const text = [task.title, task.goal, task.detail, ...(Array.isArray(task.steps) ? task.steps : [])].join(' ').toLowerCase()
  const want = Array.isArray(task.skillTags) && task.skillTags.length ? task.skillTags : null
  const out = []
  for (const skill of catalog) {
    const name = String(skill.name || '').toLowerCase()
    const desc = String(skill.description || '').toLowerCase()
    let hit = false
    if (want) hit = want.some(tag => String(tag).toLowerCase() === name)
    else if (name && text.includes(name)) hit = true
    else if (desc) { for (const kw of desc.split(/[，,。.;；:：\s]+/).filter(w => w.length >= 2)) { if (text.includes(kw)) { hit = true; break } } }
    if (hit) out.push(String(skill.name))
    if (out.length >= limit) break
  }
  return out
}

/** 复盘输出的校验与归一：只认十条维度、三类发现；最多保留最值得改的两条。 */
export const RETRO_DIMENSIONS = ['结果', '理解', '路径', '工具', '上下文', '判断', '稳定', '等待', '交付', '沉淀']
export const RETRO_TYPES = ['走了弯路', '方案可以更优', '下次可以更省力']
export function normalizeRetro(json) {
  if (!json || typeof json !== 'object') return { ranAt: Date.now(), findings: [], none: true, error: 'bad_output' }
  if (json.none === true) return { ranAt: Date.now(), findings: [], none: true }
  const raw = Array.isArray(json.findings) ? json.findings : []
  const findings = []
  for (const f of raw) {
    if (!f || typeof f !== 'object') continue
    const dimension = RETRO_DIMENSIONS.includes(String(f.dimension || '').trim()) ? String(f.dimension).trim() : '结果'
    const type = RETRO_TYPES.includes(String(f.type || '').trim()) ? String(f.type).trim() : '方案可以更优'
    const text = String(f.suggestion || f.text || '').trim()
    if (!text) continue
    findings.push({
      dimension, type, evidence: String(f.evidence || '').slice(0, 400), suggestion: text.slice(0, 500), target: String(f.target || 'skill').slice(0, 20), shared: !!f.shared,
      basis: String(f.basis || '').slice(0, 300), gap: String(f.gap || '').slice(0, 300), benefit: String(f.benefit || '').slice(0, 300), how: String(f.how || '').slice(0, 300), risk: String(f.risk || '').slice(0, 300)
    })
    if (findings.length >= 2) break
  }
  return { ranAt: Date.now(), findings, none: findings.length === 0 }
}
