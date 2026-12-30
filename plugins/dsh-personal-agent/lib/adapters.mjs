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

/** 纯文案/纯样式常量的派活补充说明：这类改动不附 dsh-restart，只做 8081 实测。 */
export const COPY_ONLY_UI_NOTE = '改动经 8081 实测即可，无需重启 8080。'

const COPY_UI_SCOPE_RE = /只(动|改|改这|调整|替换|换|是|涉及|保留|需要)|仅(动|改|调整|替换|是|限)|纯(文案|文字|样式)|只改.{0,12}(文案|文字|样式|颜色|字号|间距)|(把|将|删|去掉|修改|调整|替换)[^。；;\n]{0,30}(改成|改为|换成)|(文案|文字|标题|标签|按钮|样式)[^。；;\n]{0,6}(改成|改为|换成|精简|替换)/
const COPY_UI_POSITIVE_RE = /文案|文字|措辞|提示语|标题|徽标|标签|颜色|配色|色值|字号|间距|padding|margin|圆角|样式常量/
// 只拦「改运行期」的明确意图，避免把验收要求、并行提醒、边界声明里的字样误判成运行期改动。
const COPY_UI_RUNTIME_RE = /(改|修改|调整|变更|重构|新增|增加|实现|添加|接入|重写|修复).{0,12}(逻辑|行为|交互|接口|后端|请求|路由|功能|事件|监听|状态(?!屏)|流程|算法|计算|校验|存储|持久化)|(逻辑|行为|交互|接口|后端|请求|路由|功能).{0,6}(改|修改|调整|变更|重构|新增|增加|实现)/i
const COPY_UI_FILES_RE = /index\.js|lib\/|\.mjs\b|cordis\.patch\.yml|package\.json|\bfs\.|readstate|writestate|noteedit\b|state\.json|服务端|接口|\bapi\b/i
const COPY_UI_INVARIANT_RE = /不变|不改|不动|不改变|不涉及|不要改|不要动|别改|别动|不用改|无需改|不碰|保持原|不影响|仍走原|仍然走原|仍在|保留/
const COPY_UI_CONTEXT_RE = /并行|另一个|其他任务|别的任务|先重读|重读最新|请先读|不覆盖|别覆盖|仍在|保留|确认.*仍在/
// 「不要重启/不 git push/不写 state.json」这类禁令句是边界，不是要改这些文件。
const COPY_UI_FORBID_RE = /^(?:\s*[-*]?\s*)?(?:不要|不可|不能|禁止|别|无需|不用|不允许)/
const COPY_UI_STRONG_SCOPE_RE = /只(动|改|修改|调整|改这|碰)[^。；;\n]{0,20}client\.js|仅(动|改|修改|调整)[^。；;\n]{0,20}client\.js|纯(前端)?(文案|文字|样式)|(按钮|标题|标签|文案|文字|样式)[^。；;\n]{0,8}(微调|替换)|文案.{0,8}(微调|替换|修改|调整)/

/** 去掉「后端/行为不变：…」「不要动…」这类声明边界的从句，只留真正的改动要求。 */
function stripInvariantClauses(text) {
  return String(text || '').split(/[\n。；;！？!?]/).filter(seg => !COPY_UI_INVARIANT_RE.test(seg) && !COPY_UI_FORBID_RE.test(seg)).join('。')
}

/**
 * 是否为「纯文案/纯样式常量」的 client.js 改动：只命中前端 client.js，有明确的文案/样式常量与「只改」范围，
 * 且去掉不改…的声明后没有改动运行期逻辑/接口/其它代码文件的意图。拿不准一律返回 false（保守附 dsh-restart）。
 */
export function isCopyOnlyClientChange(task = {}) {
  const text = [task.title, task.goal, task.detail, task.plan, task.briefSlice, ...(Array.isArray(task.steps) ? task.steps : [])].filter(Boolean).join(' ').toLowerCase()
  if (!/client\.js/.test(text)) return false
  if (!COPY_UI_POSITIVE_RE.test(text)) return false
  if (!COPY_UI_SCOPE_RE.test(text)) return false
  const strongScope = COPY_UI_STRONG_SCOPE_RE.test(text)
  // 动作句 = 去掉边界声明和并行提醒后的部分；只有动作句里出现运行期/其它代码文件意图才算非纯文案。
  const actionText = stripInvariantClauses(text).split(/[\n。；;！？!?]/).filter(seg => !(strongScope && COPY_UI_CONTEXT_RE.test(seg)) && !COPY_UI_CONTEXT_RE.test(seg)).join('。')
  if (COPY_UI_RUNTIME_RE.test(actionText)) return false
  if (COPY_UI_FILES_RE.test(actionText)) return false
  if (!strongScope && /index\.js|lib\/|\.mjs\b|cordis\.patch\.yml|package\.json/.test(actionText)) return false
  return true
}

/**
 * 按任务类型挑出该带上的 skill（显式附带，不靠语义召回）。纯函数，供任务建好后调用。
 * 规则：
 * 1. 显式指定（task.skills / task.skillTags）优先：大小写不敏感、去重、只保留 catalog 中存在的名字，最多 limit 个；
 *    纯文案/纯样式常量改动即使显式带了 dsh-restart 也去掉，只保留 ui。
 * 2. 未显式指定时按任务文本和改动范围确定性判断：
 *    - 纯静态文档（.md/.html/图片/文档脚本，且不含运行期插件代码）→ 不带任何 skill；
 *    - 仅改插件 client.js（如 plugins/<name>/client.js）的纯文案/纯样式常量（见 isCopyOnlyClientChange）→ 只带 ui，不附 dsh-restart；
 *    - 其它界面/前端改动（client.js、界面、UI、页面、样式、排版、窄屏、状态屏、组件、前端、CSS、布局等）→ ui + dsh-restart；
 *    - 插件运行期代码/配置（index.js、lib/*.mjs、cordis.patch.yml、package.json、插件、提示词等）→ dsh-restart；
 *    - awesome-dsh-plugin-submit / gongfeng-cli / tapd-cli 只在任务明确提到对外提交插件、工蜂/Git 仓库操作、TAPD 时才带。
 */
export function pickSkillsFor(task = {}, catalog = [], limit = 4) {
  const max = Math.max(0, Number(limit) || 0)
  if (!max) return []
  const byName = new Map()
  for (const skill of Array.isArray(catalog) ? catalog : []) {
    const name = String(skill?.name || '').trim()
    if (name && !byName.has(name.toLowerCase())) byName.set(name.toLowerCase(), name)
  }
  const pick = (wanted) => {
    const out = []
    const seen = new Set()
    for (const raw of wanted) {
      const key = String(raw || '').trim().toLowerCase()
      if (!key || seen.has(key) || !byName.has(key)) continue
      seen.add(key)
      out.push(byName.get(key))
      if (out.length >= max) break
    }
    return out
  }
  const copyOnlyUi = isCopyOnlyClientChange(task)
  const explicit = [
    ...(Array.isArray(task.skills) ? task.skills : []),
    ...(Array.isArray(task.skillTags) ? task.skillTags : [])
  ]
  if (explicit.length) return pick(copyOnlyUi ? ['ui'] : explicit)

  const text = [task.title, task.goal, task.detail, task.plan, task.briefSlice, ...(Array.isArray(task.steps) ? task.steps : [])].filter(Boolean).join(' ').toLowerCase()
  const uiRe = /client\.js|界面|\bui\b|页面|样式|排版|窄屏|状态屏|组件|前端|css|布局|配色|视觉|按钮|弹窗|侧栏|侧边栏/
  const strongRuntimeRe = /index\.js|lib\/[\w.-]+\.mjs|cordis\.patch\.yml|package\.json|提示词|prompt|派活|worker/i
  const docRe = /\.md\b|\.markdown\b|\.html?\b|文档|html|图片|\.png\b|\.jpe?g\b|\.svg\b|文案|标题/
  const runtimeRe = /插件|配置|工具|脚本|后端|接口|服务端/

  // 纯文案/纯样式常量：只留 ui，不附 dsh-restart；提交/仓库/需求类 skill 只有在本次改动确实涉及它们时才带。
  if (copyOnlyUi) return pick(['ui'])

  const wanted = []
  const hasUi = uiRe.test(text)
  const hasStrongRuntime = strongRuntimeRe.test(text)
  const isDocOnly = docRe.test(text) && !hasStrongRuntime && !hasUi
  if (hasUi) {
    wanted.push('ui', 'dsh-restart')
  } else if (!isDocOnly && (hasStrongRuntime || runtimeRe.test(text))) {
    wanted.push('dsh-restart')
  }

  if (/awesome-dsh-plugin|提交.{0,12}插件|插件.{0,12}提交|上架|策展|注册表/.test(text)) wanted.push('awesome-dsh-plugin-submit')
  if (/工蜂|gongfeng|git\s*(仓库|操作|push|commit|merge|mr|分支|提交|合并)|merge\s*request|pull\s*request|\bmr\b/i.test(text)) wanted.push('gongfeng-cli')
  if (/tapd/i.test(text)) wanted.push('tapd-cli')

  return pick(wanted)
}

/** 复盘输出的校验与归一：只认十条维度、三类发现；最多保留最值得改的两条。 */
export const RETRO_DIMENSIONS = ['结果', '理解', '路径', '工具', '上下文', '判断', '稳定', '等待', '交付', '沉淀']
export const RETRO_TYPES = ['走了弯路', '方案可以更优', '下次可以更省力']
export const CARD_LIMITS = { title: 24, action: 60, why: 120, optionLabel: 24 }
export const CARD_OPTION_VALUES = ['accept', 'reject']

function cardText(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim()
}

/** 按字符上限截断；超长时优先收在最近的句读处，不把尾巴硬切成半个词。 */
export function clipCardText(value, max) {
  const text = cardText(value)
  if (text.length <= max) return text
  const head = text.slice(0, max + 1)
  const cut = Math.max(head.lastIndexOf('，'), head.lastIndexOf('。'), head.lastIndexOf('；'), head.lastIndexOf('、'), head.lastIndexOf('：'), head.lastIndexOf(' '))
  if (cut >= Math.floor(max * 0.6)) return head.slice(0, cut).replace(/[，。；、：\s]+$/, '')
  return text.slice(0, max).replace(/[，。；、：\s]+$/, '')
}

/** 从旧字段兜底派生动作句标题：去掉套话前缀，取第一句，按边界截断。 */
export function cardTitleFromSuggestion(suggestion) {
  const raw = cardText(suggestion).replace(/^(采纳这一条改进|建议|改进建议)[:：]\s*/, '')
  const sentence = raw.split(/(?<=[。！？!?])/)[0] || raw
  return clipCardText(sentence.replace(/[。！？!?]+$/, ''), CARD_LIMITS.title) || clipCardText(raw, CARD_LIMITS.title)
}

/** 语义化选项：默认 accept（采纳派活）/ reject（不改：只忽略这一条，不通知秘书也不封禁维度）。旧版 later/never 不再生成，仅保留旧数据/API 兼容读取。 */
export function semanticCardOptions(isTool, custom) {
  const defaults = [
    { label: '采纳', value: 'accept' },
    { label: '不改', value: 'reject' }
  ]
  const byValue = new Map()
  for (const o of Array.isArray(custom) ? custom : []) {
    if (!o || typeof o !== 'object') continue
    const value = String(o.value || '').trim()
    if (!CARD_OPTION_VALUES.includes(value) || byValue.has(value)) continue
    const label = clipCardText(o.label, CARD_LIMITS.optionLabel)
    if (label) byValue.set(value, { label, value })
  }
  return defaults.map(d => byValue.get(d.value) || d).map(o => o.value === 'reject' ? { ...o, label: '不改' } : o.value === 'accept' ? { ...o, label: '采纳' } : o)
}

export function normalizeCardOptions(raw) {
  const byValue = new Map()
  for (const o of Array.isArray(raw) ? raw : []) {
    if (!o || typeof o !== 'object') continue
    const value = String(o.value || '').trim()
    if (!CARD_OPTION_VALUES.includes(value) || byValue.has(value)) continue
    const label = value === 'reject' ? '不改' : clipCardText(o.label, CARD_LIMITS.optionLabel)
    if (label) byValue.set(value, { label, value })
  }
  return byValue.size ? CARD_OPTION_VALUES.filter(v => byValue.has(v)).map(v => byValue.get(v)) : []
}

/** 把一条复盘发现整理成给用户看的建议卡：标题动作句 / 怎么做 / 为什么 / 语义化选项。 */
export function buildSuggestionCard(finding = {}, options = {}) {
  const isTool = !!options.isTool
  const suggestion = cardText(finding.suggestion)
  const title = clipCardText(finding.cardTitle, CARD_LIMITS.title) || cardTitleFromSuggestion(suggestion)
  const action = clipCardText(finding.cardAction, CARD_LIMITS.action) || clipCardText(finding.how || cardTitleFromSuggestion(suggestion), CARD_LIMITS.action)
  const why = clipCardText(finding.cardWhy, CARD_LIMITS.why) || clipCardText(finding.basis || finding.gap || '', CARD_LIMITS.why)
  return {
    card: { title, action, why, evidence: clipCardText(finding.evidence, 400) },
    options: semanticCardOptions(isTool, finding.cardOptions)
  }
}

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
    const item = {
      dimension, type, evidence: String(f.evidence || '').slice(0, 400), suggestion: text.slice(0, 500), target: String(f.target || 'skill').slice(0, 20), shared: !!f.shared,
      basis: String(f.basis || '').slice(0, 300), gap: String(f.gap || '').slice(0, 300), benefit: String(f.benefit || '').slice(0, 300), how: String(f.how || '').slice(0, 300), risk: String(f.risk || '').slice(0, 300),
      cardTitle: clipCardText(f.cardTitle, CARD_LIMITS.title) || cardTitleFromSuggestion(text),
      cardAction: clipCardText(f.cardAction, CARD_LIMITS.action) || clipCardText(f.how || cardTitleFromSuggestion(text), CARD_LIMITS.action),
      cardWhy: clipCardText(f.cardWhy, CARD_LIMITS.why) || clipCardText(f.basis || f.gap || '', CARD_LIMITS.why)
    }
    const cardOptions = normalizeCardOptions(f.cardOptions)
    if (cardOptions.length) item.cardOptions = cardOptions
    findings.push(item)
    if (findings.length >= 2) break
  }
  return { ranAt: Date.now(), findings, none: findings.length === 0 }
}
