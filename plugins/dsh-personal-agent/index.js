/**
 * dsh-personal-agent host half: persistent state, HTTP surface for the
 * Web client, and the secretary's LLM-backed conversation.
 *
 * The state file lives under the profile's DSH home so 8080 and 8081 never
 * share data. Every mutation is synchronous on one in-memory object and
 * persisted atomically; the browser half renders only what the server returns.
 */
import { promises as fs } from 'node:fs'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { createSeed, ensureState, snapshot, resolveDecision, parkDecision, acceptTask, rerunTask, approveApproval, rejectApproval, processDeferredGate, processReminders, addLedger, addLedgerIfAbsent, addActionLedger, pendingDecisions, memoryAsks, pendingApprovals, expiredApprovals, verifyingTasks, runningTasks, recOption, gateState, isExpired, nowMinutes, minutesSinceLastNow, ensureStream, streamOf, focusItems, addFocusItem, removeFocusItem, completeFocusItem, processWaits } from './lib/core.mjs'
import { ensureTaskShape, addTaskEvent, createHumanTask, answerHumanTask } from './lib/core.mjs'
import { CONSULT_SPECIALTIES, consultSpecialty, activeConsultations, findConsultationBySession, createConsultationRecord, reopenConsultationRecord, endConsultationRecord } from './lib/core.mjs'
import { findOpenHumanTaskForText, writeLocalSkill, readLocalSkill, deleteLocalSkill, listLocalSkills, attachRetro } from './lib/integration.mjs'
import { createDefaultRegistry, pickSkillsFor, decideSink, makeTaskFromSource } from './lib/adapters.mjs'
import { applyRetroFindings, recordSuggestionFeedback, shouldSkipSuggestion } from './lib/learning.mjs'
import { buildRetroPrompt, parseRetro } from './lib/retro.mjs'
import { projectEvents, metricsOf } from './lib/chat.mjs'

export const name = 'dsh-personal-agent'
export const inject = ['agents', 'sessionController', 'workspaceRegistry', 'permissionPresets', 'sessionPersistence']

const DEFAULTS = { provider: 'codebuddy', model: 'deepseek-v4.1-flash', reasoningEffort: 'low', preset: 'ptc', routePrefix: '/plugin/dsh-personal-agent', stateFile: '', workspace: '/data/ida/ai/secretary-workspace' }
const NO_OP_TOOL = Object.freeze({ name: 'noop', description: 'No action is needed. Do not call this tool; answer in plain text.', parameters: { type: 'object', additionalProperties: false, properties: {} } })

function homeDir() {
  return process.env.DSH_HOME || join(process.env.HOME || '/root', '.dsh')
}

function resolveConfig(config = {}) {
  return { ...DEFAULTS, ...(config || {}), stateFile: config?.stateFile || join(homeDir(), 'personal-agent', 'state.json') }
}

function localSkillsDir() {
  return join(homeDir(), 'skills')
}

function consultLabel(id) {
  const sp = consultSpecialty(id)
  return sp ? sp.label : String(id || '专业咨询')
}

function clockOf(ts) {
  const d = new Date(Number(ts) || Date.now())
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0')
}

async function readState(file) {
  try {
    const text = await fs.readFile(file, 'utf8')
    return ensureState(JSON.parse(text))
  } catch (error) {
    if (error && error.code === 'ENOENT') return createSeed()
    throw error
  }
}

async function writeState(file, state) {
  await fs.mkdir(dirname(file), { recursive: true })
  const tmp = file + '.' + process.pid + '.tmp'
  await fs.writeFile(tmp, JSON.stringify(state, null, 2), 'utf8')
  await fs.rename(tmp, file)
}

function stripState(state) {
  return snapshot(state)
}

/** Compose the compact state digest the model sees. Never includes full chat. */
export function stateDigest(state) {
  const lines = []
  const g = gateState(state)
  const now = new Date()
  lines.push('现在时间：' + now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getDate()).padStart(2, '0') + ' ' + String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0') + '；' + (g.held ? '安静/超限中，主动打扰被按住' : '可以正常打扰'))
  lines.push('闸门：安静时段 ' + state.gateSettings.quietStart + '-' + state.gateSettings.quietEnd + '，冷却 ' + state.gateSettings.cooldownMin + ' 分钟，每日上限 ' + state.gateSettings.dailyLimit + '，今天已主动提醒 ' + state.nowDelivered + ' 条')
  lines.push('运行中：' + (runningTasks(state).map(t => t.title + '（' + (t.currentActivity || t.sub) + '）').join('；') || '无'))
  const stalledTasks = state.tasks.filter(t => t.state === 'doing' && t.flag === 'wait' && t.flagText !== '等你')
  lines.push('卡住了（等用户处理）：' + (stalledTasks.map(t => t.title + '（' + (t.error || t.sub || t.flagText) + '）').join('；') || '无'))
  const recentReports = state.tasks.filter(t => t.report).slice(-4)
  if (recentReports.length) lines.push('Worker 最近汇报：' + recentReports.map(t => '「' + t.title + '」' + String(t.report).slice(0, 220).replace(/\n+/g, ' ')).join(' || '))
  lines.push('派给你的任务：' + (state.tasks.filter(t => t.owner === 'human' && t.status === 'open').map(t => t.title + '（' + (t.kind || 'decision') + '）').join('；') || '无'))
  lines.push('待你决定：' + (pendingDecisions(state).concat(memoryAsks(state)).map(d => d.title + '[' + d.status + ']').join('；') || '无'))
  lines.push('待你审批：' + (pendingApprovals(state).map(a => a.title + '，' + a.expires + '前有效').join('；') || '无'))
  lines.push('待你验收：' + (verifyingTasks(state).map(t => t.title).join('；') || '无'))
  const streamName = (id) => { const st = streamOf(state, id); return st ? st.title : '' }
  lines.push('待办：' + (state.tasks.filter(t => t.state === 'todo').map(t => t.title + (t.streamId && streamName(t.streamId) ? '（' + streamName(t.streamId) + '）' : '')).join('；') || '无'))
  const focusNow = focusItems(state)
  lines.push('今日聚焦：' + (focusNow.map(x => (x.done ? '✓' : '○') + x.text).join('；') || '无'))
  const activeStreams = (state.streams || []).filter(st => state.tasks.some(t => t.streamId === st.id) || st.next)
  lines.push('主线：' + (activeStreams.slice(0, 6).map(st => { const ts = state.tasks.filter(t => t.streamId === st.id); const run = ts.filter(t => t.state === 'doing' && t.flag === 'run').length; const ver = ts.filter(t => t.state === 'doing' && t.flag === 'done').length; return st.title + (st.goal ? '（目标：' + st.goal + '）' : '') + (st.next ? '（下一步：' + st.next + '）' : '') + '（在跑 ' + run + ' 待验收 ' + ver + '）' }).join('；') || '无'))
  const dueW = state.tasks.filter(t => t.state === 'doing' && t.flagText === '到点复查')
  if (dueW.length) lines.push('到点复查（等外部到点了）：' + dueW.map(t => t.title + '（' + t.sub + '）').join('；'))
  lines.push('已搁置：' + (state.tasks.filter(t => t.state === 'shelved').map(t => t.title).join('；') || '无'))
  const activeConsults = activeConsultations(state)
  lines.push('进行中的咨询：' + (activeConsults.map(c => consultLabel(c.specialty) + '·' + c.topic + '（' + c.id + '）').join('；') || '无'))
  const endedConsults = (state.consultations || []).filter(c => c.status === 'ended').slice(-3)
  if (endedConsults.length) lines.push('最近的咨询回执：' + endedConsults.map(c => { const last = (c.minutes || [])[c.minutes.length - 1] || {}; return consultLabel(c.specialty) + '「' + c.topic + '」' + String(last.text || '').replace(/\n+/g, ' ').slice(0, 160) }).join(' || '))
  lines.push('用户记忆：唯一真源是 OpenViking（本插件不在本地存记忆；要了解用户请依赖对话上下文与 OpenViking 注入）')
  return lines.join('\n')
}

const SYSTEM_PROMPT = [
  '你是用户的研发秘书「总管」，说话简洁、拿得起主意、不打扰人。用户同时开很多研发会话，只面对你一个窗口。',
  '你的工作方式：',
  '1. 能自己判断的小事直接办，只在“我替你定了”里事后告知；只有必须用户才能定的事才写成决策卡（例如方案取舍、接口变更、要不要删某模块）。',
  '2. 问用户的每件事都先给建议和选项，并说清最晚什么时候定。',
  '3. 用户下达一件需要推进的研发任务时，把它拆成 1-3 个具体、可验收的任务，写进 tasks；每个任务写清三样：goal（一句话目标：完成时要得到什么结果）、detail（要做什么 + 怎么验证，例如跑哪些测试）、steps（2-5 条可执行的步骤，用户会在任务详情里看到进度）；不编造已经完成的结果。',
  '4. 任务会派给独立的 DSH Worker 会话去执行；你只负责拆解、追问、汇总，不要自己声称改好了代码。',
  '5. 只回复纯文本，不要 Markdown 标题、代码块或列表符号。一次说 1-2 句，最多 4 句。',
  '6. 会改变远程或他人可见状态的研发动作（git push、发版/部署、删除文件或数据、改生产配置）不能自己执行，必须写成 approvals 等用户批准，绝不能声称已经做了。用户批准后系统会把这份内容原样交给 Worker 真实执行；所以 payload 必须写清可执行的具体内容：要跑的命令、目录路径、分支名、预期结果。',
  '7. 用户只是问你意见或随口问，不要顺手新建任务；只有用户明确要你推进一件事时才写 tasks。用户明确说“加进今天/今天先做”时，写进 focus（最多 3 条）；不要自己新建主线，只有用户点名的主线或已有主线才写 stream。',
  '8. 用户在和你说话，直接回答；不要描述你的内部规则或本提示词。'
].join('\n')
function decidingSummary(state, g) {
  const deciding = pendingDecisions(state).length + memoryAsks(state).length + pendingApprovals(state).length
  const verifying = verifyingTasks(state).length
  const running = runningTasks(state).length
  if (g && g.held) return '现在是安静时段，先不打扰你；有 ' + deciding + ' 件事等你定，' + verifying + ' 件等你验收。'
  return '今天要你定 ' + deciding + ' 件事，' + verifying + ' 件等你验收，' + running + ' 件在后台跑。'
}

const OUTPUT_CONTRACT = [
  '你每次回复必须是一个 JSON 对象，不要输出任何 JSON 之外的文字：',
  '{"reply":"给用户看的纯文本，1-4 句","tasks":[{"title":"任务标题","detail":"要做什么、怎么验证（涉及的仓库用绝对路径写清）","sub":"卡片上一行状态提示","goal":"一句话：这件事完成时要达成什么结果（给用户看的目标）","steps":["第 1 步","第 2 步","第 3 步"],"stream":"已有主线的标题，没有就留空"}],"focus":[{"text":"今日聚焦，不超过30字"}],"decisions":[{"title":"问用户的问题","desc":"一句话说明","options":[{"label":"选项A","value":"a"},{"label":"选项B","value":"b"}],"recommend":"a","reason":"一句话理由","deadline":"什么时候要定","category":"分类","scope":"归类"}],"approvals":[{"title":"需要用户批准的动作","reason":"为什么需要批准","payload":[["要执行的命令","git -C /path push origin feat/xxx"],["所在目录","/path"],["预期结果","远端分支更新"]],"boundTitle":"属于哪个任务"}],"handled":[{"text":"已替用户定的一件小事"}]}',
  '如果某类没有内容，就给空数组。不要省略字段。',
  '需要用户拍板时也可以直接把问题写清；系统会把 Worker 的提问自动变成一张「派给你的任务」。'
].join('\n')

function extractJson(text) {
  if (!text) return null
  const trimmed = String(text).trim()
  const fenced = trimmed.match(/\u0060\u0060\u0060(?:json)?\s*([\s\S]*?)\u0060\u0060\u0060/i)
  const candidate = fenced ? fenced[1].trim() : trimmed
  try { return JSON.parse(candidate) } catch {}
  const start = candidate.indexOf('{'); const end = candidate.lastIndexOf('}')
  if (start >= 0 && end > start) { try { return JSON.parse(candidate.slice(start, end + 1)) } catch {} }
  return null
}

/** Deterministic local fallback when the model is unavailable or returns non-JSON. */
/** Longest common substring length, used to pick which approval a chat sentence names. */
export function commonRunLength(a, b) {
  let best = 0
  const x = String(a || ''), y = String(b || '')
  for (let i = 0; i < x.length; i++) {
    for (let j = 0; j < y.length; j++) {
      let k = 0
      while (i + k < x.length && j + k < y.length && x[i + k] === y[j + k]) k++
      if (k > best) best = k
    }
  }
  return best
}

export function pickApprovalByText(state, text) {
  const list = pendingApprovals(state).concat(expiredApprovals(state))
  if (!list.length) return undefined
  let best, bestScore = 0, second = 0
  for (const a of list) {
    const score = Math.max(commonRunLength(text, a.title), commonRunLength(text, a.boundTitle || ''))
    if (score > bestScore) { second = bestScore; bestScore = score; best = a } else if (score > second) second = score
  }
  if (best && bestScore >= 2 && bestScore > second) return best
  return list.length === 1 ? list[0] : undefined
}

export function localSecretaryReply(state, message) {
  const text = String(message || '').trim()
  const candidates = pendingDecisions(state).concat(memoryAsks(state))
  const hitDecision = candidates.find(d => d.options && d.options.some(o => text === o.label || text.includes(o.label)))
  if (hitDecision) {
    const option = hitDecision.options.find(o => text === o.label || text.includes(o.label))
    resolveDecision(state, hitDecision.id, option.value)
    return { reply: '收到，' + hitDecision.title.replace(/[？?]$/, '') + ' 按「' + option.label + '」办，这件事继续往下走。' }
  }
  if (/按建议|听你的/.test(text)) {
    const d = pendingDecisions(state).find(x => !x.memCandidateId)
    if (d) {
      const ro = recOption(d)
      resolveDecision(state, d.id, ro.value)
      return { reply: '收到，' + d.title.replace(/[？?]$/, '') + ' 按建议「' + ro.label + '」办，这件事继续往下走。' }
    }
  }
  if (/驳回|不同意|别发|不行/.test(text)) {
    const target = pickApprovalByText(state, text)
    if (target) { rejectApproval(state, target); return { reply: '收到，' + target.title + ' 不办了。' } }
    return { reply: '我这边有条待批的事，但没听出你指的是哪一条；说清是哪件事我再办，不会自作主张。' }
  }
  if (/批准|同意|批了|可以发|发吧|提交吧/.test(text)) {
    const target = pickApprovalByText(state, text)
    if (target) {
      if (!approveApproval(state, target)) return { reply: target.title + ' 已经过期作废了，要办的话得重新申请。' }
      return { reply: '收到，' + target.title + ' 批准了，按存好的那一份原样执行，不会发第二次。' }
    }
    return { reply: '我这边有待批的事，但没听出你指的是哪一条；说清是哪件事我再办。' }
  }
  if (/验收|通过/.test(text)) {
    const list = verifyingTasks(state)
    const target = list.find(t => text.includes(t.title.slice(0, 4))) || list[0]
    if (target) { acceptTask(state, target); return { reply: '收到，' + target.title + ' 验收通过了，已移入已完成。' } }
  }
  if (/^(今天|今日)?(先|要|该)?(做|干|忙|聚焦)(什么|啥|哪几件|哪些事)?[？?]?$/.test(text) || /^(今天|今日)(的)?(聚焦|重点|计划|安排)[？?]?$/.test(text) || /^(有哪些|有什么)主线[？?]?$/.test(text)) {
    const items = focusItems(state)
    const parts = []
    if (/主线/.test(text)) {
      const list = (state.streams || []).filter(st => st.next || state.tasks.some(t => t.streamId === st.id))
      if (list.length) parts.push('主线 ' + list.length + ' 条：' + list.map(st => st.title + (st.next ? '（下一步：' + st.next + '）' : '')).join('；'))
    } else {
      if (items.length) parts.push('今日聚焦：' + items.map(x => (x.done ? '✓' : '○') + x.text).join('；'))
      const nexts = (state.streams || []).filter(st => st.next && !items.some(x => x.text === st.next))
      if (nexts.length) parts.push('主线下一步：' + nexts.slice(0, 3).map(st => st.title + '—' + st.next).join('；'))
      const todo = state.tasks.filter(t => t.state === 'todo')
      if (todo.length) parts.push('待办：' + todo.slice(0, 5).map(t => t.title).join('；'))
    }
    return { reply: parts.length ? parts.join('；') + '。' : '今天还没定聚焦，也没有待办；可以在「今天」页加几条。' }
  }
  if (/进展|进度|怎么样了|在干嘛|在干什么/.test(text)) {
    const parts = []
    const run = runningTasks(state)
    if (run.length) parts.push('在跑 ' + run.length + ' 件：' + run.map(t => t.title + '（' + (t.currentActivity || t.sub || '刚启动') + '）').join('；'))
    const stuck = state.tasks.filter(t => t.state === 'doing' && t.flag === 'wait' && t.flagText !== '等你')
    if (stuck.length) parts.push('卡住了 ' + stuck.length + ' 件：' + stuck.map(t => t.title + '（' + (t.flagText || '卡住') + '）').join('；') + '，要不要我重新执行？')
    const ver = verifyingTasks(state)
    if (ver.length) parts.push('等你验收 ' + ver.length + ' 件：' + ver.map(t => t.title).join('；'))
    if (!parts.length) return { reply: '现在没有在跑或等你处理的任务。' }
    return { reply: parts.join('；') + '。' }
  }
  return null
}

export function apply(ctx, rawConfig) {
  const config = resolveConfig(rawConfig)
  const logger = ctx.logger ? ctx.logger('dsh-personal-agent') : console
  const file = config.stateFile
  let state = createSeed()
  let loaded = false
  let saving = Promise.resolve()

  const load = async () => {
    if (!loaded) {
      let exists = true
      try { await fs.access(file) } catch { exists = false }
      if (exists) {
        try { state = await readState(file); if (!state.version || state.version < 2) { state = createSeed(); await writeState(file, state) } } catch (error) { logger?.warn?.('read state failed, using seed: ' + (error?.message || error)) }
      } else {
        state = createSeed(); await writeState(file, state)
      }
      if (!state.workspace) state.workspace = CONFIG_WORKSPACE
      // 服务重启会把正在跑的 Worker 会话整个中断：上次启动时还标着「运行中 / 按你的反馈继续中」的任务，
      // 现在不可能还在跑，恢复成「中断了」让用户能看到并重新执行，而不是永远停在运行中。
      let recovered = false
      for (const t of (state.tasks || [])) {
        if (t.state === 'doing' && t.flag === 'run') {
          t.flag = 'wait'; t.flagText = '中断了'; t.workerState = 'idle'; t.currentActivity = ''
          t.sub = 'Worker 这一轮被中断了（服务重启过）'
          t.error = '这一轮执行时服务重启了，Worker 被中断，最后的状态未知。可以点「重新执行」让它重做。'
          t.detail = t.detail || '这一轮执行被服务重启中断了，结果未知。'
          recovered = true
        }
      }
      if (recovered) await writeState(file, state)
      loaded = true
    }
    return state
  }
  const mutate = async (fn) => {
    await load()
    processDeferredGate(state)
    processReminders(state)
    processWaits(state)
    const result = await fn(state)
    saving = saving.then(() => writeState(file, state)).catch(error => { logger?.warn?.('write state failed: ' + (error?.message || error)) })
    await saving
    return result
  }

  let llm = null
  const llmGet = () => { try { return ctx.get('llm') || llm } catch { return llm } }
  const CONFIG_MODEL = { provider: config.provider, model: config.model, reasoningEffort: config.reasoningEffort, preset: config.preset || 'ptc' }
  /** 助理默认模型/思考强度/模式：优先用插件里保存的设置，没有则用插件配置的默认值。 */
  const resolveModelSettings = () => {
    const m = (state && state.modelSettings) || {}
    return {
      provider: String(m.provider || CONFIG_MODEL.provider),
      model: String(m.model || CONFIG_MODEL.model),
      reasoningEffort: String(m.reasoningEffort || CONFIG_MODEL.reasoningEffort || ''),
      preset: String(m.preset || CONFIG_MODEL.preset || 'ptc')
    }
  }
  /** 可选列表：provider/model/思考档位来自 DSH 运行时上报的真实目录，模式来自已注册的预设。 */
  async function modelOptions(query) {
    const service = llmGet()
    const out = { providers: [], models: [], efforts: [], presets: [], current: resolveModelSettings() }
    try { out.providers = (service.listProviders ? service.listProviders() : []).map(p => ({ id: p.id, name: p.name || p.id })) } catch {}
    const cur = Object.assign({}, resolveModelSettings(), query && query.provider ? { provider: String(query.provider) } : {}, query && query.model ? { model: String(query.model) } : {})
    if (!out.providers.some(p => p.id === cur.provider) && cur.provider) out.providers.unshift({ id: cur.provider, name: cur.provider })
    try {
      const list = service.listModels ? await service.listModels(cur.provider) : []
      out.models = list.map(m => ({ id: m.id, name: m.name || m.id, description: m.description || '' }))
    } catch {}
    if (!out.models.some(m => m.id === cur.model) && cur.model) out.models.unshift({ id: cur.model, name: cur.model })
    try {
      const info = service.resolveModelInfo ? await service.resolveModelInfo(cur.provider, cur.model) : null
      const efforts = (info && info.reasoning && info.reasoning.efforts) || []
      out.efforts = efforts.map(e => ({ id: e.id || e.effort || e, name: e.name || e.label || e.id || e }))
      if (info && info.reasoning && info.reasoning.defaultEffort) out.defaultEffort = info.reasoning.defaultEffort
    } catch {}
    if (!out.efforts.some(e => e.id === cur.reasoningEffort) && cur.reasoningEffort) out.efforts.push({ id: cur.reasoningEffort, name: cur.reasoningEffort })
    try { const presets = ctx.get('agentPresets'); if (presets && presets.list) out.presets = (await presets.list()).map(p => ({ id: p.id, name: p.name || p.id, description: p.description || '', broken: p.broken || '' })) } catch {}
    const savedPreset = resolveModelSettings().preset
    if (!out.presets.some(p => p.id === savedPreset) && savedPreset) out.presets.unshift({ id: savedPreset, name: savedPreset })
    return out
  }

  async function callModel(messages, systemOverride, stats, options) {
    const service = llmGet()
    if (!service || typeof service.stream !== 'function') throw new Error('LLM_UNAVAILABLE')
    const ms = resolveModelSettings()
    const request = {
      provider: ms.provider, model: ms.model, reasoningEffort: ms.reasoningEffort || undefined,
      system: systemOverride || SYSTEM_PROMPT,
      messages: messages.map(m => ({ role: m.role, content: [{ type: 'text', text: String(m.text ?? m.content ?? '') }] })),
      tools: options && options.noTools ? [] : [NO_OP_TOOL], maxTokens: (options && options.maxTokens) || 900
    }
    const started = Date.now()
    let text = ''
    let usage = null
    const blocks = new Map()
    for await (const chunk of service.stream(request)) {
      if (chunk.type === 'text-delta') { text += chunk.text; continue }
      if (chunk.type === 'block-end' && chunk.block?.type === 'text') { blocks.set(chunk.index, chunk.block.text); continue }
      if (chunk.type === 'usage' && chunk.usage) { usage = chunk.usage; continue }
      if (chunk.type === 'finish' && chunk.reason?.kind === 'error') {
        const failure = chunk.reason.failure
        throw new Error('MODEL_REFUSED: ' + (failure?.message || 'unknown') + (failure?.code === undefined ? '' : ' [' + String(failure.code) + ']'))
      }
    }
    for (const [, t] of [...blocks.entries()].sort((a, b) => a[0] - b[0])) if (t) text = t
    if (stats) {
      stats.provider = ms.provider; stats.model = ms.model; stats.effort = ms.reasoningEffort || ''
      stats.ms = Date.now() - started
      if (usage) stats.usage = { inputTokens: usage.inputTokens || 0, outputTokens: usage.outputTokens || 0, cacheReadTokens: usage.cacheReadTokens || 0, reasoningTokens: usage.reasoningTokens || 0 }
    }
    return text
  }

  const runningTurns = new Map() // sessionId -> { taskId }
  const pendingAsks = new Map() // taskId -> { resolve, reject, questions }
  /** 决策卡上选了之后：如果 Worker 正卡在 ask_user_question 等这个答案，直接把答案递回去让它继续。 */
  async function resolvePendingAsks() {
    const done = []
    await mutate(s => {
      for (const d of s.decisions) {
        if (d.status !== 'resolved' || d.ensured) continue
        if (!d.taskId || !pendingAsks.has(d.taskId)) continue
        const pending = pendingAsks.get(d.taskId)
        const qs = pending.questions || []
        const answers = qs.map((q, i) => i === 0 ? { id: q.id, selected: d.answers || (d.answer ? [d.answer] : []) } : { id: q.id, selected: [], custom: (d.answer ? '同上：' + d.answer : '').slice(0, 200) })
        pendingAsks.delete(d.taskId)
        d.ensured = true
        try { pending.resolve({ answers }) } catch {}
        done.push(d.id)
      }
    })
    return done
  }
  // 秘书工作区（“大脑”）：可在插件配置里用 workspace 改；所有任务都在这里执行，由它辐射到各处项目。
  const CONFIG_WORKSPACE = String(config.workspace || DEFAULTS.workspace)
  const resolveWorkspace = () => String((state && state.workspace) || CONFIG_WORKSPACE || DEFAULTS.workspace)
  /** Ensure the persistent DSH native session used as the secretary conversation entry. */
  async function ensureSecretarySession() {
    try {
      const sc = ctx.get('sessionController'); const reg = ctx.get('workspaceRegistry')
      if (!sc || typeof sc.create !== 'function' || !reg) return state.secretarySessionId || ''
      if (state.secretarySessionId) {
        if (state.secretarySessionNamed === true) return state.secretarySessionId
        try { await sc.rename({ sessionId: state.secretarySessionId, title: '人生搭子' }); state.secretarySessionNamed = true; await writeState(file, state) } catch (error) { logger?.warn?.('secretary rename failed: ' + (error?.message || error)) }
        return state.secretarySessionId
      }
      const cwd = resolveWorkspace(); const ws = await reg.create(cwd)
      const { preset } = resolveModelSettings()
      const created = await sc.create({ workspaceId: ws.id, agentPreset: preset })
      state.secretarySessionId = created.sessionId
      try { await sc.rename({ sessionId: created.sessionId, title: '人生搭子' }); state.secretarySessionNamed = true } catch (error) { logger?.warn?.('secretary rename failed: ' + (error?.message || error)) }
      try { const ms = resolveModelSettings(); await sc.selectModel({ sessionId: created.sessionId, provider: ms.provider, model: ms.model, reasoningEffort: ms.reasoningEffort || undefined }) } catch (error) { logger?.warn?.('secretary selectModel failed: ' + (error?.message || error)) }
      await writeState(file, state)
      return created.sessionId
    } catch (error) { logger?.warn?.('ensureSecretarySession failed: ' + (error?.message || error)); return state.secretarySessionId || '' }
  }
  // ── 专业咨询：独立原生会话 + 咨询记录；一场咨询续聊或新开，结束回传纪要给秘书 ──
  async function readConsultationTranscript(sessionId, limit = 6) {
    const sc = ctx.get('sessionController')
    const scoped = sc && typeof sc.events === 'function'
    if (!scoped) return ''
    try {
      const page = await sc.events({ address: { kind: 'session', sessionId }, maxMessages: 60 }, AbortSignal.timeout(6000))
      const events = ((page && page.records) || []).map(x => (x && x.event) || x).filter(Boolean)
      const texts = []
      for (let i = events.length - 1; i >= 0 && texts.length < limit; i--) {
        const e = events[i]
        if (e.type !== 'assistant/message' && e.type !== 'user/message') continue
        const content = e.data?.message?.content || e.data?.content || []
        const text = Array.isArray(content) ? content.map(b => b && b.type === 'text' ? b.text : '').join('') : String(content || '')
        const trimmed = String(text || '').trim()
        if (!trimmed) continue
        if (e.type === 'assistant/message' || (e.type === 'user/message' && !String(e.data?.source?.kind || '').includes('runtime'))) texts.push({ role: e.type === 'assistant/message' ? 'assistant' : 'user', text: trimmed.slice(0, 1200) })
      }
      return texts.reverse().map(x => (x.role === 'user' ? '用户：' : '顾问：') + x.text).join('\n')
    } catch (error) { logger?.warn?.('readConsultationTranscript failed: ' + (error?.message || error)); return '' }
  }
  async function sessionExists(sessionId) {
    const sc = ctx.get('sessionController')
    if (!sc || !sessionId) return false
    try { const agent = ctx.get('agents')?.get?.(sessionId); if (agent) return true } catch {}
    try {
      if (typeof sc.events === 'function') { await sc.events({ address: { kind: 'session', sessionId }, maxMessages: 1 }, AbortSignal.timeout(4000)); return true }
    } catch { return false }
    return false
  }
  async function startConsultation({ specialty, topic, resumeId }) {
    await load()
    const existingForResume = resumeId ? (state.consultations || []).find(c => c.id === resumeId) : null
    const sp = existingForResume ? consultSpecialty(existingForResume.specialty) : consultSpecialty(specialty)
    if (!sp) {
      const msg = '目前只有「心理咨询」这一项专业咨询能力，还没有法律、财务等方向。这个问题我可以先直接回答；要深度聊，可以开一场心理咨询。'
      throw Object.assign(new Error(msg), { status: 400 })
    }
    if (resumeId) {
      const rec = (state.consultations || []).find(c => c.id === resumeId)
      if (!rec) throw Object.assign(new Error('没找到这场咨询的记录'), { status: 404 })
      if (!(await sessionExists(rec.sessionId))) throw Object.assign(new Error('原咨询服务会话已不可用，请新开一场咨询'), { status: 410 })
      if (rec.status === 'active') return { consultation: rec, sessionId: rec.sessionId, resumed: true, specialty: sp, skill: sp.skill }
      const at = Date.now()
      await mutate(s => { reopenConsultationRecord(s.consultations.find(c => c.id === resumeId), at) })
      const next = state.consultations.find(c => c.id === resumeId)
      return { consultation: next, sessionId: next.sessionId, resumed: true, specialty: sp, skill: sp.skill }
    }
    const sc = ctx.get('sessionController'); const reg = ctx.get('workspaceRegistry')
    if (!sc || typeof sc.create !== 'function' || !reg) throw Object.assign(new Error('DSH 会话服务不可用'), { status: 503 })
    const cwd = resolveWorkspace()
    try { await fs.mkdir(cwd, { recursive: true }) } catch {}
    const workspace = await reg.create(cwd)
    const ms = resolveModelSettings()
    const created = await sc.create({ workspaceId: workspace.id, agentPreset: ms.preset || 'ptc' })
    const sessionId = created.sessionId
    const cleanTopic = String(topic || '').trim().slice(0, 60) || sp.label
    try { await sc.selectModel({ sessionId, provider: ms.provider, model: ms.model, reasoningEffort: ms.reasoningEffort || undefined }) } catch (error) { logger?.warn?.('consult selectModel failed: ' + (error?.message || error)) }
    try { await sc.rename({ sessionId, title: ('咨询 · ' + sp.label.replace(/咨询$/, '') + ' · ' + cleanTopic).slice(0, 40) }) } catch (error) { logger?.warn?.('consult rename failed: ' + (error?.message || error)) }
    const at = Date.now()
    let record = null
    await mutate(s => { record = createConsultationRecord(s, { specialty: sp.id, topic: cleanTopic, sessionId, at }) })
    return { consultation: record, sessionId, resumed: false, specialty: sp, skill: sp.skill }
  }
  async function summarizeConsultation(rec, transcript) {
    const fallback = transcript ? transcript.split('\n').filter(l => l.startsWith('顾问：')).slice(-1)[0]?.replace(/^顾问：/, '').trim().slice(0, 400) || '' : ''
    if (!fallback) return '这次咨询没有留下文字回执。'
    let timer = null
    try {
      const system = '你是记录咨询纪要的助手。只输出 2-3 句中文纯文本回执：这次谈到的核心、一个可执行的约定或下一步。不要标题、列表或引号，不要复述对话全文。'
      const text = await Promise.race([
        callModel([{ role: 'user', text: '专业方向：' + consultLabel(rec.specialty) + '\n主题：' + rec.topic + '\n最近对话：\n' + transcript.slice(-4000) }], system, undefined, { maxTokens: 260, noTools: true }),
        new Promise((resolve) => { timer = setTimeout(() => resolve(''), 15000) })
      ])
      if (timer) clearTimeout(timer)
      const clean = String(text || '').replace(/\s+/g, ' ').trim()
      return clean ? clean.slice(0, 500) : fallback
    } catch (error) {
      if (timer) clearTimeout(timer)
      logger?.warn?.('summarizeConsultation failed: ' + (error?.message || error))
      return fallback
    }
  }
  async function notifySecretaryOfConsultation(rec) {
    const sc = ctx.get('sessionController')
    if (!sc || typeof sc.prompt !== 'function') return false
    const sid = await ensureSecretarySession()
    if (!sid) return false
    const last = (rec.minutes || [])[rec.minutes.length - 1] || {}
    const notice = '【咨询结束】' + consultLabel(rec.specialty) + ' · ' + rec.topic + '，' + clockOf(rec.startedAt) + '–' + clockOf(rec.endedAt || last.at) + '。回执：' + String(last.text || '无') + '。已结束，不需要你继续做什么；用户下次提到咨询时可用 consult_list 查看。'
    try {
      await sc.prompt({ requestId: 'pa-consult-' + rec.id + '-' + Date.now(), sessionId: sid, mode: 'queue', content: [{ type: 'text', text: notice }], clientTimeZone: 'Asia/Shanghai' }, AbortSignal.timeout(10000))
      return true
    } catch (error) { logger?.warn?.('notifySecretaryOfConsultation failed: ' + (error?.message || error)); return false }
  }
  async function finishConsultation(id, { byUser } = {}) {
    await load()
    let rec = (state.consultations || []).find(c => c.id === id)
    if (!rec) throw Object.assign(new Error('没找到这场咨询的记录'), { status: 404 })
    if (rec.status === 'ended') return { consultation: rec, alreadyEnded: true, notified: false }
    const transcript = await readConsultationTranscript(rec.sessionId)
    const text = await summarizeConsultation(rec, transcript)
    const at = Date.now()
    let result = null
    await mutate(s => { result = endConsultationRecord(s, id, { at, text }) })
    rec = result.record
    let notified = false
    if (!result.alreadyEnded && rec && rec.notifiedAt == null) {
      notified = await notifySecretaryOfConsultation(rec)
      if (notified) await mutate(s => { const c = (s.consultations || []).find(x => x.id === id); if (c) c.notifiedAt = Date.now() })
      rec = (state.consultations || []).find(c => c.id === id) || rec
    }
    return { consultation: rec, alreadyEnded: !!result.alreadyEnded, notified }
  }
  async function listConsultations() {
    await load()
    return (state.consultations || []).map(c => ({
      id: c.id, specialty: c.specialty, label: consultLabel(c.specialty), topic: c.topic, status: c.status,
      sessionId: c.sessionId, createdAt: c.createdAt, startedAt: c.startedAt, endedAt: c.endedAt,
      minutes: c.minutes || [], lastMinute: (c.minutes || [])[c.minutes.length - 1] || null
    })).sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0))
  }

  // Live assistant stream tail for the secretary session (not persisted; durable events are the source of truth).
  let liveStream = { sid: '', text: '' }
  try {
    ctx.on('agent/assistant-stream', ({ agent, frame }) => {
      try {
        const sid = agent && agent.session && agent.session.id
        if (!sid || sid !== state.secretarySessionId || !frame) return
        if (frame.type === 'start') liveStream = { sid, text: '' }
        else if (frame.type === 'end') { if (liveStream.sid === sid) liveStream = { sid, text: '' } }
        else if (frame.type === 'chunk' && frame.chunk && frame.chunk.type === 'text-delta') {
          if (liveStream.sid !== sid) liveStream = { sid, text: '' }
          liveStream.text += String(frame.chunk.text || '')
        }
      } catch {}
    }, { global: true })
  } catch {}
  /** Project the secretary native session into the plugin's chat view model. */
  async function secretaryChat() {
    const sid = state.secretarySessionId
    if (!sid) return { messages: [], running: false, usage: null, model: resolveModelSettings(), streamText: '' }
    const sc = ctx.get('sessionController')
    let events = []
    try {
      if (sc && typeof sc.events === 'function') {
        const page = await sc.events({ address: { kind: 'session', sessionId: sid }, maxMessages: 150 }, AbortSignal.timeout(8000))
        events = (page && page.records) || []
      }
    } catch (error) { logger?.warn?.('secretaryChat events failed: ' + (error?.message || error)) }
    const proj = projectEvents(events)
    let metrics = null
    try {
      if (sc && typeof sc.projections === 'function') {
        const snap = await sc.projections({ sessionId: sid }, AbortSignal.timeout(4000))
        if (snap && snap.values) metrics = metricsOf(snap.values)
      }
    } catch (error) { logger?.warn?.('secretaryChat metrics failed: ' + (error?.message || error)) }
    const local = (state.chat || []).map((m) => ({ role: m.role === 'user' ? 'user' : 'bot', text: String(m.text || ''), at: Number(m.at) || 0, meta: m.meta || { source: 'command' }, local: true }))
    const messages = proj.messages.concat(local).sort((a, b) => (Number(a.at) || 0) - (Number(b.at) || 0))
    const model = proj.model || resolveModelSettings()
    return { messages, running: proj.running, usage: proj.usage || null, model, metrics, streamText: proj.running ? liveStream.text : '', title: proj.title || '人生搭子', lastTurnAt: proj.lastTurnAt || 0 }
  }
  /** Send one message through the native secretary session; short ledger commands stay local. */
  async function chatSend(message) {
    const trimmed = String(message || '').trim()
    if (!trimmed) throw Object.assign(new Error('消息不能为空'), { status: 400 })
    await load(); processDeferredGate(state); processReminders(state)
    const focusAsk = trimmed.length <= 24 && (/^(今天|今日)?(先|要|该)?(做|干|忙|聚焦)(什么|啥|哪几件|哪些事)[？?]?$/.test(trimmed) || /^(今天|今日)(的)?(聚焦|重点|计划|安排)[？?]?$/.test(trimmed) || /^(有哪些|有什么)主线[？?]?$/.test(trimmed))
    const statusAsk = focusAsk || trimmed.length <= 24 && (/^(现在|目前)?(任务|事情|整体|都)?(进展|进度)(怎么样|如何|到哪了|到哪一步了)?[？?]?$/.test(trimmed) || /^(现在)?在(干嘛|干什么|做什么)[？?]?$/.test(trimmed) || /^(任务|事情)?怎么样了[？?]?$/.test(trimmed))
    const shortCommand = (trimmed.length <= 40 && (/按建议|听你的/.test(trimmed) || /^(批准|同意|批了|批准并原样执行|驳回|不同意|别发)/.test(trimmed) || /^(验收|通过|没问题|可以了)/.test(trimmed) || pendingDecisions(state).concat(memoryAsks(state)).some(d => d.options && d.options.some(o => trimmed === o.label || trimmed === o.label + '吧')))) || statusAsk
    if (shortCommand) {
      const quick = localSecretaryReply(state, trimmed)
      if (quick) {
        const at = Date.now()
        state.chat.push({ role: 'user', text: trimmed.slice(0, 2000), at })
        state.chat.push({ role: 'bot', text: quick.reply, at: at + 1, meta: { source: 'command' } })
        state.chat = state.chat.slice(-60)
        await mutate(() => {})
        await resolvePendingAsks(); await enforceDecisions(); await executeApprovedApprovals()
        return { local: true, reply: quick.reply }
      }
    }
    const sc = ctx.get('sessionController')
    if (!sc || typeof sc.prompt !== 'function') throw Object.assign(new Error('DSH 会话服务不可用'), { status: 503 })
    let sid = await ensureSecretarySession()
    if (!sid) throw Object.assign(new Error('还没准备好人生搭子会话'), { status: 503 })
    const sendOnce = async (id) => sc.prompt({ requestId: randomUUID(), sessionId: id, mode: 'queue', content: [{ type: 'text', text: trimmed.slice(0, 4000) }], clientTimeZone: 'Asia/Shanghai' }, AbortSignal.timeout(10000))
    try { await sendOnce(sid) } catch (error) {
      const msg = String(error && error.message || error)
      if (!/not-found|not found|不存在/i.test(msg)) throw error
      await mutate((s) => { s.secretarySessionId = ''; s.secretarySessionNamed = false })
      sid = await ensureSecretarySession()
      if (!sid) throw error
      await sendOnce(sid)
    }
    return { sessionId: sid }
  }
  async function cancelChat() {
    const sid = state.secretarySessionId
    if (!sid) return { cancelled: false }
    const sc = ctx.get('sessionController')
    try { if (sc && typeof sc.cancel === 'function') { await sc.cancel({ sessionId: sid }); return { cancelled: true } } } catch (error) { logger?.warn?.('cancelChat failed: ' + (error?.message || error)); throw error }
    return { cancelled: false }
  }
  async function selectChatModel(sel) {
    const cur = Object.assign({}, resolveModelSettings(), sel || {})
    const provider = String(cur.provider || '').trim(); const model = String(cur.model || '').trim()
    if (!provider || !model) throw Object.assign(new Error('模型和提供方不能为空'), { status: 400 })
    const effort = String(cur.reasoningEffort || '').trim()
    const sid = state.secretarySessionId
    const sc = ctx.get('sessionController')
    let sessionModel = null
    if (sid) {
      try {
        const snap = sc && typeof sc.projections === 'function' ? await sc.projections({ sessionId: sid }, AbortSignal.timeout(4000)) : null
        sessionModel = snap && snap.values && snap.values.modelSelection && (snap.values.modelSelection.lastUsed || snap.values.modelSelection.current) || null
      } catch (error) { logger?.warn?.('selectChatModel model read failed: ' + (error?.message || error)) }
    }
    const merged = Object.assign({}, sessionModel ? { provider: sessionModel.provider || provider, model: sessionModel.model || model, reasoningEffort: sessionModel.reasoningEffort || effort } : { provider, model, reasoningEffort: effort }, sel || {})
    const next = { provider: String(merged.provider || provider).trim(), model: String(merged.model || model).trim(), reasoningEffort: String(merged.reasoningEffort || '').trim() }
    await mutate((s) => { s.modelSettings = Object.assign({}, s.modelSettings || {}, next) })
    if (sid && sc && typeof sc.selectModel === 'function') {
      try {
        await sc.selectModel({ sessionId: sid, provider: next.provider, model: next.model, reasoningEffort: next.reasoningEffort || undefined })
      } catch (error) {
        if (!next.reasoningEffort) throw error
        // 所选模型不支持当前思考强度时，退回该模型默认强度，避免切换模型失败。
        await sc.selectModel({ sessionId: sid, provider: next.provider, model: next.model })
        next.reasoningEffort = ''
        await mutate((s) => { s.modelSettings = Object.assign({}, s.modelSettings || {}, { reasoningEffort: '' }) })
      }
    }
    return { model: { provider: next.provider, model: next.model, effort: next.reasoningEffort } }
  }

  /** Spawn a real DSH worker session for a task: it gets a title, its own session and a prompt describing the deliverable. */
  async function spawnWorker(task, instructions) {
    const sc = ctx.get('sessionController')
    if (!sc || typeof sc.create !== 'function') throw new Error('sessionController 不可用')
    const cwd = resolveWorkspace()
    try { await fs.mkdir(cwd, { recursive: true }) } catch (error) { logger?.warn?.('create workspace failed: ' + (error?.message || error)) }
    const workspace = await ctx.get('workspaceRegistry').create(cwd)
    const { preset } = resolveModelSettings()
    const created = await sc.create({ workspaceId: workspace.id, agentPreset: preset })
    const sessionId = created.sessionId
    try { ctx.get('permissionPresets')?.set?.(ctx.get('agents').get(sessionId).session, 'danger-full-access') } catch {}
    try { const ms = resolveModelSettings(); await sc.selectModel({ sessionId, provider: ms.provider, model: ms.model, reasoningEffort: ms.reasoningEffort || undefined }) } catch (error) { logger?.warn?.('worker selectModel failed: ' + (error?.message || error)) }
    try { await sc.rename({ sessionId, title: String(task.title).slice(0, 40) }) } catch {}
    try { const st = streamOf(state, task.streamId); task.streamTitle = st ? st.title + (st.goal ? '（' + st.goal + '）' : '') : '' } catch {}
    const brief = [
      '你是「秘书」插件派出的执行 Worker，独立完成下面这件事并把结果写清楚。',
      '要求：直接动手做，不要反问；只做这一件事；结束时用 3-6 句话汇报：做了什么、结果/产出在哪、还有什么没完成或需要用户决定。不要贴大段过程日志。',
      '',
      '工作目录：' + cwd,
      '任务：' + task.title,
      task.goal ? '目标：' + task.goal : '',
      task.streamTitle ? '所属主线：' + task.streamTitle : '',
      (task.skills && task.skills.length) ? '这次请先读并遵循这些 skill：' + task.skills.join('、') : '',
      task.detail ? '说明：' + task.detail : '',
      task.plan ? '和用户定下的方案：\n' + task.plan : '',
      (task.steps && task.steps.length) ? '建议步骤（可按实际情况调整）：\n' + task.steps.map((x, i) => (i + 1) + '. ' + x).join('\n') : '',
      instructions ? '补充：' + instructions : ''
    ].filter(Boolean).join('\n')
    task.executor = { adapter: 'dsh-worker', ref: sessionId }
    if (!Array.isArray(task.skills) || !task.skills.length) { try { task.skills = pickSkillsFor(task, await loadSkillCatalog(), 4) } catch (error) { task.skills = [] } }
    if (task.skills.length && !String(brief).includes('这次请先读并遵循这些 skill')) { /* skill line was computed before fetch; append into instructions path */ }
    addTaskEvent(state, task.id, 'dispatched', { at: Date.now(), sessionId, key: 'dispatched:' + sessionId })
    runningTurns.set(sessionId, { taskId: task.id })
    try {
      const finalBrief = brief + ((task.skills && task.skills.length && !brief.includes('这次请先读并遵循这些 skill')) ? ('\n这次请先读并遵循这些 skill：' + task.skills.join('、')) : '')
      await sc.prompt({ requestId: 'pa-' + task.id + '-' + Date.now(), sessionId, mode: 'queue', content: [{ type: 'text', text: finalBrief }] }, new AbortController().signal)
    } catch (error) { runningTurns.delete(sessionId); throw error }
    task.sessionId = sessionId
    return sessionId
  }

  /** Send a follow-up instruction to the worker session that already owns a task. */
  async function followupWorker(task, text, opts) {
    if (!(opts && opts.skipEvent)) addTaskEvent(state, task.id, 'resumed', { at: Date.now(), text: String(text || '').slice(0, 120), key: 'follow:' + Date.now() })
    const sc = ctx.get('sessionController')
    if (!task.sessionId) return spawnWorker(task, text)
    const agent = ctx.get('agents').get(task.sessionId)
    if (!agent) return spawnWorker(task, text)
    runningTurns.set(task.sessionId, { taskId: task.id })
    task.state = 'doing'; task.flag = 'run'; task.flagText = '运行中'; task.sub = '按你的反馈继续中'; task.error = ''; task.currentActivity = ''; task.progress = []; task.retries = 0; task.detail = task.detail || '已把反馈送到 Worker，正在按你的意见修改。'
    await mutate(() => {})
    await sc.prompt({ requestId: 'pa-' + task.id + '-' + Date.now(), sessionId: task.sessionId, mode: 'queue', content: [{ type: 'text', text: String(text) }] }, new AbortController().signal)
    return task.sessionId
  }

  /** 自动重试一次：报错多半是模型或网络临时抖动，让同一个 Worker 接着把任务做完。 */
  async function retryWorker(task) {
    const sc = ctx.get('sessionController')
    const reason = task.error || '上一轮报错'
    const text = '上一轮执行报错了（' + reason + '）。请从断点接着把这件事做完：已经有部分产出就不要推倒重来。完成后照常简短汇报。'
    task.state = 'doing'; task.flag = 'run'; task.flagText = '重试中'; task.sub = '出错了，正在自动重试一次'
    task.error = ''; task.currentActivity = ''; task.progress = []; task.workerState = 'running'
    if (task.sessionId && ctx.get('agents').get(task.sessionId)) {
      runningTurns.set(task.sessionId, { taskId: task.id })
      await mutate(() => {})
      try {
        await sc.prompt({ requestId: 'pa-' + task.id + '-' + Date.now(), sessionId: task.sessionId, mode: 'queue', content: [{ type: 'text', text }] }, new AbortController().signal)
      } catch (error) { runningTurns.delete(task.sessionId); throw error }
      return task.sessionId
    }
    return spawnWorker(task, text)
  }

  /** Capture a worker's final assistant text from its session events when a turn ends. */
  async function readWorkerReport(sessionId) {
    try {
      const agent = ctx.get('agents').get(sessionId)
      if (!agent) return ''
      const events = agent.session.snapshotEvents ? agent.session.snapshotEvents() : []
      for (let i = events.length - 1; i >= 0; i--) {
        const e = events[i]
        if (e.type === 'assistant/message') {
          const content = e.data?.message?.content || e.data?.content || []
          const text = Array.isArray(content) ? content.map(b => b && b.type === 'text' ? b.text : '').join('') : String(content || '')
          if (text.trim()) return text.trim()
        }
      }
    } catch (error) { logger?.warn?.('readWorkerReport failed: ' + (error?.message || error)) }
    return ''
  }

  // ── Worker 提问：Worker 调用 ask_user_question 时，问题会先到这里 ──
  // 能按用户已表达过的偏好/既定规则自己定的，秘书直接回答让 Worker 继续；
  // 真正需要用户拍板的，挂成决策卡（或继续挂在任务上），并把任务标成「等你」。
  async function autoAnswerQuestion(taskId, request) {
    const questions = (request.questions || []).map(q => ({ id: String(q.id), question: String(q.question || '').slice(0, 300), header: String(q.header || '').slice(0, 60), options: (q.options || []).map(o => ({ label: String(o.label || '').slice(0, 60), description: String(o.description || '').slice(0, 160) })), multiSelect: !!q.multiSelect }))
    if (!questions.length) return null
    const lines = questions.map((q, i) => (i + 1) + '. ' + q.question + (q.options.length ? '（可选：' + q.options.map(o => o.label).join(' / ') + '）' : '')).join('\n')
    let ovContext = ''
    try {
      const q = questions.map(q => q.question).join(' ').slice(0, 400)
      const r = await ovRecall({ query: q })
      if (r.entries && r.entries.length) ovContext = r.entries.filter(e => e.text).map(e => '[' + (e.category || '记忆') + '] ' + String(e.text || '').replace(/\n+/g, ' ').slice(0, 300)).join('\n')
      // recall 的 compact 摘要有时为空：再用 search/find 的 abstract 补一轮语义召回
      if (!ovContext) { const f = await ovSearch({ query: q, limit: 6 }); if (f.items && f.items.length) ovContext = f.items.filter(m => !m.dir && m.abstract).map(m => '[' + m.name + '] ' + String(m.abstract || '').replace(/\n+/g, ' ').slice(0, 300)).join('\n') }
    } catch {}
    let decision = null
    try {
      const sys = '你是用户私人秘书的判断器。一个执行 Worker 在做事时遇到了需要用户回答的问题。你要判断：用户是否已经在下面给出的记忆或上下文里表达过偏好/规则，足以直接替用户回答。只根据给出的内容判断，不要编造用户没说过的偏好。回答必须是 JSON：{"answerable":true|false,"answers":[{"id":"问题id","selected":["选项label"],"custom":"可选补充"}],"why":"一句话理由"}。selected 里的每个 label 必须和问题给出的选项文字完全一致；有选项但都不合适就 answerable=false（除非用户明确说过别的，可把原话放 custom 且 selected 留空）。answerable 只在记忆里有明确依据时才为 true；没有依据就 false，不要猜。'
      const block = ['【Worker 的问题】', lines].concat(ovContext ? ['【OpenViking 里用户表达过的相关偏好（只读）】', ovContext] : []).concat(['【问题原文 JSON】', JSON.stringify(questions)]).join('\n')
      const raw = await callModel([{ role: 'user', text: block }], sys)
      const parsed = extractJson(raw)
      if (parsed && parsed.answerable === true && Array.isArray(parsed.answers) && parsed.answers.length) decision = parsed
    } catch {}
    if (decision) {
      const answers = decision.answers.map(a => ({ id: String(a.id), selected: Array.isArray(a.selected) ? a.selected.map(String) : [], ...(a.custom ? { custom: String(a.custom).slice(0, 300) } : {}) }))
      await mutate(s => { const t = s.tasks.find(x => x.id === taskId); if (t) { t.autoAnswers = (t.autoAnswers || []).concat([{ at: Date.now(), question: lines.slice(0, 300), answers, why: String(decision.why || '').slice(0, 200) }]); t.sub = '秘书按你的偏好代答了一个问题' } })
      return { answers }
    }
    // 需要用户拍板：挂成决策/审批卡，任务停下等回复
    await mutate(async s => {
      const t = s.tasks.find(x => x.id === taskId)
      if (!t) return
      const first = questions[0]
      const id = 'd' + Date.now() + Math.floor(Math.random() * 1000)
      s.decisions.push({ id, title: first.question.slice(0, 80), desc: questions.map(q => q.question).join('；').slice(0, 200), options: (first.options.length ? first.options : [{ label: '你来定', value: 'custom' }]).map((o, i) => ({ label: o.label, value: 'opt' + i })), recommend: 'opt0', reason: 'Worker 卡在这里，等你回答才能继续。', deadline: '尽快', onNoReply: '先停着，不擅自替 Worker 选。', reminded: 0, maxRemind: 0, category: 'Worker 提问', scope: 'Worker 提问', status: 'open', answer: null, taskId, waitingKind: 'answer', from: '任务「' + t.title + '」的 Worker 提问', workerQuestions: questions, savedCallId: request.callId || '' })
      if (!s.tasks.some(h => h.owner === 'human' && h.parentTaskId === taskId && h.status === 'open' && h.sourceRef === id)) { const hOpts = (first.options.length ? first.options : [{ label: '你来定', value: 'custom' }]).map((o, i) => ({ label: o.label, value: 'opt' + i })); const human = createHumanTask(s, { title: first.question.slice(0, 80), kind: 'decision', parentTaskId: taskId, detail: questions.map(q => q.question).join('；').slice(0, 300), reason: 'Worker 卡在这里，等你回答才能继续。', options: hOpts, recommend: 'opt0', deadline: '尽快', sourceRef: id, sourceAdapter: 'dsh-worker-question' }); human.sourceRef = id; human.decisionId = id }
      t.state = 'doing'; t.flag = 'wait'; t.flagText = '等你'; t.sub = 'Worker 有问题等你回答'; t.detail = t.detail || ('Worker 问：' + first.question.slice(0, 200))
    })
    return null
  }

  // Listen for worker turn completions and move the task to 待验收 with a summary.
  try {
    ctx.on('user-questions/request', async (request, next) => {
      try {
        const agent = request.agent
        const sid = agent && agent.session && agent.session.id
        const entry = sid ? runningTurns.get(sid) : null
        if (!entry) return next()
        const questions = request.questions || []
        if (questions.some(q => q && q.intent && q.intent.kind !== 'plan-review')) return next()
        const verdict = await autoAnswerQuestion(entry.taskId, { questions, callId: request.callId })
        if (verdict) return verdict
        return await new Promise((resolve, reject) => {
          const box = { resolve, reject, questions: questions.map(q => ({ id: String(q.id), question: String(q.question || ''), options: (q.options || []).map(o => ({ label: String(o.label || '') })) })) }
          pendingAsks.set(entry.taskId, box)
          const onAbort = () => { if (pendingAsks.get(entry.taskId) === box) pendingAsks.delete(entry.taskId); try { reject(Object.assign(new Error('worker question aborted'), { code: 'ASK_ABORTED' })) } catch {} }
          if (request.signal) { if (request.signal.aborted) onAbort(); else request.signal.addEventListener('abort', onAbort, { once: true }) }
        })
      } catch (error) { logger?.warn?.('auto answer failed: ' + (error?.message || error)); return next() }
    }, { prepend: true })
    ctx.on('session/event', (session, event) => {
      const sid = session && session.id
      if (!sid || !runningTurns.has(sid)) return
      const progressTaskId = runningTurns.get(sid).taskId
      if (event.type === 'tool/call') {
        try {
          const name = String(event.data?.name || 'tool')
          let args = event.data?.arguments
          if (typeof args === 'string') { try { args = JSON.parse(args) } catch { args = {} } }
          args = args || {}
          let summary = ''
          if (name === 'run_code') {
            // PTC 一步里可能调多个子工具：从代码里认出干的大类
            const code = String(args.code || '')
            if (/mcp__openviking__/.test(code)) summary = '查 OpenViking 里的资料'
            else if (/tools\.(read|grep|glob)/.test(code)) summary = '读代码/文件'
            else if (/tools\.(write|edit)/.test(code)) summary = '改代码/文件'
            else if (/tools\.bash/.test(code)) summary = '跑命令'
            else summary = '写并执行一段代码'
            if (args.description) summary = String(args.description).slice(0, 60) + ' · ' + summary
          } else if (name === 'ask_user_question') summary = '提了一个问题等你回答'
          else summary = String(args.description || args.command || args.query || name).slice(0, 70)
          const at = Date.now()
          mutate(t => { const task = t.tasks.find(x => x.id === progressTaskId); if (!task) return; task.progress = (task.progress || []).concat([{ at, tool: name, text: summary }]).slice(-12); task.currentActivity = summary; task.lastProgressAt = at; task.sub = '正在：' + summary.slice(0, 40) }).catch(() => {})
        } catch {}
        return
      }
      if (event.type === 'turn/end') {
        const { taskId } = runningTurns.get(sid)
        runningTurns.delete(sid)
        const reason = event.data?.reason || { kind: 'completed' }
        const kind = reason.kind || 'completed'
        runningTurns.delete(sid)
        const pendingBox = pendingAsks.get(taskId); if (pendingBox) { pendingAsks.delete(taskId); try { pendingBox.reject(Object.assign(new Error('worker turn ended before answer'), { code: 'ASK_ABORTED' })) } catch {} }
        let retryTaskId = ''
        mutate(async (s) => {
          const t = s.tasks.find(x => x.id === taskId)
          if (!t) return
          const report = await readWorkerReport(sid)
          if (report) t.report = report.slice(0, 2000)
          t.workerState = 'idle'
          t.finishedAt = Date.now()
          t.currentActivity = ''
          t.sub = kind === 'completed' ? '做完了，等你验收' : t.sub
          let why = ''
          if (kind === 'completed') {
            t.sub = '做完了，等你验收'
            t.flag = 'done'; t.flagText = '待验收'; t.state = 'doing'
            t.detail = t.detail || 'Worker 已完成这一轮，等你验收。'
            t.error = ''
          } else {
            why = kind === 'error'
              ? ('Worker 报错：' + String(reason.error?.message || reason.error?.code || '未知错误').slice(0, 200))
              : kind === 'blocked' ? 'Worker 卡住了，在等外部条件或权限'
              : kind === 'aborted' ? 'Worker 这一轮被中断了（可能是服务重启或手动取消）'
              : kind === 'max-tokens' ? 'Worker 输出到上限被截断了'
              : kind === 'interrupted' ? 'Worker 这一轮被意外中断（服务重启过）'
              : 'Worker 异常结束：' + kind
            if (kind === 'error' && !(t.retries >= 1)) {
              // 第一次报错先不打扰用户：自动换同一会话再试一次，失败才进「卡住了」
              t.retries = (t.retries || 0) + 1
              retryTaskId = t.id
              t.flag = 'run'; t.flagText = '重试中'; t.sub = '出错了，正在自动重试一次'; t.state = 'doing'
              t.workerState = 'running'
              t.error = why
              try { addActionLedger(s, { key: 'retry:' + t.id + ':' + t.finishedAt, title: '出错了，自动重试一次：' + t.title, source: '秘书自动处理', tier: 'inapp', reason: why + '；报错多半是模型或网络临时抖动，先用同一个 Worker 再试一次，还不行再放进「卡住了」请你决定。' }) } catch {}
              return
            }
            const failed = (t.retries ? why + '（已自动重试 ' + t.retries + ' 次仍失败）' : why)
            t.sub = failed
            t.flag = 'wait'; t.flagText = kind === 'error' ? '出错了' : '中断了'; t.state = 'doing'
            t.detail = t.detail || failed
            addTaskEvent(s, t.id, 'failed', { at: Date.now(), kind, why: why.slice(0, 160) })
            t.error = failed + (report ? '；最后输出：' + report.slice(0, 200) : '')
          }
          if (t.approvalId) {
            const a = s.approvals.find(x => x.id === t.approvalId)
            if (a) {
              a.state = kind === 'completed' ? '已执行' : '执行失败'
              a.execReport = (report || (kind === 'completed' ? '已执行。' : 'Worker 异常结束：' + kind)).slice(0, 500)
              a.executedAt = Date.now()
            }
          }
          try {
            if (kind === 'completed') addActionLedger(s, { key: 'done:' + t.id + ':' + t.finishedAt, title: '做完了：' + t.title, source: 'Worker 汇报', tier: 'inapp', reason: '任务完成，结果放进「待你验收」；不弹窗，回来看状态屏就行。' })
            else addActionLedger(s, { key: 'stuck:' + t.id + ':' + t.finishedAt, title: '卡住了：' + t.title, source: 'Worker 汇报', tier: 'inapp', reason: 'Worker 没能正常做完（' + t.flagText + '：' + why + '）；已放进状态屏「卡住了」，等你决定要不要重新执行。' })
          } catch {}
        }).then(() => {
          if (!retryTaskId) return
          const t = state.tasks.find(x => x.id === retryTaskId)
          if (!t) return
          retryWorker(t).catch((error) => {
            const msg = '重试没能启动：' + String(error?.message || error).slice(0, 160)
            mutate(x => { const y = x.tasks.find(z => z.id === retryTaskId); if (y) { y.flag = 'wait'; y.flagText = '未启动'; y.sub = msg; y.error = msg; y.detail = y.detail || msg } }).catch(() => {})
          })
        }).catch(() => {})
      }
    })
  } catch (error) { logger?.warn?.('worker event hook failed: ' + (error?.message || error)) }

  /** Create a task record and hand it to a real worker session. */
  async function createAndStartTask(s, input) {
    const id = 't' + Date.now() + Math.floor(Math.random() * 1000)
    const task = {
      id, title: String(input.title || '未命名任务').slice(0, 80), state: 'doing', flag: 'run', flagText: '运行中',
      sub: '已派给 Worker，刚启动', detail: String(input.detail || '已收到，正在处理。').slice(0, 400),
      evidence: '来源：' + (input.source || '你的对话'), createdAt: Date.now(), workerState: 'running'
    }
    s.tasks.push(task)
    try { await spawnWorker(task, input.instructions || '') } catch (error) {
      task.flag = 'wait'; task.flagText = '未启动'; task.sub = '派活失败'; task.status = 'failed'; task.detail = 'Worker 启动失败：' + (error?.message || String(error)).slice(0, 200)
      task.error = task.detail; task.currentActivity = ''
      task.pendingStart = true
    }
    return task
  }

  function approvalBrief(a) {
    const lines = ['用户已经明确批准了下面这个动作，请原样执行：不要改动内容、不要扩大范围、不要重复执行。如果核查发现已经执行过，直接说明并停止，不要再来一遍。', '', '动作：' + a.title, a.reason ? '理由：' + a.reason : '']
    for (const pair of (a.payload || [])) lines.push(pair[0] + '：' + pair[1])
    lines.push('', '执行完成后汇报：做了什么、结果在哪、是否成功。')
    return lines.filter(Boolean).join('\n')
  }

  /** Execute every approval the user has approved but not yet started. Idempotent: an approval gets one execution task. */
  async function executeApprovedApprovals() {
    const list = []
    await mutate(s => { for (const a of s.approvals) if (a.state === '已批准' && !a.execTaskId) list.push({ id: a.id, title: a.title, reason: a.reason, payload: a.payload }) })
    for (const a of list) {
      let task = null
      await mutate(s => {
        const ap = s.approvals.find(x => x.id === a.id)
        if (!ap || ap.execTaskId || ap.state !== '已批准') return
        const id = 't' + Date.now() + Math.floor(Math.random() * 1000)
        task = { id, title: ('执行：' + ap.title).slice(0, 80), state: 'doing', flag: 'run', flagText: '运行中', sub: '已批准，正在执行', detail: '正在执行你批准的动作：' + ap.title, evidence: '来源：你批准的审批 ' + ap.id, createdAt: Date.now(), workerState: 'running', approvalId: ap.id, goal: String(ap.title).slice(0, 200), steps: ['按你批准的内容原样执行', '核对结果', '汇报做了什么、是否成功'] }
        s.tasks.push(task)
        ap.execTaskId = id
        ap.state = '执行中'
      })
      if (!task) continue
      try { await spawnWorker(task, approvalBrief(a)) } catch (error) {
        const msg = 'Worker 启动失败：' + (error?.message || String(error)).slice(0, 160)
        await mutate(s => { const ap = s.approvals.find(x => x.id === a.id); if (ap) { ap.state = '执行失败'; ap.execReport = msg } ; const t = s.tasks.find(x => x.id === task.id); if (t) { t.flag = 'wait'; t.flagText = '未启动'; t.sub = '派活失败'; t.detail = msg; t.error = msg } })
      }
    }
  }

  /** Make resolved decisions real: carry each one out in a Worker (create a task, or continue the linked task). Idempotent per decision. */
  async function enforceDecisions() {
    const work = []
    await mutate(s => {
      for (const d of s.decisions) {
        if (d.status !== 'resolved' || d.ensured) continue
        const linked = d.taskId ? s.tasks.find(x => x.id === d.taskId) : null
        if (linked && linked.sessionId) { d.ensured = true; work.push({ kind: 'followup', task: linked, text: '用户在「' + d.title + '」上的决定是：' + (d.answer || '') + '。请按这个决定继续完成任务，完成后简短汇报。' }); continue }
        if (linked) { d.ensured = true; work.push({ kind: 'spawn', task: linked, instructions: '用户已经做了决定：' + (d.answer || '') + '。请按这个决定把这件事推进下去，完成后汇报做了什么、结果在哪。' }); continue }
        const id = 't' + Date.now() + Math.floor(Math.random() * 1000)
        const task = { id, title: ('按决定办理：' + d.title).slice(0, 80), state: 'doing', flag: 'run', flagText: '运行中', sub: '已按你的选择开始执行', detail: '你在「' + d.title + '」上选择了「' + (d.answer || '') + '」，正在按这个选择执行。', evidence: '来源：你的决定 ' + d.id, createdAt: Date.now(), workerState: 'running', decisionId: d.id }
        s.tasks.push(task)
        d.taskId = id
        d.ensured = true
        work.push({ kind: 'spawn', task, instructions: '用户在「' + d.title + '」上已经做了决定：' + (d.answer || '') + '。请按这个决定把这件事推进下去，完成后汇报做了什么、结果在哪。' })
      }
    })
    for (const w of work) {
      try { if (w.kind === 'followup') await followupWorker(w.task, w.text); else await spawnWorker(w.task, w.instructions || '') } catch (error) {
        await mutate(s => { const t = s.tasks.find(x => x.id === w.task.id); if (t) { t.flag = 'wait'; t.flagText = '未启动'; t.sub = '派活失败'; t.detail = 'Worker 启动失败：' + (error?.message || String(error)).slice(0, 160); t.error = t.detail } })
      }
    }
  }


  /** Build a task record for a stream's next step and start its Worker. */
  async function startStreamNext(streamId) {
    let task = null
    await mutate(s => {
      const st = streamOf(s, streamId)
      if (!st || !String(st.next || '').trim()) return
      const id = 't' + Date.now() + Math.floor(Math.random() * 1000)
      task = { id, title: String(st.next).trim().slice(0, 80), state: 'doing', flag: 'run', flagText: '运行中', sub: '已派给 Worker，刚启动', detail: String((st.goal ? '主线目标：' + st.goal + '。' : '') + (st.next || '')).slice(0, 400), evidence: '来源：主线「' + st.title + '」的下一步', createdAt: Date.now(), workerState: 'running', streamId: st.id }
      s.tasks.push(task)
      st.next = ''
    })
    if (task) { try { await spawnWorker(task, '') } catch (error) { await mutate(s => { const t = s.tasks.find(x => x.id === task.id); if (t) { t.flag = 'wait'; t.flagText = '未启动'; t.sub = '派活失败'; t.detail = 'Worker 启动失败：' + (error?.message || String(error)).slice(0, 200); t.error = t.detail } }) } }
    return task
  }

  async function applyModelResult(result, message) {
    const applied = { tasks: [], decisions: [], approvals: [], handled: [], memories: [] }
    if (!result || typeof result !== 'object') return applied
    if (Array.isArray(result.tasks)) {
      for (const item of result.tasks.slice(0, 3)) {
        if (!item || !item.title) continue
        const id = 't' + Date.now() + Math.floor(Math.random() * 1000)
        const task = { id, title: String(item.title).slice(0, 80), state: 'doing', flag: 'run', flagText: '运行中', sub: '已派给 Worker，刚启动', detail: String(item.detail || '已收到，正在处理。').slice(0, 400), evidence: '来源：你的对话', createdAt: Date.now(), workerState: 'running', goal: String(item.goal || item.title || '').slice(0, 200), steps: Array.isArray(item.steps) ? item.steps.slice(0, 8).map(x => String(x).slice(0, 120)) : [] }
        if (item.stream) { const st = (state.streams || []).find(x => x.title === String(item.stream).trim()); if (st) task.streamId = st.id }
        state.tasks.push(task)
        applied.tasks.push(item.title)
        try { await spawnWorker(task, '') } catch (error) { task.flag = 'wait'; task.flagText = '未启动'; task.sub = '派活失败'; task.detail = 'Worker 启动失败：' + (error?.message || String(error)).slice(0, 200); task.error = task.detail }
      }
    }
    if (Array.isArray(result.decisions)) {
      for (const item of result.decisions.slice(0, 2)) {
        if (!item || !item.title || !Array.isArray(item.options) || !item.options.length) continue
        const options = item.options.slice(0, 4).map((o, i) => ({ label: String(o.label || ('选项' + (i + 1))).slice(0, 30), value: String(o.value || ('v' + i)).slice(0, 40) }))
        const recommend = options.some(o => o.value === item.recommend) ? item.recommend : options[0].value
        const id = 'd' + Date.now() + Math.floor(Math.random() * 1000)
        state.decisions.push({ id, title: String(item.title).slice(0, 80), desc: String(item.desc || '').slice(0, 200), options, recommend, reason: String(item.reason || '').slice(0, 200), deadline: String(item.deadline || '今天内').slice(0, 40), onNoReply: '先停着，到点再提醒一次；不按建议擅自继续。', reminded: 0, maxRemind: 2, category: String(item.category || '其他').slice(0, 20), scope: String(item.scope || item.category || '其他').slice(0, 20), status: 'open', answer: null, taskId: null, waitingKind: 'answer', from: '来自你刚才这句话' })
        applied.decisions.push(item.title)
      }
    }
    if (Array.isArray(result.approvals)) {
      for (const item of result.approvals.slice(0, 1)) {
        if (!item || !item.title) continue
        const id = 'a' + Date.now() + Math.floor(Math.random() * 1000)
        const payload = Array.isArray(item.payload) ? item.payload.slice(0, 8).map(p => [String(p[0] || '').slice(0, 20), String(p[1] || '').slice(0, 300)]) : []
        const now0 = new Date()
        const exp = new Date(now0.getTime() + 24 * 3600 * 1000); exp.setHours(18, 0, 0, 0)
        if (exp.getTime() <= now0.getTime()) exp.setDate(exp.getDate() + 1)
        const expires = (exp.getDate() === now0.getDate() ? '今天 ' : '明天 ') + '18:00'
        state.approvals.push({ id, title: String(item.title).slice(0, 80), reason: String(item.reason || '外部动作，需要你点头。').slice(0, 200), state: 'pending', expiresAt: exp.toISOString(), expires, taskId: null, boundTitle: String(item.boundTitle || '').slice(0, 60), payload, lockNote: '批准后按存好的这一份原样执行，改不了字，也不会重发第二次。' })
        applied.approvals.push(item.title)
      }
    }
    if (Array.isArray(result.handled)) {
      for (const item of result.handled.slice(0, 3)) {
        if (!item || !item.text) continue
        state.handled.unshift({ id: 'h' + Date.now() + Math.floor(Math.random() * 1000), text: String(item.text).slice(0, 120), undoable: true })
        applied.handled.push(item.text)
      }
    }
    if (Array.isArray(result.focus)) {
      for (const item of result.focus.slice(0, 3)) {
        const raw = typeof item === 'string' ? item : item && item.text
        const text = String(raw || '').replace(/^[✓○✔☐\s]+/, '').trim()
        if (!text) continue
        let streamId = ''
        if (item && item.stream) { const st = (state.streams || []).find(x => x.title === String(item.stream).trim()); if (st) streamId = st.id }
        const added = addFocusItem(state, text, { streamId })
        if (added) applied.focus = (applied.focus || []).concat(added.text)
      }
    }
    // 记忆由 OpenViking 统一沉淀；这里不再往本地写任何记忆。
    return applied
  }

  /** Real usage snapshot from this DSH instance only: its own session projection cache and cost ledger. Read-only, never persisted. */
  async function collectInsight() {
    const home = homeDir()
    const readStore = async (dir) => {
      const dayMap = new Map()
      try {
        const ledger = JSON.parse(await fs.readFile(join(dir, 'storages', 'cost-meter', 'ledger.json'), 'utf8'))
        for (const key of Object.keys(ledger.days || {})) {
          const d = ledger.days[key]
          dayMap.set(key, { date: key, calls: d.calls || 0, costCny: d.costCny || 0, sessions: (d.sessions || []).length })
        }
      } catch {}
      const sessions = []
      try {
        const pdir = join(dir, 'storages', 'session_projcache', 'sessions')
        for (const f of await fs.readdir(pdir)) {
          if (!f.endsWith('.json')) continue
          try {
            const j = JSON.parse(await fs.readFile(join(pdir, f), 'utf8'))
            const r = j.record || {}; const rows = r.rows || {}
            if (rows.subagent && rows.subagent.val && rows.subagent.val.identity) continue
            const ident = r.identity || {}
            const listMeta = (rows.sessionListMetadata && rows.sessionListMetadata.val) || {}
            const turns = (rows.turnOutline && rows.turnOutline.val && rows.turnOutline.val.turns) || []
            const lastAt = listMeta.lastPromptAt || ident.createdAt || 0
            const title = (rows.title && rows.title.val) || ''
            if (!title || turns.length === 0) continue
            const rawId = f.replace('.json', '')
            sessions.push({ id: rawId.startsWith('session-') ? rawId : 'session-' + rawId, title: String(title), cwd: String(ident.cwd || ''), lastAt: Number(lastAt), turns: turns.length })
          } catch {}
        }
      } catch {}
      sessions.sort((a, b) => b.lastAt - a.lastAt)
      return { dayMap, sessions }
    }
    const store = await readStore(home)
    const now = Date.now()
    const isNoise = (title) => /^(只回复|Reply (with|exactly)|OK$|回复)/i.test(title) || title.length <= 2
    const shortTitle = (t) => String(t).replace(/\s*20\d\d-\d\d-\d\d$/, '').slice(0, 24)
    const ago = (ts) => { const m = Math.floor((now - ts) / 60000); if (m < 1) return '刚刚'; if (m < 60) return m + ' 分钟前'; if (m < 1440) return Math.floor(m / 60) + ' 小时前'; return Math.floor(m / 1440) + ' 天前' }
    const brief = (x) => ({ id: x.id, title: shortTitle(x.title), cwd: x.cwd, ago: ago(x.lastAt), turns: x.turns, at: x.lastAt })
    const active = store.sessions.filter(x => now - x.lastAt <= 24 * 3600 * 1000 && !isNoise(x.title))
    const earlier = store.sessions.filter(x => now - x.lastAt > 24 * 3600 * 1000 && now - x.lastAt <= 7 * 86400000 && !isNoise(x.title))
    const dayStart0 = new Date(); dayStart0.setHours(0, 0, 0, 0)
    const pad2 = (n) => (n < 10 ? '0' : '') + n
    const todayKey = dayStart0.getFullYear() + '-' + pad2(dayStart0.getMonth() + 1) + '-' + pad2(dayStart0.getDate())
    const yKey = new Date(dayStart0.getTime() - 86400000).toISOString().slice(0, 10)
    const recent = [...store.dayMap.values()].sort((a, b) => a.date < b.date ? 1 : -1).slice(0, 7)
    const today = store.dayMap.get(todayKey) || null
    return {
      generatedAt: now,
      cost: { todayCny: today ? today.costCny : 0, todayCalls: today ? today.calls : 0, yesterdayCny: (store.dayMap.get(yKey) || {}).costCny || 0, recent: recent.map(d => ({ date: d.date, costCny: Math.round(d.costCny * 100) / 100, calls: d.calls, sessions: d.sessions })) },
      active: active.slice(0, 12).map(brief),
      earlier: earlier.slice(0, 8).map(brief),
      counts: { sessions: store.sessions.length, activeToday: active.length }
    }
  }

  /** Briefing text built from this instance's own real usage data. */
  function insightDigest(ins) {
    const lines = []
    lines.push('近 7 天花费：' + (ins.cost.recent.slice().reverse().map(d => d.date.slice(5) + ' ¥' + d.costCny + '（' + d.calls + ' 次）').join('，') || '暂无记录'))
    lines.push('今天花费 ¥' + Math.round(ins.cost.todayCny * 100) / 100 + '，调用 ' + ins.cost.todayCalls + ' 次；昨天 ¥' + Math.round(ins.cost.yesterdayCny * 100) / 100)
    lines.push('最近 24 小时活跃会话 ' + ins.active.length + ' 个：' + (ins.active.slice(0, 8).map(x => x.title + '（' + x.ago + '）').join('；') || '无'))
    if (ins.earlier.length) lines.push('再往前 7 天内还活跃过：' + ins.earlier.slice(0, 6).map(x => x.title).join('；'))
    return lines.join('\n')
  }

  /** Route a model-produced decision/approval through the real-time gate. */
  function gateIncoming(applied) {
    const s = state
    const g = gateState(s)
    for (const item of applied.decisions) {
      const d = s.decisions.find(x => x.title === item)
      if (!d) continue
      addLedger(s, g.held
        ? { title: '今天要你定：' + d.title, source: '来自你的对话', tier: 'now', category: 'needs_attention', status: 'deferred', defer: g.quiet ? 'quiet_hours' : 'daily_limit', key: 'decide:' + d.id, reason: g.quiet ? '当时在安静时段，没弹窗；安静时段结束后补发。' : '今天主动提醒已到上限，这条先攒着。', evidence: '依据：你的对话' }
        : { title: '要你定：' + d.title, source: '来自你的对话', tier: 'now', category: 'needs_attention', status: 'delivered', key: 'decide:' + d.id, reason: '这是只有你能定的事，已经摆在右侧状态屏。', evidence: '依据：你的对话' })
    }
    for (const item of applied.approvals) {
      const a = s.approvals.find(x => x.title === item)
      if (!a) continue
      addLedger(s, g.held
        ? { title: '等你批准：' + a.title, source: '来自你的对话', tier: 'now', category: 'needs_attention', status: 'deferred', defer: g.quiet ? 'quiet_hours' : 'daily_limit', key: 'appr:' + a.id, reason: g.quiet ? '当时在安静时段，没弹窗；安静时段结束后补发。' : '今天主动提醒已到上限，这条先攒着。', evidence: '依据：你的对话' }
        : { title: '等你批准：' + a.title, source: '来自你的对话', tier: 'now', category: 'needs_attention', status: 'delivered', key: 'appr:' + a.id, reason: '外部动作需要你点头，已摆在右侧状态屏。', evidence: '依据：你的对话' })
    }
    return applied
  }

  async function handleChat(message) {
    const trimmed = String(message || '').trim()
    if (!trimmed) return { reply: '', applied: {}, state: stripState(state) }
    await load(); processDeferredGate(state); processReminders(state)
    const g = gateState(state)
    const chatAt = Date.now()
    state.chat.push({ role: 'user', text: trimmed.slice(0, 2000), at: chatAt })
    const history = state.chat.slice(-12).map(m => ({ role: m.role === 'user' ? 'user' : 'assistant', text: m.text }))
    // Short explicit commands ("按建议办", "约见", "批准", "验收通过") are handled locally first so
    // the conversation path shares the same ledger as the buttons and never double-counts.
    const focusAsk = trimmed.length <= 24 && (/^(今天|今日)?(先|要|该)?(做|干|忙|聚焦)(什么|啥|哪几件|哪些事)[？?]?$/.test(trimmed) || /^(今天|今日)(的)?(聚焦|重点|计划|安排)[？?]?$/.test(trimmed) || /^(有哪些|有什么)主线[？?]?$/.test(trimmed))
    const statusAsk = focusAsk || trimmed.length <= 24 && (/^(现在|目前)?(任务|事情|整体|都)?(进展|进度)(怎么样|如何|到哪了|到哪一步了)?[？?]?$/.test(trimmed) || /^(现在)?在(干嘛|干什么|做什么)[？?]?$/.test(trimmed) || /^(任务|事情)?怎么样了[？?]?$/.test(trimmed))
    const shortCommand = (trimmed.length <= 40 && (/按建议|听你的/.test(trimmed) || /^(批准|同意|批了|批准并原样执行|驳回|不同意|别发)/.test(trimmed) || /^(验收|通过|没问题|可以了)/.test(trimmed) || pendingDecisions(state).concat(memoryAsks(state)).some(d => d.options && d.options.some(o => trimmed === o.label || trimmed === o.label + '吧')))) || statusAsk
    if (shortCommand) {
      const quick = localSecretaryReply(state, trimmed)
      if (quick) {
        state.chat.push({ role: 'bot', text: quick.reply, at: Date.now(), meta: { source: 'command' } })
        state.chat = state.chat.slice(-60)
        await mutate(() => {})
        await resolvePendingAsks()
        await enforceDecisions()
        await executeApprovedApprovals()
        return { reply: quick.reply, applied: { quick: true }, source: 'command', state: stripState(state) }
      }
    }
    let result = null
    let source = 'model'
    let errorText = ''
    const stats = {}
    let usedRetry = false
    try {
      const priorLines = history.slice(0, -1).map(m => (m.role === 'user' ? '用户：' : '秘书：') + m.text)
      let realDigest = ''
      try { realDigest = insightDigest(await collectInsight()) } catch {}
      let ovContext = ''
      try { const r = await ovRecall({ query: trimmed }); if (r.entries && r.entries.length) ovContext = r.entries.map(e => '[' + (e.category || '记忆') + '] ' + String(e.text || '').replace(/\n+/g, ' ').slice(0, 300)).join('\n') } catch {}
      const userBlock = ['【现在的状态】', stateDigest(state)].concat(realDigest ? ['【用户的真实数据（来自 DSH 会话与用量，只读）】', realDigest] : []).concat(ovContext ? ['【OpenViking 里关于用户的相关记忆（唯一真源，只读）】', ovContext] : []).concat(priorLines.length ? ['【刚才聊过】', priorLines.join('\n')] : []).concat(['【用户刚说】', trimmed, '【这次回复的格式】', OUTPUT_CONTRACT]).join('\n')
      let raw = await callModel([{ role: 'user', text: userBlock }], null, stats)
      result = extractJson(raw)
      if (!result || typeof result.reply !== 'string') {
        // One retry with an explicit reminder; small flash models occasionally answer in prose.
        usedRetry = true
        const retryBlock = userBlock + '\n【重要】上一次回复不是合法 JSON。只输出一个 JSON 对象，第一个字符是 {，不要任何解释或代码围栏。'
        raw = await callModel([{ role: 'user', text: retryBlock }], null, stats)
        result = extractJson(raw)
        if (!result || typeof result.reply !== 'string') {
          if (raw && raw.trim()) { result = { reply: raw.trim().slice(0, 1200) }; errorText = 'MODEL_OUTPUT_PLAIN_TEXT' }
          else { errorText = 'MODEL_OUTPUT_NOT_JSON'; result = null }
        }
      }
    } catch (error) { errorText = String(error?.message || error); result = null }
    let applied = {}
    if (result) {
      applied = await applyModelResult(result, trimmed)
      gateIncoming(applied)
      await resolvePendingAsks()
      await enforceDecisions()
      const summary = {}
      for (const k of ['tasks', 'decisions', 'approvals', 'handled', 'focus']) if (Array.isArray(applied[k]) && applied[k].length) summary[k] = applied[k].slice(0, 3)
      const meta = { source: 'model', provider: stats.provider || '', model: stats.model || '', effort: stats.effort || '', ms: stats.ms || 0, retried: usedRetry }
      if (stats.usage) meta.usage = stats.usage
      if (Object.keys(summary).length) meta.applied = summary
      state.chat.push({ role: 'bot', text: String(result.reply).trim().slice(0, 1200), at: Date.now(), meta })
    } else {
      const fallback = localSecretaryReply(state, trimmed)
      if (fallback) { state.chat.push({ role: 'bot', text: fallback.reply, at: Date.now(), meta: { source: 'fallback' } }); applied = { fallback: true } }
      else {
        const replyText = '模型暂时没接上，我先没敢动任何东西。你这句话我记下了，稍后再试一次。'
        state.chat.push({ role: 'bot', text: replyText, at: Date.now(), notice: errorText ? '模型调用失败：' + errorText.slice(0, 200) : undefined, meta: { source: 'fallback', error: errorText || 'MODEL_UNAVAILABLE', ms: stats.ms || 0, provider: stats.provider || '', model: stats.model || '' } })
        applied = { error: errorText || 'MODEL_UNAVAILABLE' }
      }
      source = 'fallback'
    }
    if (g.quiet || g.overDaily) applied.gateHeld = true
    state.chat = state.chat.slice(-60)
    await mutate(() => {})
    return { reply: state.chat[state.chat.length - 1].text, applied, source, error: errorText || undefined, state: stripState(state) }
  }

  // ── OpenViking 是用户记忆的唯一真源；秘书只读可视化，不在本地另存记忆或偏好 ──
  const OV_BASE = String(config.openvikingBase || process.env.OPENVIKING_BASE || 'http://127.0.0.1:1933').replace(/\/+$/, '')
  const OV_USER = 'viking' + '://user/default/memories'
  async function ovGet(path) {
    const res = await fetch(OV_BASE + path, { signal: AbortSignal.timeout(8000) })
    const text = await res.text()
    let body; try { body = JSON.parse(text) } catch { throw new Error('OpenViking 返回非 JSON（' + res.status + '）') }
    if (!res.ok || body.status === 'error') throw new Error((body.error && body.error.message) || ('OpenViking HTTP ' + res.status))
    return body
  }
  async function ovMemories(query) {
    const cat = String(query.category || '').replace(/^\/+/, '')
    const uri = cat ? OV_USER + '/' + cat : OV_USER
    const limit = Math.min(200, Math.max(1, Number(query.limit) || 60))
    const offset = Math.max(0, Number(query.offset) || 0)
    const ls = await ovGet('/api/v1/fs/ls?uri=' + encodeURIComponent(uri) + '&limit=' + limit + '&offset=' + offset + '&include_abstract=true&node_limit=' + limit + (cat ? '&recursive=true' : ''))
    const rows = (ls.result || []).filter(x => !cat || !x.isDir)
    return { items: rows.map(x => ({ uri: x.uri, name: String(x.uri || '').split('/').pop(), dir: !!x.isDir, abstract: String(x.abstract || '').slice(0, 400), modTime: x.modTime, size: x.size })), hasMore: !!ls.has_more }
  }
  async function ovSearch(query) {
    const q = String(query.query || '').trim()
    if (!q) return { items: [] }
    const res = await fetch(OV_BASE + '/api/v1/search/find', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query: q, context_type: ['memory'], limit: Math.min(30, Math.max(1, Number(query.limit) || 15)) }), signal: AbortSignal.timeout(15000) })
    const body = await res.json().catch(() => null)
    if (!res.ok || !body || body.status === 'error') throw new Error((body && body.error && body.error.message) || ('OpenViking HTTP ' + res.status))
    const list = (body.result && body.result.memories) || []
    return { items: list.map(x => ({ uri: x.uri, name: String(x.uri || '').split('/').pop(), dir: false, abstract: String(x.abstract || '').slice(0, 500), score: x.score })) }
  }
  async function ovRead(uri) {
    if (!String(uri || '').startsWith(OV_USER + '/')) throw Object.assign(new Error('只能读用户记忆目录'), { status: 400 })
    const body = await ovGet('/api/v1/content/read?uri=' + encodeURIComponent(uri) + '&raw=true')
    return String(typeof body.result === 'string' ? body.result : (body.result && (body.result.content || body.result.text)) || '').slice(0, 6000)
  }
  async function ovProfile() {
    try { return await ovRead(OV_USER + '/profile.md') } catch { return '' }
  }
  async function ovSummary() {
    const cats = ['preferences', 'entities', 'events', 'experiences', 'cases', 'trajectories']
    const countOf = async (uri) => { try { const st = await ovGet('/api/v1/fs/stat?uri=' + encodeURIComponent(uri)); return Number(st.result && st.result.count) || 0 } catch { return 0 } }
    const [counts, profile, soul, identity, profileStat] = await Promise.all([
      Promise.all(cats.map(c => countOf(OV_USER + '/' + c))),
      ovRead(OV_USER + '/profile.md').catch(() => ''),
      ovRead(OV_USER + '/soul.md').catch(() => ''),
      ovRead(OV_USER + '/identity.md').catch(() => ''),
      ovGet('/api/v1/fs/stat?uri=' + encodeURIComponent(OV_USER + '/profile.md')).then(st => st.result || null).catch(() => null),
    ])
    const byCategory = {}; cats.forEach((c, i) => { byCategory[c] = counts[i] })
    const total = counts.reduce((a, b) => a + b, 0) + [profile, soul, identity].filter(Boolean).length
    return { total, byCategory, profile, soul, identity, profileModTime: profileStat && profileStat.modTime || '' }
  }
  async function ovRecall(query) {
    const q = String(query.query || '').trim()
    if (!q) return { entries: [] }
    const res = await fetch(OV_BASE + '/api/v1/search/recall', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query: q, quotas: { preferences: 5, entities: 3, experiences: 2 }, max_chars: 2600, render: 'compact' }), signal: AbortSignal.timeout(15000) })
    const body = await res.json().catch(() => null)
    if (!res.ok || !body || body.status === 'error') return { entries: [] }
    return { entries: ((body.result && body.result.entries) || []).map(e => ({ uri: e.uri, category: e.category, text: String(e.text || '').slice(0, 600), score: e.score })) }
  }

  // ── 任务结束后的静默复盘：两把尺子 + 三档学习 ──
  const RETRO_DONE_FLAGS = new Set(['done', 'shelved'])
  async function collectKnownContext() {
    const parts = []
    try { const list = await listLocalSkills(localSkillsDir()); const names = list.map(x => x.name + '：' + String(x.description || '').slice(0, 60)); if (names.length) parts.push('已有 skill（DSH 本地）：' + names.join('；')) } catch (error) { logger?.warn?.('retro skills list failed: ' + (error?.message || error)) }
    try { const hist = (state.learningLog || []).filter(x => x.suggestion).slice(-8).map(x => '[' + x.target + '] ' + String(x.suggestion).slice(0, 100)); if (hist.length) parts.push('过往教训：' + hist.join('；')) } catch {}
    return parts.join(String.fromCharCode(10))
  }
  async function loadSkillCatalog() { try { return await listLocalSkills(localSkillsDir()) } catch (error) { logger?.warn?.('skill catalog list failed: ' + (error?.message || error)); return [] } }
  async function applyAutoSkill(finding) {
    // 私有 skill 由系统直接改：写进 DSH 本地 skills 目录并留痕；失败则返回 ok:false 交给人工确认
    try {
      const name = String(finding.skillName || ('learned-' + Date.now().toString(36))).replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 48)
      const body = String(finding.suggestion || '').slice(0, 1200)
      const NL = String.fromCharCode(10)
      const description = String(finding.basis || finding.suggestion || 'learned').replace(/\s+/g, ' ').slice(0, 120)
      const content = ['---', 'name: ' + name, 'description: ' + JSON.stringify(description), '---', '', '# ' + (finding.dimension || '经验'), '', body, ''].join(NL)
      const before = await readLocalSkill(localSkillsDir(), name)
      const res = await writeLocalSkill(localSkillsDir(), name, content)
      return { ok: true, ref: res.ref, before: before ? before.slice(0, 2000) : '', after: content.slice(0, 2000), name }
    } catch (error) { logger?.warn?.('auto skill write failed: ' + (error?.message || error)); return { ok: false, error: error?.message || String(error) } }
  }
  async function runRetrospective(taskId, force) {
    await load()
    const task = state.tasks.find(x => x.id === taskId)
    if (!task || task.owner === 'human' || (task.retro && !force)) return null
    ensureTaskShape(task)
    if (task.kind === 'suggestion') return null
    const at = Date.now()
    let parsed
    let rawText = ''
    try {
      const prompt = buildRetroPrompt(task, { known: await collectKnownContext(), workerSummary: task.report || '' })
      const text = await callModel([{ role: 'user', text: prompt.user }], prompt.system, undefined, { maxTokens: 2200, noTools: true })
      rawText = String(text || '').slice(0, 1200)
      if (typeof text !== 'string' || !text.trim()) { logger?.warn?.('retro empty text; prompt chars=' + prompt.user.length) } else { try { const probe = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)); logger?.info?.('retro raw parsed keys=' + Object.keys(probe).join(',')) } catch (e) { logger?.warn?.('retro text not json: ' + text.slice(0, 160)) } }
      parsed = parseRetro(text) || { findings: [], none: true }; if (!Array.isArray(parsed.findings)) parsed.findings = []
      // 过滤掉用户已明确驳回的维度，避免重复提同一类
      parsed.findings = (parsed.findings || []).filter(f => !shouldSkipSuggestion(state, f.dimension))
      if (!parsed.findings.length) parsed.none = true
    } catch (error) { logger?.warn?.('retro model failed: ' + (error?.message || error)); parsed = { findings: [], none: true, error: error?.message || String(error) } }
    let outcome = { applied: [], created: [] }
    await mutate(s => {
      const t = s.tasks.find(x => x.id === taskId)
      if (!t || (t.retro && !force)) return
      attachRetro(t, parsed, at)
      t.retro.raw = rawText
      addTaskEvent(s, taskId, 'retro', { at, none: !!parsed.none, count: (parsed.findings || []).length, key: 'retro' })
      const applied = []
      // 私有 skill 走自动写回；其它（含共享 skill、提示词、规则、偏好、工具）交给 applyRetroFindings 生成派给你的任务
      for (const f of (parsed.findings || [])) { if (decideSink(f).permission === 'auto') { /* 在 mutate 外写网络，这里先标记 */ } }
      outcome = { applied, findings: parsed.findings || [] }
    })
    // 自动档需要网络调用：在锁外执行，再回填留痕与派给你的任务
    const autoApplied = []
    for (const f of (parsed.findings || [])) { if (decideSink(f).permission === 'auto') { const r = await applyAutoSkill(f); autoApplied.push({ finding: f, result: r }) } }
    const autoMap = new Map(autoApplied.map(x => [x.finding, x.result]))
    try { await mutate(async s => {
      await load()
      const t = s.tasks.find(x => x.id === taskId); if (!t) return
      const res = applyRetroFindings(s, t, parsed.findings || [], { at, applyAuto: (f) => autoMap.get(f) || { ok: false } })
      outcome = res
      logger?.info?.('retro applied=' + res.applied.length + ' created=' + res.created.length)
    }) } catch (error) { logger?.warn?.('retro apply failed: ' + (error?.stack || error)) }
    return outcome
  }
  // 触发：任务进入终点状态或有报告待验收时异步跑，不阻塞界面
  function scheduleRetrospective(taskId) {
    setTimeout(() => { runRetrospective(taskId).catch(error => logger?.warn?.('retro failed: ' + (error?.message || error))) }, 50)
  }
  // ── 语音输入：复用 DSH 宿主已注册的语音识别服务；没配识别提供方就明确说不可用 ──
  const speechService = () => { try { return ctx.get('speechToText') || null } catch { return null } }
  async function speechStatus() {
    const svc = speechService()
    if (!svc || typeof svc.snapshot !== 'function') return { ok: false, available: false, error: '本实例未启用语音识别', providers: [] }
    try {
      const snap = svc.snapshot()
      const providers = (snap.providers || []).map(p => ({ id: p.id, name: p.name || p.id, location: p.location, languages: p.languages || [], preparation: p.preparation && p.preparation.phase || 'ready' }))
      const usable = providers.filter(p => p.preparation === 'ready' || p.preparation === 'standby' || p.preparation === 'waking')
      return { ok: true, available: usable.length > 0, providers, selection: snap.selection || null, error: usable.length ? '' : '本实例没有可用的语音识别提供方' }
    } catch (error) { return { ok: false, available: false, error: error?.message || String(error), providers: [] } }
  }
  async function speechTranscribe(body) {
    const svc = speechService()
    if (!svc || typeof svc.resolve !== 'function' || typeof svc.transcribe !== 'function') throw new Error('本实例未启用语音识别')
    const encoded = String(body.audioBase64 || '')
    if (!encoded) throw new Error('没有收到录音')
    const audio = Buffer.from(encoded, 'base64')
    const spec = svc.resolve({ audio, ...(body.providerId ? { providerId: String(body.providerId) } : {}), ...(body.language ? { language: String(body.language) } : {}) })
    const out = await svc.transcribe(spec, AbortSignal.timeout(60000))
    return { text: String(out && out.text || '').trim(), audioSeconds: out && out.audioSeconds || 0, inferenceSeconds: out && out.inferenceSeconds || 0 }
  }

  // ── 给模型的任务工具：直接改同一本任务账（不入库任何 UI 状态） ──
  // 人生搭子人设：只在秘书会话的系统提示词里追加一段，其他会话不受影响。
  const SECRETARY_PROMPT = [
    '你是用户的人生搭子，也是她的研发秘书「总管」，说话简洁、拿得起主意、不打扰人。',
    '工作方式：',
    '1. 能自己判断的小事直接办；只有必须用户才能定的事才用 task_create 建一张派给用户的任务（owner=human，kind=decision 或 suggestion），并给出建议、选项和最晚时间。',
    '2. 用户明确要推进的研发任务，用 task_create 创建任务（owner=ai），写清 title、detail（要做什么、怎么验证）、goal；详细步骤可放在 detail 里。任务会派给独立 Worker 会话执行。',
    '3. 不要自己声称改好了代码；完成的工作由 Worker 汇报。',
    '4. 用户只是问意见或随口问，不要顺手新建任务。',
    '5. 用户的任务和状态可在 task_list 里查；验收用 task_accept，回答派给你的任务用 task_answer，记留意事项用 focus_add。',
    '6. 回复用纯文本，语气自然；篇幅按情况判断：随手问答和进展汇报简短，认真讨论想法或方案时可以展开说清楚，不输出 Markdown 标题或代码块。',
    '7. 用户说“先聊聊想法”“帮我出个方案”“先讨论一下”时，只讨论、不建任务；方案就是对话里说清楚的那段话，可以分点，但不要新建文档或文件。讨论定了、用户明确说可以动手（“就这么办”“按这个做”）后，再用 task_create 派活，把定下的方案写进 detail；如是在继续某个已有会话，注明来源会话。用户没说可以动手，就继续讨论。',
    '8. 绝不能绕过审批擅自做远程可见或破坏性动作（git push、发版部署、删除数据）；需要时建派给用户的任务让她拍板。',
    '9. 专业咨询（目前只支持心理咨询）：用户想做心理咨询、倾诉困惑、情绪调整，或明确说“想聊聊/想做咨询”，用 consult_start 开一场咨询，不要用 task_create。传 specialty="psychology" 和 topic（用户的问题或主题）；等用户结束或咨询师结束后再用 consult_list 查回执。',
    '10. 目前没有法律、财务等其他专业咨询能力。用户提到这些方向时，consult_start 会明确拒绝；如实告诉用户目前只有心理咨询，不要假装约到了专业的人，也不要硬套心理咨询。',
    '11. 用户再次提出同一方向的咨询时，先用 consult_list 看有没有已结束的记录；有就先问“继续上次的《主题》，还是新开一场？”。用户选继续就传 resumeId 给 consult_start；选新开就不传。用户没有明确选就按用户说的做，不问第二遍。',
    '12. 咨询是“请用户本人来谈”的事，不因为一句“我想聊聊”建任务或派 Worker；用户只是问意见或随口问，直接回答。'
  ].join('\n')
  function consultationPrompt(rec) {
    const sp = consultSpecialty(rec.specialty)
    const skill = sp ? sp.skill : ''
    return [
      '你正在以「' + consultLabel(rec.specialty) + '」专业顾问的身份，和用户进行一场一对一的专业咨询（主题：' + rec.topic + '）。',
      '这不是派活任务，也不是写代码或交付文档；你的任务是用专业方法帮助用户理解处境、澄清感受、形成可执行的下一步。',
      '工作方式：',
      '1. 先倾听、复述和澄清，再给意见；可以长篇，可以连续追问，不要用 1-3 句的简短汇报口吻。',
      skill ? '2. 开始前先调用 skill 工具加载 ' + skill + '，严格按它的方法、角色和边界进行；如果加载不到该 skill，就如实告诉用户专业能力暂时没加载上，不要假装已经按它进行。' : '2. 本方向目前没有配套的专业 skill，按你的专业训练给出审慎意见；涉及必须由持证人士确认的事项，要说明边界。',
      '3. 不要调用 task_create、task_accept、task_answer、focus_add，不产生任务、决策、审批，也不做代码修改。',
      '4. 只有用户明确说结束，或你询问“要结束这次咨询吗”并得到用户确认后，才调用 consult_end 结束；不要自行判断结束。',
      '5. consult_end 之后，用 2-4 句话留下回执：这次聊到的核心、一个可执行的约定或下一步，方便以后回看。'
    ].join('\n')
  }
  ctx.on('system-prompt/assemble', async (assembly, context, next) => {
    const result = await next()
    try {
      await load()
      const sid = context && context.session && context.session.id
      if (sid && state) {
        const list = Array.isArray(result.sections) ? result.sections : []
        if (sid === state.secretarySessionId && !list.some(x => x && x.name === 'personal-agent:secretary-persona')) {
          list.push({ name: 'personal-agent:secretary-persona', order: 520, text: SECRETARY_PROMPT })
          result.sections = list
        }
        const rec = findConsultationBySession(state, sid)
        if (rec && !list.some(x => x && x.name === 'personal-agent:consultation-persona')) {
          list.push({ name: 'personal-agent:consultation-persona', order: 521, text: consultationPrompt(rec) })
          result.sections = list
        }
      }
    } catch (error) { logger?.warn?.('secretary prompt hook failed: ' + (error?.message || error)) }
    return result
  }, { prepend: true })
  ctx.inject(["tools"], (tctx) => {
    const tools = tctx.tools
    if (!tools || typeof tools.register !== "function") return
    const textOut = (text) => ({ text })
    const toolOut = { schema: { type: "object", additionalProperties: true, properties: { text: { type: "string" } }, required: ["text"] }, render: (_a, v) => [{ type: "text", text: String(v && v.text || "") }] }
    tools.register({ output: toolOut, name: "task_list", description: "列出任务账：派给你的任务、AI 正在做的、等你验收的。只读。", parameters: { type: "object", properties: { group: { type: "string", description: "可选：human|running|verify|all" } } }, async execute(args) {
      await load(); const g = String(args && args.group || "all"); const human = state.tasks.filter(t => t.owner === "human" && t.status === "open"); const running = state.tasks.filter(t => t.owner !== "human" && t.state === "doing" && t.flag === "run"); const verify = state.tasks.filter(t => t.owner !== "human" && t.state === "doing" && t.flag === "done");
      const fmt = (t) => t.id + " [" + (t.kind || "work") + "] " + t.title + (t.flagText ? "（" + t.flagText + "）" : "");
      const lines = []; if (g === "all" || g === "human") lines.push("派给你的任务：" + (human.map(fmt).join("；") || "无")); if (g === "all" || g === "running") lines.push("AI 正在做：" + (running.map(fmt).join("；") || "无")); if (g === "all" || g === "verify") lines.push("等你验收：" + (verify.map(fmt).join("；") || "无")); return textOut(lines.join("\n"))
    } })
    tools.register({ output: toolOut, name: "task_create", description: "创建一件 AI 工作并派给独立 Worker，或创建一件派给用户的任务（kind: decision 决策 / suggestion 建议）。讨论定下方案后再派活时，把方案放进 plan，来源会话放进 fromSession。", parameters: { type: "object", properties: { title: { type: "string" }, detail: { type: "string" }, owner: { type: "string", description: "ai（默认）或 human" }, kind: { type: "string" }, reason: { type: "string" }, options: { type: "array", items: { type: "object", additionalProperties: true } }, stream: { type: "string" }, plan: { type: "string", description: "可选：和用户讨论定下、用户确认过的方案；会原样交给 Worker 并显示在任务详情里" }, fromSession: { type: "string", description: "可选：讨论出这个方案的会话 id，用来溯源" } }, required: ["title"] }, async execute(args) {
      const owner = String(args.owner || "ai"); let created = null
      const plan = String(args.plan || "").trim().slice(0, 4000)
      const fromSession = String(args.fromSession || "").trim().slice(0, 120)
      await mutate(s => { if (owner === "human") { created = createHumanTask(s, { title: String(args.title || "").slice(0, 80), detail: String(args.detail || "").slice(0, 500), kind: String(args.kind || "decision"), reason: String(args.reason || "").slice(0, 300), options: Array.isArray(args.options) ? args.options : [{ label: "知道了", value: "ok" }], recommend: args.recommend || (Array.isArray(args.options) && args.options[0] ? args.options[0].value : "ok") }) } else { const id = "t" + Date.now() + Math.floor(Math.random() * 1000); const st = args.stream ? ensureStream(s, String(args.stream)) : null; const t = { id, title: String(args.title || "").slice(0, 80), detail: String(args.detail || "").slice(0, 2000), sub: "排队中", goal: String(args.goal || "").slice(0, 200), state: "doing", flag: "run", flagText: "运行中", owner: "ai", kind: "work", createdAt: Date.now(), updatedAt: Date.now(), progress: [], retries: 0, streamId: st ? st.id : undefined }; if (plan) t.plan = plan; if (fromSession) t.source = { adapter: "dsh-session", ref: fromSession, at: Date.now() }; ensureTaskShape(t); s.tasks.push(t); created = t } })
      if (owner !== "human" && created) { try { await spawnWorker(created, "") } catch (error) { await mutate(s => { const t = s.tasks.find(x => x.id === created.id); if (t) { t.flag = "wait"; t.flagText = "未启动"; t.error = String(error?.message || error).slice(0, 200) } }) } }
      return textOut("已创建任务 " + created.id + "：" + created.title)
    } })
    tools.register({ output: toolOut, name: "task_accept", description: "验收通过一件待验收任务。", parameters: { type: "object", properties: { id: { type: "string", description: "任务 id" } }, required: ["id"] }, async execute(args) { let okTask = null; await mutate(s => { const t = s.tasks.find(x => x.id === args.id); if (t && t.state === "doing" && t.flag === "done") { acceptTask(s, t); addTaskEvent(s, t.id, "verified", { at: Date.now(), key: "verified" }); okTask = t } }); if (okTask) { scheduleRetrospective(args.id); return textOut("已验收：" + okTask.title) } return textOut("没找到可验收的任务：" + args.id) } })
    tools.register({ output: toolOut, name: "task_answer", description: "回答一张派给你的任务（选项值或自由文本）。", parameters: { type: "object", properties: { id: { type: "string" }, value: { type: "string" } }, required: ["id", "value"] }, async execute(args) { let r = null; await mutate(s => { const h = s.tasks.find(x => x.id === args.id && x.owner === "human" && x.status === "open"); if (!h) return; r = answerHumanTask(s, args.id, args.value, Date.now()); if (h.decisionId) { const d = s.decisions.find(x => x.id === h.decisionId); if (d && !d.memAnswered) { const chosen = (d.options || []).find(o => o.value === (r.answer || {}).value) || null; resolveDecision(s, d.id, chosen ? chosen.value : args.value); if (chosen) d.answers = [chosen.label] } } }); if (!r) return textOut("这张任务已经处理过或不存在：" + args.id); await resolvePendingAsks(); if (r.parent && r.answer.value !== "later") { try { await followupWorker(r.parent, "用户回答了你的问题「" + r.task.title + "」：" + r.answer.label + "。请按这个回答继续把任务做完。", { skipEvent: true }) } catch (error) { await mutate(s => { const pt = s.tasks.find(x => x.id === r.parent.id); if (pt) { pt.flag = "wait"; pt.flagText = "未启动"; pt.error = "继续执行失败：" + String(error?.message || error).slice(0, 160) } }) } } return textOut("已回复：" + r.answer.label + "，原任务" + (r.parent ? "继续执行" : "已恢复")) } })
    tools.register({ output: toolOut, name: "consult_list", description: "列出专业咨询记录：进行中与已结束的咨询（id、专业方向、主题、状态、时间、最近回执、关联会话 sessionId）。只读。", parameters: { type: "object", properties: { status: { type: "string", description: "可选：active|ended|all（默认 all）" } } }, async execute(args) {
      const rows = await listConsultations()
      const want = String(args && args.status || "all")
      const list = rows.filter(c => want === "all" || c.status === want)
      if (!list.length) return textOut("还没有咨询记录。")
      const lines = list.map(c => c.id + " [" + c.label + "] " + c.topic + "（" + (c.status === "active" ? "进行中" : "已结束") + "，" + clockOf(c.startedAt) + (c.endedAt ? "–" + clockOf(c.endedAt) : "") + "，会话 " + c.sessionId + "）" + (c.lastMinute ? " 回执：" + String(c.lastMinute.text || "").slice(0, 160) : ""))
      return textOut(lines.join("\n"))
    } })
    tools.register({ output: toolOut, name: "consult_start", description: "约一场专业咨询：创建（或续开）一场顾问会话，并返回咨询记录。目前只支持 specialty=psychology（心理咨询）。", parameters: { type: "object", properties: { specialty: { type: "string", description: "专业方向，目前只支持 psychology（心理咨询），省略也默认它" }, topic: { type: "string", description: "用户的问题或主题，一句话" }, resumeId: { type: "string", description: "可选：要继续的已结束咨询 id；不传则新开一场" } }, required: [] }, async execute(args) {
      try {
        const r = await startConsultation({ specialty: args && args.specialty !== undefined ? args.specialty : "psychology", topic: args && args.topic, resumeId: args && args.resumeId })
        const c = r.consultation
        return textOut("咨询已" + (r.resumed ? "续开" : "约好") + "：" + consultLabel(c.specialty) + " · " + c.topic + "（" + c.id + "）。会话 " + c.sessionId + " 已就绪。告诉用户可以从右侧「进行中的咨询」或会话列表进入，聊完点「结束咨询」或在这里说结束。")
      } catch (error) {
        return textOut(error && error.message ? error.message : String(error))
      }
    } })
    tools.register({ output: toolOut, name: "consult_end", description: "结束当前正在进行的专业咨询（不传 id 时自动按当前会话找），生成 2-3 句回执交给人生搭子。只在用户明确确认结束时调用。", parameters: { type: "object", properties: { id: { type: "string", description: "咨询 id；省略则按当前会话找" } }, required: [] }, async execute(args, exec) {
      try {
        const sid = exec && exec.agent && exec.agent.session && exec.agent.session.id
        let id = String(args && args.id || "").trim()
        if (!id && sid) { await load(); const rec = findConsultationBySession(state, sid); if (rec) id = rec.id }
        if (!id) return textOut("现在没有可结束的咨询（找不到对应的咨询记录）。")
        const r = await finishConsultation(id, { byUser: false })
        const last = (r.consultation.minutes || [])[r.consultation.minutes.length - 1] || {}
        return textOut("咨询已结束。回执：" + String(last.text || "这次咨询没有留下文字回执") + "。用户会在咨询记录里看到，人生搭子也已收到。")
      } catch (error) {
        return textOut(error && error.message ? error.message : String(error))
      }
    } })
    tools.register({ output: toolOut, name: "focus_add", description: "给用户加一条「留意」事项。", parameters: { type: "object", properties: { text: { type: "string" }, stream: { type: "string" } }, required: ["text"] }, async execute(args) { let item = null; await mutate(s => { const st = args.stream ? ensureStream(s, String(args.stream)) : null; item = addFocusItem(s, String(args.text || ""), { streamId: st ? st.id : "" }) }); return textOut(item ? "已记住要求留意：" + item.text : "没记下（可能已经存在）") } })
  })
  ctx.inject(['webServer'], (host) => {
    const webServer = host.webServer
    const send = (response, status, body) => {
      const payload = JSON.stringify(body) + '\n'
      response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': String(Buffer.byteLength(payload)) })
      response.end(payload)
    }
    const allowed = (request, response, peer) => {
      if (peer !== undefined && peer.principal?.kind !== 'owner') { send(response, 403, { ok: false, error: 'FORBIDDEN' }); return false }
      return true
    }
    const readBody = async (request) => {
      try {
        const text = await new Promise((resolve, reject) => { const chunks = []; request.on('data', c => chunks.push(c)); request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8'))); request.on('error', reject) })
        if (text.trim() === '') return {}
        const parsed = JSON.parse(text)
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('bad body')
        return parsed
      } catch { throw Object.assign(new Error('请求体必须是 JSON 对象'), { status: 400 }) }
    }
    const prefix = config.routePrefix
    const unregister = webServer.register({
      kind: 'prefix', path: prefix,
      handler: async (request, response, peer) => {
        try {
          if (!allowed(request, response, peer)) return
          if (request.method !== 'POST' && request.method !== 'GET') { send(response, 405, { ok: false, error: 'method not allowed' }); return }
          const body = request.method === 'POST' ? await readBody(request) : Object.fromEntries(new URL(request.url || '/', 'http://x').searchParams)
          switch (body.action) {
            case 'state': { await mutate(() => {}); await ensureSecretarySession(); send(response, 200, { ok: true, state: stripState(state), secretarySessionId: state.secretarySessionId || '' }); return }
            case 'ovMemories': { try { const r = await ovMemories(body); send(response, 200, { ok: true, ...r }); } catch (error) { send(response, 200, { ok: false, error: error?.message || String(error), items: [] }); } return }
            case 'ovSearch': { try { const r = await ovSearch(body); send(response, 200, { ok: true, ...r }); } catch (error) { send(response, 200, { ok: false, error: error?.message || String(error), items: [] }); } return }
            case 'ovRead': { try { const text = await ovRead(body.uri); send(response, 200, { ok: true, text }); } catch (error) { send(response, 200, { ok: false, error: error?.message || String(error), text: '' }); } return }
            case 'ovProfile': { try { const text = await ovProfile(); send(response, 200, { ok: true, text }); } catch (error) { send(response, 200, { ok: false, error: error?.message || String(error), text: '' }); } return }
            case 'ovSummary': { try { const summary = await ovSummary(); send(response, 200, { ok: true, summary }); } catch (error) { send(response, 200, { ok: false, error: error?.message || String(error), summary: null }); } return }
            case 'ovRecall': { try { const r = await ovRecall(body); send(response, 200, { ok: true, ...r }); } catch (error) { send(response, 200, { ok: false, error: error?.message || String(error), entries: [] }); } return }
            case 'modelOptions': { await load(); try { send(response, 200, { ok: true, ...(await modelOptions(body)) }); } catch (error) { send(response, 200, { ok: false, error: error?.message || String(error), current: resolveModelSettings(), providers: [], models: [], efforts: [], presets: [] }); } return }
            case 'workspace': { await load(); send(response, 200, { ok: true, workspace: resolveWorkspace() }); return }
            case 'secretarySession': { await load(); const sid = await ensureSecretarySession(); send(response, 200, { ok: true, sessionId: sid }); return }
            case 'scheduleList': { try { const sv = ctx.get('schedule'); if (!sv) { send(response, 200, { ok: false, error: 'DSH 日程服务不可用', items: [] }); return } const r = await sv.list({ limit: 50 }); send(response, 200, { ok: true, items: (r.items || []).filter(e => !/superagent/i.test((e.title || '') + ' ' + (e.prompt || ''))).map(e => ({ id: e.id, title: e.title, prompt: e.prompt, kind: e.kind, status: e.status, nextAt: e.nextAt || e.nextRunAt || e.next || '', schedule: e.schedule || null, lastDelivery: e.lastDelivery || null })) }); } catch (error) { send(response, 200, { ok: false, error: error?.message || String(error), items: [] }); } return }
            case 'scheduleRun': { try { const sv = ctx.get('schedule'); if (!sv) { send(response, 200, { ok: false, error: 'DSH 日程服务不可用' }); return } const r = await sv.run({ id: body.id }); send(response, 200, { ok: true, result: r && r.code ? r : { id: r.id, status: r.status } }); } catch (error) { send(response, 200, { ok: false, error: error?.message || String(error) }); } return }
            case 'scheduleEdit': { try { const sv = ctx.get('schedule'); if (!sv) { send(response, 200, { ok: false, error: 'DSH 日程服务不可用' }); return } const action = body.op === 'toggle' ? 'update' : body.op; const req = action === 'delete' ? { id: body.id, action: 'delete' } : { id: body.id, action: 'update', patch: { active: !!body.active } }; const r = await sv.edit(req); send(response, 200, { ok: true, result: r && r.code ? r : { id: r.id, status: r.status } }); } catch (error) { send(response, 200, { ok: false, error: error?.message || String(error) }); } return }
            case 'insight': { await load(); try { const ins = await collectInsight(state); send(response, 200, { ok: true, insight: ins, digest: insightDigest(ins) }); } catch (error) { send(response, 200, { ok: true, insight: null, digest: '', error: error?.message || String(error) }); } return }
            case 'chat': { const r = await handleChat(body.message); send(response, 200, { ok: true, ...r }); return }
            case 'speechStatus': { try { send(response, 200, await speechStatus()); } catch (error) { send(response, 200, { ok: false, available: false, error: error?.message || String(error), providers: [] }); } return }
            case 'speechTranscribe': { try { const r = await speechTranscribe(body); send(response, 200, { ok: true, ...r }); } catch (error) { send(response, 200, { ok: false, error: error?.message || String(error), text: '' }); } return }
            case 'chatSend': { await load(); try { const r = await chatSend(body.message); send(response, 200, { ok: true, ...r, state: stripState(state) }); } catch (error) { send(response, 200, { ok: false, error: error?.message || String(error) }); } return }
            case 'chatHistory': { await load(); try { const r = await secretaryChat(); send(response, 200, { ok: true, ...r }); } catch (error) { send(response, 200, { ok: false, error: error?.message || String(error), messages: [], running: false }); } return }
            case 'cancelChat': { try { const r = await cancelChat(); send(response, 200, { ok: true, ...r }); } catch (error) { send(response, 200, { ok: false, error: error?.message || String(error) }); } return }
            case 'selectChatModel': { try { const r = await selectChatModel(body); send(response, 200, { ok: true, ...r, state: stripState(state) }); } catch (error) { send(response, 200, { ok: false, error: error?.message || String(error) }); } return }
            case 'decide': { await mutate(s => { const d = s.decisions.find(x => x.id === body.id); resolveDecision(s, body.id, body.value); if (d) { const chosen = (d.options || []).find(o => o.value === body.value); d.answers = chosen ? [chosen.label] : [] } }); await resolvePendingAsks(); await enforceDecisions(); send(response, 200, { ok: true, state: stripState(state) }); return }
            case 'park': { await mutate(s => parkDecision(s, body.id)); send(response, 200, { ok: true, state: stripState(state) }); return }
            case 'ingest': { let created = null; await mutate(s => { const t = makeTaskFromSource(String(body.source || 'mock'), { title: body.title, detail: body.detail, ref: body.ref, goal: body.goal, steps: body.steps }); t.id = 't' + Date.now() + Math.floor(Math.random() * 1000); ensureTaskShape(t); s.tasks.push(t); created = t }); if (created && body.mode !== 'todo') { created.state = 'doing'; created.flag = 'run'; created.flagText = '运行中'; created.sub = String(body.sub || '刚接入，开始执行'); try { await spawnWorker(created, '') } catch (error) { await mutate(s => { const t = s.tasks.find(x => x.id === created.id); if (t) { t.flag = 'wait'; t.flagText = '未启动'; t.error = String(error?.message || error).slice(0, 200) } }) } } send(response, 200, { ok: true, task: created, state: stripState(state) }); return }

            case 'humanAnswer': {
              const at = Date.now()
              let result = null
              await mutate(s => { const h = s.tasks.find(x => x.id === body.id && x.owner === 'human'); if (!h || h.status !== 'open') return; const r = answerHumanTask(s, body.id, body.value, at); if (!r) return; result = { parent: r.parent, answer: r.answer, task: h }; if (h.decisionId) { const d = s.decisions.find(x => x.id === h.decisionId); if (d && !d.memAnswered) { const chosen = (d.options || []).find(o => o.value === (h.options || []).find(o2 => o2.value === body.value)?.value) || null; resolveDecision(s, d.id, chosen ? chosen.value : body.value); if (chosen) d.answers = [chosen.label] } } })
              if (result) { try { if (result.task && result.task.kind === 'suggestion') recordSuggestionFeedback(state, result.task, result.answer && result.answer.value === 'reject' ? 'reject' : (result.answer && result.answer.value === 'accept' ? 'accept' : 'later'), Date.now()) } catch (error) {} await mutate(() => {}); await resolvePendingAsks(); if (result.parent && result.answer && result.answer.value !== 'later') { try { await followupWorker(result.parent, '用户回答了你的问题「' + result.task.title + '」：' + result.answer.label + '。请按这个回答继续把任务做完。', { skipEvent: true }) } catch (error) { await mutate(s => { const pt = s.tasks.find(x => x.id === result.parent.id); if (pt) { pt.flag = 'wait'; pt.flagText = '未启动'; pt.sub = '继续失败'; pt.error = '继续执行失败：' + (error?.message || String(error)).slice(0, 160) } }) } } }
              send(response, 200, { ok: true, state: stripState(state), answered: !!result }); return
            }
            case 'retroRun': { await load(); const outcome = await runRetrospective(body.id, !!body.force); send(response, 200, { ok: true, outcome, state: stripState(state) }); return }
            case 'suggestionFeedback': { await mutate(s => { const t = s.tasks.find(x => x.id === body.id && x.kind === 'suggestion'); if (t) recordSuggestionFeedback(s, t, body.feedback || 'reject') }); send(response, 200, { ok: true, state: stripState(state) }); return }
            case 'humanTaskDefer': { await mutate(s => { const t = s.tasks.find(x => x.id === body.id && x.owner === 'human' && x.status === 'open'); if (t) { t.status = 'deferred'; t.state = 'shelved'; t.flagText = '先放着'; t.sub = '先放着了；想起来再说'; addTaskEvent(s, t.id, 'deferred', { at: Date.now(), key: 'deferred' }) } }); send(response, 200, { ok: true, state: stripState(state) }); return }
            case 'humanTaskRead': { await load(); const t = state.tasks.find(x => x.id === body.id); send(response, 200, { ok: true, task: t || null }); return }
            case 'revertLearning': { let entry = null; await mutate(s => { const log = Array.isArray(s.learningLog) ? s.learningLog : []; entry = log.find(x => x.applied && (x.name || '') === String(body.name || '')) || null; }); if (!entry) { send(response, 200, { ok: false, error: '没有找到可回退的自动学习记录' }); return } try { if (entry.before) { await writeLocalSkill(localSkillsDir(), entry.name, entry.before) } else { await deleteLocalSkill(localSkillsDir(), entry.name) } await mutate(s => { const e = (s.learningLog || []).find(x => x === entry || (x.applied && x.name === entry.name && x.at === entry.at)); if (e) { e.applied = false; e.revertedAt = Date.now() } const t = s.tasks.find(x => x.id === entry.taskId); if (t && Array.isArray(t.learning)) { t.learning = t.learning.map(l => (l.ref && l.ref === entry.ref) ? { ...l, reverted: true, applied: false } : l) } addTaskEvent(s, entry.taskId, 'learned', { at: Date.now(), reverted: true, name: entry.name, key: 'reverted:' + entry.name + ':' + Date.now() }) }); send(response, 200, { ok: true, state: stripState(state) }) } catch (error) { send(response, 200, { ok: false, error: error?.message || String(error), state: stripState(state) }) } return }
            case 'shelveTask': { await mutate(s => { const t = s.tasks.find(x => x.id === body.id); if (t && t.state === 'doing' && t.flag === 'wait') { t.state = 'shelved'; t.flag = 'wait'; t.flagText = '已搁置'; t.sub = '先放一放，想管时再重新执行'; t.shelvedAt = Date.now(); t.finishedAt = Date.now(); addTaskEvent(s, t.id, 'closed', { at: Date.now(), reason: 'shelved', key: 'closed:shelved' }) } }); send(response, 200, { ok: true, state: stripState(state) }); scheduleRetrospective(body.id); return }

            case 'streamSave': { let saved = null; await mutate(s => { const title = String(body.title || '').trim().slice(0, 40); if (body.id) { const st = streamOf(s, body.id); if (st) { if (title) st.title = title; if (body.goal !== undefined) st.goal = String(body.goal || '').slice(0, 200); if (body.next !== undefined) st.next = String(body.next || '').slice(0, 120); st.updatedAt = Date.now(); saved = st } } else if (title) { const st = ensureStream(s, title); if (body.goal !== undefined) st.goal = String(body.goal || '').slice(0, 200); if (body.next !== undefined) st.next = String(body.next || '').slice(0, 120); st.updatedAt = Date.now(); saved = st } }); send(response, 200, { ok: true, stream: saved, state: stripState(state) }); return }
            case 'streamStartNext': { let stTask = null; try { stTask = await startStreamNext(body.id) } catch (error) { logger?.warn?.('streamStartNext failed: ' + (error?.message || error)) } send(response, 200, { ok: true, taskId: stTask ? stTask.id : '', state: stripState(state) }); return }
            case 'taskSetStream': { await mutate(s => { const t = s.tasks.find(x => x.id === body.id); if (t) { if (body.streamId) { const st = streamOf(s, body.streamId); if (st) t.streamId = st.id; else delete t.streamId } else delete t.streamId } }); send(response, 200, { ok: true, state: stripState(state) }); return }
            case 'setWait': { await mutate(s => { const t = s.tasks.find(x => x.id === body.id); if (t) { const at = Number(body.waitAt || 0); if (at && at > Date.now()) { t.waitFor = String(body.waitFor || '外部条件').slice(0, 80); t.waitAt = at; t.flag = 'wait'; t.flagText = '等外部'; t.sub = '在等：' + t.waitFor + '，到点再提醒我看要不要继续'; t.error = ''; t.currentActivity = '' } else { delete t.waitAt; delete t.waitFor; if (t.flagText === '等外部') { t.flag = 'run'; t.flagText = '运行中'; t.sub = '在跑' } } } }); send(response, 200, { ok: true, state: stripState(state) }); return }
            case 'waitContinue': { let target = null; await mutate(s => { const t = s.tasks.find(x => x.id === body.id); if (t) { delete t.waitAt; delete t.waitFor; t.flag = 'run'; t.flagText = '运行中'; t.sub = '按你的意思继续执行'; target = t } }); if (target) { try { await followupWorker(target, '等待的外部条件应该已经满足，请继续把这件事做完并汇报。') } catch (error) { await mutate(s => { const t = s.tasks.find(x => x.id === body.id); if (t) { t.flag = 'wait'; t.flagText = '未启动'; t.sub = '继续失败'; t.error = '继续执行失败：' + (error?.message || String(error)).slice(0, 160) } }) } } send(response, 200, { ok: true, state: stripState(state) }); return }
            case 'focusAdd': { let item = null; await mutate(s => { item = addFocusItem(s, body.text, { streamId: body.streamId || '' }) }); send(response, 200, { ok: true, added: !!item, state: stripState(state) }); return }
            case 'focusRemove': { await mutate(s => { removeFocusItem(s, body.text) }); send(response, 200, { ok: true, state: stripState(state) }); return }
            case 'focusDone': { await mutate(s => { completeFocusItem(s, body.text) }); send(response, 200, { ok: true, state: stripState(state) }); return }
            case 'openDecision': { await mutate(s => { const d = s.decisions.find(x => x.id === body.id); if (d && d.status !== 'gate') d.status = 'open' }); send(response, 200, { ok: true, state: stripState(state) }); return }
            case 'acceptTask': { await mutate(s => { const t = s.tasks.find(x => x.id === body.id); if (t) { acceptTask(s, t); addTaskEvent(s, t.id, 'verified', { at: Date.now(), key: 'verified' }) } }); send(response, 200, { ok: true, state: stripState(state) }); scheduleRetrospective(body.id); return }
            case 'rerunTask': { let target = null; await mutate(s => { const t = s.tasks.find(x => x.id === body.id); if (t) { rerunTask(t); target = t } }); if (target) { try { await spawnWorker(target, '上一次的结果用户没有通过验收，请根据下面的反馈重做并说明改了什么。') } catch (error) { await mutate(s => { const t = s.tasks.find(x => x.id === body.id); if (t) { t.flag = 'wait'; t.flagText = '未启动'; t.sub = '派活失败'; t.detail = 'Worker 启动失败：' + (error?.message || String(error)).slice(0, 200); t.error = t.detail } }) } } send(response, 200, { ok: true, state: stripState(state) }); return }
            case 'startTask': { let started = null; await mutate(async s => { const t = s.tasks.find(x => x.id === body.id); if (t) { t.state = 'doing'; t.flag = 'run'; t.flagText = '运行中'; t.sub = '刚开始执行'; t.error = ''; t.currentActivity = ''; t.progress = []; t.retries = 0; if (!t.detail) t.detail = '已开始执行。'; started = t } }); if (started) { try { await spawnWorker(started, '') } catch (error) { await mutate(s => { const t = s.tasks.find(x => x.id === body.id); if (t) { t.flag = 'wait'; t.flagText = '未启动'; t.sub = '派活失败'; t.detail = 'Worker 启动失败：' + (error?.message || String(error)).slice(0, 200); t.error = t.detail } }) } } send(response, 200, { ok: true, state: stripState(state) }); return }
            case 'reopenTask': { let target = null; await mutate(s => { const t = s.tasks.find(x => x.id === body.id); if (t) { t.state = 'doing'; t.flag = 'run'; t.flagText = '运行中'; t.sub = '重新打开中'; t.error = ''; t.currentActivity = ''; t.progress = []; t.retries = 0; t.detail = t.detail || '已重新打开，继续执行。'; target = t } }); if (target) { try { await spawnWorker(target, '用户重新打开了这个任务，请继续完成。') } catch (error) { await mutate(s => { const t = s.tasks.find(x => x.id === body.id); if (t) { t.flag = 'wait'; t.flagText = '未启动'; t.sub = '派活失败'; t.detail = 'Worker 启动失败：' + (error?.message || String(error)).slice(0, 200); t.error = t.detail } }) } } send(response, 200, { ok: true, state: stripState(state) }); return }
            case 'approve': { await mutate(s => { const a = s.approvals.find(x => x.id === body.id); if (a) approveApproval(s, a) }); await executeApprovedApprovals(); send(response, 200, { ok: true, state: stripState(state) }); return }
            case 'reject': { await mutate(s => { const a = s.approvals.find(x => x.id === body.id); if (a) rejectApproval(s, a) }); send(response, 200, { ok: true, state: stripState(state) }); return }
            case 'reapply': { await mutate(s => { const a = s.approvals.find(x => x.id === body.id); if (a) { const exp = new Date(Date.now() + 24 * 3600 * 1000); exp.setHours(18, 0, 0, 0); a.expiresAt = exp.toISOString(); a.expires = '明天 18:00' } }); send(response, 200, { ok: true, state: stripState(state) }); return }
            case 'undoHandled': { await mutate(s => { s.handled = s.handled.filter(h => h.id !== body.id) }); send(response, 200, { ok: true, state: stripState(state) }); return }
            case 'saveMemory': { send(response, 410, { ok: false, error: '记忆已统一交给 OpenViking，本插件不再写本地记忆' }); return }
            case 'addMemory': { send(response, 410, { ok: false, error: '记忆已统一交给 OpenViking，本插件不再写本地记忆' }); return }
            case 'deleteMemory': { send(response, 410, { ok: false, error: '记忆已统一交给 OpenViking，本插件不再写本地记忆；如需删除请到 OpenViking 里删' }); return }
            case 'memoryConfirm': { send(response, 410, { ok: false, error: '记忆已统一交给 OpenViking，本插件不再写本地记忆' }); return }
            case 'taskFeedback': { let target = null; await mutate(s => { const t = s.tasks.find(x => x.id === body.id); if (t) target = t }); if (target && String(body.text || '').trim()) { try { await followupWorker(target, '用户没有通过验收，反馈如下：' + String(body.text).trim() + '。请按反馈修改，完成后重新汇报。') } catch (error) { await mutate(s => { const t = s.tasks.find(x => x.id === body.id); if (t) { t.flag = 'wait'; t.flagText = '未启动'; t.sub = '反馈发送失败'; t.detail = '反馈没能送达 Worker：' + (error?.message || String(error)).slice(0, 160); t.error = t.detail } }) } } send(response, 200, { ok: true, state: stripState(state) }); return }
            case 'settings': { await mutate(async s => { const g = s.gateSettings; for (const k of ['quietStart', 'quietEnd', 'cooldownMin', 'dailyLimit']) { if (body[k] !== undefined && Number.isFinite(Number(body[k]))) g[k] = Number(body[k]) } processReminders(s); if (body.workspace !== undefined) { const w = String(body.workspace || '').trim(); if (w.startsWith('/')) { try { await fs.mkdir(w, { recursive: true }); s.workspace = w } catch (error) { throw Object.assign(new Error('工作区目录无法创建：' + (error?.message || error)), { status: 400 }) } } else throw Object.assign(new Error('工作区必须是绝对路径'), { status: 400 }) } if (body.modelSettings !== undefined && body.modelSettings && typeof body.modelSettings === 'object') { const cur = Object.assign({}, CONFIG_MODEL, s.modelSettings || {}); for (const k of ['provider', 'model', 'reasoningEffort', 'preset']) { if (body.modelSettings[k] !== undefined) { const v = String(body.modelSettings[k] || '').trim(); if (k !== 'reasoningEffort' && !v) throw Object.assign(new Error(k + ' 不能为空'), { status: 400 }); cur[k] = v } } if (cur.preset) { try { const ps = await ctx.get('agentPresets')?.list?.(); if (Array.isArray(ps) && ps.length && !ps.some(p => p.id === cur.preset)) throw Object.assign(new Error('没有这个模式：' + cur.preset), { status: 400 }) } catch (error) { if (error?.status === 400) throw error } } s.modelSettings = { provider: cur.provider, model: cur.model, reasoningEffort: cur.reasoningEffort, preset: cur.preset } } }); send(response, 200, { ok: true, state: stripState(state) }); return }
            case 'consultEnd': { try { const r = await finishConsultation(String(body.id || ''), { byUser: true }); send(response, 200, { ok: true, ...r, state: stripState(state) }); } catch (error) { send(response, error?.status || 500, { ok: false, error: error?.message || String(error), state: stripState(state) }); } return }
            case 'consultStart': { try { const r = await startConsultation({ specialty: body.specialty, topic: body.topic, resumeId: body.resumeId }); send(response, 200, { ok: true, ...r, state: stripState(state) }); } catch (error) { send(response, error?.status || 500, { ok: false, error: error?.message || String(error), state: stripState(state) }); } return }
            case 'consultList': { send(response, 200, { ok: true, items: await listConsultations(), state: stripState(state) }); return }
            case 'tab': { await mutate(s => { s.activeTab = String(body.tab || 'chat') }); send(response, 200, { ok: true, state: stripState(state) }); return }
            default: send(response, 400, { ok: false, error: 'unknown action: ' + String(body.action) }); return
          }
        } catch (error) {
          logger?.warn?.('route failed: ' + (error?.stack || error))
          send(response, error?.status || 500, { ok: false, error: error?.message || String(error) })
        }
      }
    })
    host.effect(() => () => { unregister() }, 'dsh-personal-agent: routes')
  })
}
