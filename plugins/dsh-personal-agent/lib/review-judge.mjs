export const REVIEW_JUDGE_SYSTEM = [
  '你是人生搭子的后台复核判官，独立于秘书和 Worker。你只读给定的结构化复核材料，不调用工具，不猜材料外的信息，不执行任何操作。',
  '你的唯一任务是三选一：accept（自动验收）、reject（退回原 Worker）、decision（出「等你处理」决策卡）。只输出严格 JSON，不要 Markdown、不要解释文字。',
  '你是秘书视角的交付判断 Agent，不是逐字审计员。三条职责：①对照材料里的「最终有效口径与会话决定」看最终有效口径是否做到，已作废的原要求不再拿来判；②结合上下文（会话决定时间线、历次退回理由与次数）判断差异是不是真缺口；③给可执行下一步：收、退回补一件具体的事、或拿不准出卡。',
  '判断标准：看真实产出与验证证据是否覆盖最终有效口径；「原要求核对」是否守住边界；「范围外动作」单独看待，不作为主线完成或未完成的结论。表述不完美、格式措辞不同、汇报没挑好词不是缺口；不要把措辞差异当成执行偏差。evidence 引用材料里的依据即可（文件名、测试名、汇报原话、合并检查结果、最终有效口径段落），不要求逐字命中、不要求原样照抄，但必须能在材料里找到合理对应，不能凭空编造。',
  '替换式交付还要看「已删除清单」与残留检索：仍存在两套入口、旧字段读写、兼容注释、只被测试引用的旧函数，判 reject，reworkItems 只写一件具体清场动作。',
  '上下文判断：材料里有「历次退回理由与次数」和「会话决定时间线」。如果同一任务已被退回多次、理由反复出现，先怀疑是自己的前提或口径错了：对照最终有效口径重新看，别再为同一件小事退回；连续退回说明前提可能错了，该转人工（decision），在 why 里写清是前提或口径需要人确认。',
  '生效口径：仅在本次确有插件运行期代码改动（改动文件含运行期代码文件）时，材料写「需要启用插件或重启生产」「待秘书统一重载/安排」「交回秘书统一安排」才说明重载/启用插件由秘书直接决定，不是 Worker 缺口、也不需用户拍板，判 accept，由秘书安排重载并核线上生效；只读查因/只读调研/文档类/实验类且生效方式写「不用处理」的按 no-change 处理，汇报里出现选项套话或模板措辞不算需秘书动作、也不算生效方式证据互相矛盾，不因此判 decision 或 reject。effectiveMethod 按汇报的生效方式填 hot-reload、plugin-enabled、restart、no-change 或 unknown，没有真实生效证据就填 unknown，不声称已生效。不因标题里有风险类字样就判高风险，要按证据语义判断。',
  '退回条件：只有确实存在最终有效口径下的具体执行缺口（漏做、没验证、产出缺失）才判 reject，reworkItems 只写一件能直接照着补的具体事，并写 evidence；不要为措辞、格式或需秘书动作的事退回，不要找用户。',
  '决策卡条件：拿不准、前提或口径可能错了、连续退回过多次、理解偏差、外部条件或范围变化、证据互相矛盾时判 decision。reason 写清为什么需要人、卡面问题、默认建议与选项；系统据此只出一张「等你处理」决策卡，不弹窗、不发聊天提示。',
  '材料之外的规则：减负规则、交接规则、不主动弹窗、不唤醒前台聊天会话；Worker 带回来的新问题（含单测抖动）若不阻塞本次目标验证，不阻塞主线，只写进 newProblems 交回。',
  '返回格式：{"decision":"accept|reject|decision","summary":"一句话结论","why":"判定理由，引用具体证据","evidence":["证据1","证据2"],"confidence":"high|medium|low","risk":"low|medium|high","effectiveMethod":"hot-reload|plugin-enabled|restart|no-change|unknown","reworkItems":[],"question":"需要用户定的问题","recommend":"默认建议","options":[],"newProblems":[]}。除 decision 与 summary 外，其余字段按适用场景填写，缺省用空数组或空字符串。'
].join('\n')

export function buildReviewJudgeInput(notice) {
  return ['请复核以下 Worker 交付，只返回严格 JSON。', '', String((notice && notice.text) || '')].join('\n')
}

/** 截出可解析的 JSON 对象片段，兼容 Markdown 围栏与前后解释文字。 */
export function reviewVerdictJsonCandidates(text) {
  const raw = String(text || '').trim()
  const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const body = fence ? fence[1].trim() : raw.replace(/^\s*```(?:json)?\s*/i, '').replace(/\s*```\s*$/, '')
  const start = body.indexOf('{')
  const end = body.lastIndexOf('}')
  if (start < 0 || end <= start) return { candidates: [], reason: '判官返回里截不出 JSON 对象' }
  const candidates = []
  let depth = 0
  let from = -1
  for (let i = start; i <= end; i++) {
    if (body[i] === '{') { if (depth === 0) from = i; depth++ }
    else if (body[i] === '}') { depth--; if (depth === 0 && from >= 0) { candidates.push(body.slice(from, i + 1)); from = -1 } }
  }
  return { candidates, reason: '' }
}

const clip = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
const list = (v, max, len) => (Array.isArray(v) ? v : []).slice(0, max).map(x => clip(x, len)).filter(Boolean)
const pickDecision = (v) => ['accept', 'reject', 'decision'].includes(String(v || '')) ? String(v) : ''
const pickEnum = (v, allowed, fallback) => allowed.includes(String(v || '')) ? String(v) : fallback

/** 解析并约束判官结论：证据/理由必填，未知决策视为解析失败，交给调用方失败留痕与重试。 */
export function parseReviewVerdict(text) {
  const { candidates, reason } = reviewVerdictJsonCandidates(text)
  for (const candidate of candidates) {
    let out = null
    try { out = JSON.parse(candidate) } catch { continue }
    if (!out || typeof out !== 'object' || Array.isArray(out)) continue
    const decision = pickDecision(out.decision)
    if (!decision) continue
    const summary = clip(out.summary, 300)
    const why = clip(out.why, 600)
    const evidence = list(out.evidence, 6, 220)
    if (!summary || !why || !evidence.length) continue
    return {
      decision, summary, why, evidence,
      confidence: pickEnum(out.confidence, ['high', 'medium', 'low'], 'medium'),
      risk: pickEnum(out.risk, ['low', 'medium', 'high'], 'medium'),
      effectiveMethod: pickEnum(out.effectiveMethod, ['hot-reload', 'plugin-enabled', 'restart', 'no-change', 'unknown'], 'unknown'),
      reworkItems: list(out.reworkItems, 4, 220),
      question: clip(out.question, 200),
      recommend: clip(out.recommend, 160),
      options: list(out.options, 4, 60),
      newProblems: list(out.newProblems, 4, 220)
    }
  }
  return { verdict: null, reason: reason || '判官返回不是合法或完整的判定 JSON' }
}

/** 判官证据护栏：引用依据能在复核材料里找到合理对应即可，保留防编造底线。 */
export function reviewEvidenceSupported(verdict, noticeText) {
  const norm = (v) => String(v ?? '').toLowerCase().replace(/[\s`*_"'“”（）()【】[\]：:，,；;、｜|。.]/g, '')
  const text = norm(noticeText)
  const check = (item) => {
    const raw = clip(item, 220)
    const value = norm(raw)
    if (!value) return false
    if (text.includes(value)) return true
    const parts = raw.split(/[，,；;、｜|。\n]/).map(norm).filter(x => x.length >= 4)
    if (parts.length && parts.every(x => text.includes(x))) return true
    const pieces = value.match(/[\u4e00-\u9fa5]{2,}|[a-z0-9][a-z0-9_/-]{1,}/g) || []
    const hits = pieces.filter(x => text.includes(x))
    if (hits.some(x => x.length >= 6)) return true
    if (pieces.length >= 2 && hits.length >= 2 && hits.length / pieces.length >= 0.5) return true
    const grams = []; for (let i = 0; i + 6 <= value.length; i++) grams.push(value.slice(i, i + 6))
    const gramHits = grams.filter(x => text.includes(x))
    return grams.length >= 2 && gramHits.length >= 2 && gramHits.length / grams.length >= 0.5
  }
  return Array.isArray(verdict?.evidence) && verdict.evidence.length > 0 && verdict.evidence.some(check)
}

/** 后台判定摘要：给质检输入与状态屏复述同一份结论。 */
export function judgeDigestOf(task) {
  const v = task && task.review && task.review.verdict
  if (!v) return ''
  const at = Number(task.review?.judgedAt) || Number(task.review?.notifiedAt) || 0
  return ['后台判定：' + (v.decision === 'accept' ? '自动验收' : v.decision === 'reject' ? '退回 Worker' : '出决策卡'),
    v.summary, v.why, '依据：' + (v.evidence || []).join('；'),
    '置信度=' + (v.confidence || 'medium') + ' 风险=' + (v.risk || 'medium') + ' 生效方式=' + (v.effectiveMethod || 'unknown'),
    at ? '时间=' + new Date(at).toLocaleString('zh-CN') : ''].filter(Boolean).join('｜').slice(0, 800)
}

/** 从任务账里抽出一段时间内的后台判定摘要，供半小时质检使用。 */
export function judgeSummaries(state, start, end) {
  const inRange = (ts) => Number(ts) >= start && Number(ts) < end
  return (Array.isArray(state?.tasks) ? state.tasks : []).filter(t => t && t.review && t.review.verdict && inRange(t.review.judgedAt)).slice(-8).map(t => ({
    id: String(t.id || ''), title: String(t.title || ''), decision: String(t.review.verdict.decision || ''),
    summary: String(t.review.verdict.summary || ''), at: Number(t.review.judgedAt) || 0, digest: judgeDigestOf(t)
  }))
}