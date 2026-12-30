/** 复盘的两把尺子：外部最佳实践（AI 世界知识）与内部已知情况（系统已有）。纯函数生成提示词与收集轨迹摘要。 */
import { RETRO_DIMENSIONS, RETRO_TYPES, normalizeRetro } from './adapters.mjs'

/** 从任务记录和 Worker 报告拼出这次任务的轨迹摘要（压缩到可读的短文本）。 */
export function summarizeTrace(task = {}, extra = {}) {
  const events = Array.isArray(task.events) ? task.events : []
  const byType = {}
  for (const e of events) byType[e.type] = (byType[e.type] || 0) + 1
  const lines = []
  lines.push('任务：' + task.title)
  if (task.goal) lines.push('目标：' + task.goal)
  if (task.detail) lines.push('说明：' + String(task.detail).slice(0, 500))
  if (Array.isArray(task.steps) && task.steps.length) lines.push('建议步骤：' + task.steps.join(' → '))
  lines.push('状态轨迹：' + (task.state || '') + ' / ' + (task.flagText || '') + '；事件计数：' + JSON.stringify(byType))
  if (Array.isArray(task.progress) && task.progress.length) lines.push('最近动作：' + task.progress.slice(-10).map(p => p.text).join('；'))
  if (task.report) lines.push('Worker 汇报：' + String(task.report).slice(0, 1200))
  if (task.error) lines.push('错误：' + String(task.error).slice(0, 400))
  if (Array.isArray(task.autoAnswers) && task.autoAnswers.length) lines.push('自动代答次数：' + task.autoAnswers.length + '；问题：' + task.autoAnswers.map(a => a.question).slice(0, 3).join('；'))
  if (Array.isArray(task.skills) && task.skills.length) lines.push('派活时附带的 skill：' + task.skills.join('、'))
  const createdAt = task.createdAt || 0
  if (createdAt && task.finishedAt) lines.push('耗时：' + Math.round((task.finishedAt - createdAt) / 1000) + ' 秒')
  if (extra.workerSummary) lines.push('Worker 轨迹补充：' + String(extra.workerSummary).slice(0, 1200))
  if (extra.humanTimeMs) lines.push('等人耗时：' + Math.round(extra.humanTimeMs / 1000) + ' 秒')
  return lines.join('\n')
}

/** 复盘提示词：一个独立上下文的评估者，两把尺子对照，输出 JSON。 */
export function buildRetroPrompt(task, context = {}) {
  const system = [
    '你是复盘评估者，独立于执行这次任务的 Worker。任务结束后回看它的轨迹与产出，找出最值得改的一两个点。',
    '用两把尺子对照：',
    '第一把尺子——外部最佳实践：凭你的世界知识（必要时联网查证），这件事在成熟做法里应该怎么做、标准路径、常见坑、好的标准长什么样。',
    '第二把尺子——内部已知情况：我们系统已有的 skill、工具、规则、过往教训（下方提供）与这次真实轨迹。',
    '三类发现都可提，不必等反复出现：走了弯路（过程对照最佳实践）、方案可以更优（结果对照）、下次可以更省力（哪怕这次没错，也存在更省力的新工具或新做法）。',
    '十个维度：' + RETRO_DIMENSIONS.join('、') + '。',
    '每条发现给出：dimension（上面之一）、type（' + RETRO_TYPES.join(' / ') + '）、evidence（轨迹或产物里具体哪一步、花了多少）、suggestion（一句话改进）、target（skill / prompt / preference / rule / tool，表示这条该落到哪里）、shared（是否涉及改共享 skill，默认 false）、basis（依据哪条最佳实践或事实）、gap（现状差在哪）、benefit（改了具体好在哪：省几步/多少时间/多少返工）、how（大概怎么做）、risk（有什么风险）。',
    '每条发现还要另外给用户看的四段：',
    'cardTitle：动作句，≤24 个汉字，动词开头，能单独读懂，不要「采纳这一条改进：」「建议：」之类套话，不要把句子截到半个词（例：「重启判断照 dsh-restart 清单走」）。',
    'cardAction：≤60 个汉字，一句话说清改哪里、改成什么，像给执行者的交代（例：「在 dsh-restart skill 的「验证」节加一份固定收尾清单，不新建命令」）。',
    'cardWhy：1-2 句，说收益 + 现状或出处，不放轨迹细节，不提「这次」「刚才」和耗时（例：「现在 skill 只写了重启后检查 8080 能访问，缺重启前判断和收尾清单，Worker 只能手工探测」）。',
    'cardOptions（可选）：默认主操作文案不合适时才给，格式 [{label, value}]，value 只能是 accept / reject 之一，label ≤24 字；reject 固定显示「不改」（只忽略这一条，不通知秘书、不封禁维度），不再提供「先放着」「以后同类不再提」；合适就不给，用默认文案。',
    '没有值得改的就返回 {"none":true}，不要为提而提；最多两条。只输出一个 JSON 对象：{"findings":[...]} 或 {"none":true}。'
  ].join('\n')
  const user = [
    '【这次的轨迹】', summarizeTrace(task, context)
  ]
  if (context.window) user.push('【同一时间窗里还在发生什么】', String(context.window))
  user.push('【系统已知情况】', context.known || '（无：还没有可用的 skill 清单或过往教训）')
  return { system, user: user.join('\n') }
  return { system, user }
}

/** 解析模型返回的复盘 JSON；非法时返回带 error 的空结果。 */
export function parseRetro(text) {
  if (!text || typeof text !== 'string') return normalizeRetro(null)
  let raw = text.trim()
  const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/i)
  if (fence) raw = fence[1].trim()
  const start = raw.indexOf('{'); const end = raw.lastIndexOf('}')
  if (start < 0 || end <= start) return normalizeRetro(null)
  try { return normalizeRetro(JSON.parse(raw.slice(start, end + 1))) } catch { return normalizeRetro(null) }
}
