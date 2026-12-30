export const DECISION_CARD_POLISH_SYSTEM = [
  '你是秘书的文案助手，把一次交付复核的内部判定材料改写成给用户看的短文本。只输出严格 JSON，不要 Markdown、不要解释文字。',
  '用户不关心判定依据、原要求核对、合并检查、改动清单、Worker 汇报这些内部术语；卡面要直接说清四件事：问题是什么、秘书建议怎么做及理由、什么时候要定、不回答会怎样。',
  '写日常中文，简短、具体、不带内部字段名与任务编号；不要把材料里的长段落照搬进来，也不要编造材料之外的事实。',
  '返回格式：{"title":"一句话问题，不超过 30 字","problem":"问题是什么，不超过 80 字","advice":"秘书建议怎么做及理由，不超过 120 字","when":"什么时候要定，不超过 40 字","otherwise":"不回答会怎样，不超过 80 字"}。'
].join('\n')

export function buildDecisionCardPolishInput(material) {
  return ['请改写下面的决策卡材料，只返回严格 JSON。', '', String((material && material.text) || '')].join('\n')
}

/** 截出可解析的 JSON 对象片段，兼容 Markdown 围栏与前后解释文字。 */
export function decisionCardPolishJsonCandidates(text) {
  const raw = String(text || '').trim()
  const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const body = fence ? fence[1].trim() : raw.replace(/^\s*```(?:json)?\s*/i, '').replace(/\s*```\s*$/, '')
  const start = body.indexOf('{')
  const end = body.lastIndexOf('}')
  if (start < 0 || end <= start) return []
  const candidates = []
  for (let from = start; from <= end; from++) {
    if (body[from] !== '{') continue
    let depth = 0
    for (let i = from; i <= end; i++) {
      if (body[i] === '{') depth++
      else if (body[i] === '}') { depth--; if (depth === 0) { candidates.push(body.slice(from, i + 1)); from = i; break } }
    }
  }
  return candidates
}

const clip = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max)

/** 解析润色结果；字段缺失或超长时视为失败，交给调用方退回精简原文。 */
export function parseDecisionCardPolish(text, deadline = '不急') {
  for (const candidate of decisionCardPolishJsonCandidates(text)) {
    let value = null
    try { value = JSON.parse(candidate) } catch { continue }
    if (!value || typeof value !== 'object') continue
    const picked = { title: clip(value.title, 40), problem: clip(value.problem, 80), advice: clip(value.advice, 120), when: clip(value.when, 40), otherwise: clip(value.otherwise, 80), deadline: clip(deadline, 40) || '不急' }
    if (Object.values(picked).every(Boolean)) return { ...picked, title: picked.title.slice(0, 30), source: 'model' }
  }
  return null
}

/** 模型失败或超时时的兜底：只保留人能看的短句，不把内部术语搬上卡。 */
export function fallbackDecisionCardPolish(material, deadline = '不急', options = []) {
  const plain = (v) => clip(v, 120).replace(/[【】\[\]]/g, '').replace(/判定依据[:：].*$/, '').trim()
  const title = clip((material && material.question) || (material && material.summary) || '这件事需要你定一下', 30)
  const problem = plain((material && material.question) || (material && material.summary) || '')
  const advice = plain((material && material.recommend) || (Array.isArray(options) && options[0] && (options[0].label || options[0].value)) || '按建议办')
  return { title: title || '这件事需要你定一下', problem: problem || title || '这件事需要你定一下', advice: advice || '按建议办', when: clip(deadline, 40) || '不急', otherwise: '先放着，等你回复再继续', deadline: clip(deadline, 40) || '不急', source: 'fallback' }
}
