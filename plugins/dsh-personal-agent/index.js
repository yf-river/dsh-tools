// copy-merge-20261229 B low-risk marker
// copy-merge-20261229 A low-risk marker
/**
 * dsh-personal-agent host half: persistent state, HTTP surface for the
 * Web client, and the secretary's LLM-backed conversation.
 *
 * The state file lives under the profile's DSH home so 8080 and 8081 never
 * share data. Every mutation is synchronous on one in-memory object and
 * persisted atomically; the browser half renders only what the server returns.
 */
import { promises as fs, existsSync, readdirSync, readFileSync } from 'node:fs'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { randomUUID, createHash } from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { createRequire } from 'node:module'
import { createSeed, ensureState, snapshot, resolveDecision, parkDecision, acceptTask, rerunTask, approveApproval, rejectApproval, processDeferredGate, processReminders, addLedger, addLedgerIfAbsent, addActionLedger, pendingDecisions, memoryAsks, pendingApprovals, expiredApprovals, verifyingTasks, runningTasks, recOption, gateState, isExpired, nowMinutes, minutesSinceLastNow, ensureStream, streamOf, focusItems, addFocusItem, removeFocusItem, completeFocusItem, processWaits, doneTasksByDay, doneTaskRow, doneTaskAdmissible, donePlainConclusion, doneArtifactsOf, doneArtifactPath, reviewCategoryOf, isReviewRejected, recordReviewRejection, undoReviewRejection } from './lib/core.mjs'
import { ensureTaskShape, addTaskEvent, addConversationDecision, latestConversationDecision, createHumanTask, answerHumanTask, deferHumanTask, restoreHumanTask, acceptTaskGroup, reconcileBatchedFollowers, deliveryKeyOf, deliveryTasksOf, awaitingAcceptance, acceptReady, pendingSecretaryReview, isTaskAccepted, isTaskEffective, taskLifecycle, effectHintOf, effectMethodFromReport, doneTaskNoChangeNeeded, buildAcceptanceNotice, buildReviewNotice, buildSuggestionAcceptedNotice, markTaskEffective, markDeliveryEffective, resetAcceptance, normalizeTaskCard, renderTaskCard, ensureBrief, applyBriefPatch, renderBrief, renderBriefDiff, briefActivityOf, briefLinksOf, renderProjectCatalog, parseReportLines, BRIEF_LIMITS, factDecisions, keepReportTail, backfillProjectSediment } from './lib/core.mjs'
import { normalizeSteps, resetStepProgress, finishStepProgress, applyStepUpdate, actionLineOf } from './lib/steps.mjs'
import { CONSULT_SPECIALTIES, consultSpecialty, activeConsultations, findConsultationBySession, createConsultationRecord, reopenConsultationRecord, endConsultationRecord } from './lib/core.mjs'
import { findOpenHumanTaskForText, writeLocalSkill, readLocalSkill, deleteLocalSkill, listLocalSkills, attachRetro } from './lib/integration.mjs'
import { createDefaultRegistry, pickSkillsFor, isCopyOnlyClientChange, COPY_ONLY_UI_NOTE, decideSink, makeTaskFromSource } from './lib/adapters.mjs'
import { applyRetroFindings, recordSuggestionFeedback, shouldSkipSuggestion, repairSuggestionRejectRecords } from './lib/learning.mjs'
import { buildRetroPrompt, parseRetro } from './lib/retro.mjs'
import { selectRetroBackfill, withRetroRetryReminder } from './lib/retro-backfill.mjs'
import { buildRetroWindowContext, RETRO_SPEED_FACTS } from './lib/retro-window.mjs'
import { REVIEW_JUDGE_SYSTEM, buildReviewJudgeInput, parseReviewVerdict, reviewEvidenceSupported, judgeDigestOf } from './lib/review-judge.mjs'
import { projectEvents, metricsOf } from './lib/chat.mjs'
import { DEFAULT_MAX_AUTO_RESUMES, RECOVERY_WAIT_MS, RECOVERY_LATE_WATCH_MS, RECOVERING_SUB, RESENDING_SUB, reconcileAfterRestart, resumeCountOf, restartResumeLabel, recoveryEntryFor, isResumedEntry, isFreshRecoveryReport, inRecoveryWindow, withResumeGuard, isInfrastructureTurnEnd } from './lib/restart-recovery.mjs'
import { createSecretaryReminderTracker, REMINDER_MINUTES_DEFAULT, REMINDER_COOLDOWN_MINUTES_DEFAULT } from './lib/reminder.mjs'
import { ensureNotes, addNote, updateNote, findNote, completeNote, restoreNote, removeNote, noteStats, promoteNoteToFocus, linkNoteToTask, markNoteDelegated, cleanNoteText, NOTE_TEXT_MAX } from './lib/notes.mjs'
import { QA_BUCKET_MS, QA_DISCLAIMER, qaBucketKey, qaBucketRange, qaBucketLabel, collectTurns, sliceBucket, detectSignals, effectsDigest, buildQaReviewInput, QA_REVIEW_SYSTEM, parseQaVerdictDetailed, pruneQa, appendHandbookCandidate, handbookCandidateKey, syncHandbookCards, handbookCandidateIdOf, HANDBOOK_CARD_SOURCE, HANDBOOK_CARD_ID_PREFIX, qaIdleSignalLines, qaIdleFindings } from './lib/qa.mjs'
import { judgeSummaries } from './lib/review-judge.mjs'
import { DECISION_CARD_POLISH_SYSTEM, buildDecisionCardPolishInput, parseDecisionCardPolish, fallbackDecisionCardPolish } from './lib/decision-card-polish.mjs'
import { QUEUED_FLAG_TEXT, HELD_FLAG_TEXT, QUEUED_SUB, isQueueWaiting, isQueuedDeliveryTask, isHeldDeliveryTask, isWorkerRunning, isTaskFinishedForDelivery, blocksDeliveryQueue, markDeliveryQueued, markDeliveryHeld, deliveryAllDelivered as deliveryGroupDelivered, pendingDeliveryQueues } from './lib/delivery-queue.mjs'
import { DEFAULT_MERGE_CHECK_TIMEOUT_MS, DEFAULT_MAX_FIX_ATTEMPTS, changedFilesForCheck, summarizeCheckForNotice } from './lib/delivery-check.mjs'
import { fileURLToPath } from 'node:url'

export const name = 'dsh-personal-agent'
export const inject = ['agents', 'sessionController', 'workspaceRegistry', 'permissionPresets', 'sessionPersistence']

const PLUGIN_DIR = dirname(fileURLToPath(import.meta.url))
const DEFAULTS = { provider: 'codebuddy', model: 'deepseek-v4.1-flash', reasoningEffort: 'low', preset: 'ptc', routePrefix: '/plugin/dsh-personal-agent', stateFile: '', workspace: '/data/ida/ai/secretary-workspace', autoContinueInfrastructure: true, reminderMinutes: REMINDER_MINUTES_DEFAULT, reminderCooldownMinutes: REMINDER_COOLDOWN_MINUTES_DEFAULT, deliveryMergeCheck: true, mergeCheckTimeoutMs: DEFAULT_MERGE_CHECK_TIMEOUT_MS, mergeCheckMaxFixes: DEFAULT_MAX_FIX_ATTEMPTS, mergeCheckQueueMax: 8, mergeCheckQueueTimeoutMs: 10 * 60 * 1000 }
const NO_OP_TOOL = Object.freeze({ name: 'noop', description: 'No action is needed. Do not call this tool; answer in plain text.', parameters: { type: 'object', additionalProperties: false, properties: {} } })

function homeDir() {
  return process.env.DSH_HOME || join(process.env.HOME || '/root', '.dsh')
}

function positiveMinutes(value, fallback) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : fallback
}

export function resolveConfig(config = {}) {
  return {
    ...DEFAULTS, ...(config || {}),
    reminderMinutes: positiveMinutes(config?.reminderMinutes, REMINDER_MINUTES_DEFAULT),
    reminderCooldownMinutes: positiveMinutes(config?.reminderCooldownMinutes, REMINDER_COOLDOWN_MINUTES_DEFAULT),
    deliveryMergeCheck: config?.deliveryMergeCheck !== false,
    mergeCheckTimeoutMs: positiveMinutes(config?.mergeCheckTimeoutMs, DEFAULT_MERGE_CHECK_TIMEOUT_MS),
    mergeCheckMaxFixes: Number.isFinite(Number(config?.mergeCheckMaxFixes)) && Number(config.mergeCheckMaxFixes) >= 0 ? Math.floor(Number(config.mergeCheckMaxFixes)) : DEFAULT_MAX_FIX_ATTEMPTS,
    stateFile: config?.stateFile || join(homeDir(), 'personal-agent', 'state.json')
  }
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
  const tmp = file + '.' + process.pid + '.' + randomUUID().slice(0, 8) + '.tmp'
  await fs.writeFile(tmp, JSON.stringify(state, null, 2), 'utf8')
  await fs.rename(tmp, file)
}

function stripState(state) {
  return snapshot(state)
}

/** Compose the compact state digest the model sees. Never includes full chat. */
/** 已收口任务是终态：事件驱动判官、60 秒轮询和重启对账都不再判定，也不按旧留痕重开。 */
export function isReviewClosed(task) {
  if (!task || task.owner === 'human') return false
  if (Number(task.effectiveAt) > 0 || isTaskEffective(task) || isTaskAccepted(task)) return true
  return String(task.review?.state || '') === 'accepted'
}

export function stateDigest(state) {
  const lines = []
  const g = gateState(state)
  const now = new Date()
  lines.push('现在时间：' + now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getDate()).padStart(2, '0') + ' ' + String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0') + '；' + (g.held ? '安静/超限中，主动打扰被按住' : '可以正常打扰'))
  lines.push('闸门：安静时段 ' + state.gateSettings.quietStart + '-' + state.gateSettings.quietEnd + '，冷却 ' + state.gateSettings.cooldownMin + ' 分钟，每日上限 ' + state.gateSettings.dailyLimit + '，今天已主动提醒 ' + state.nowDelivered + ' 条')
  lines.push('运行中：' + (runningTasks(state).map(t => t.title + '（' + (t.currentActivity || t.sub) + '）').join('；') || '无'))
  const stalledTasks = state.tasks.filter(t => t.state === 'doing' && t.flag === 'wait' && t.flagText !== '等你')
  lines.push('卡住了（等用户处理）：' + (stalledTasks.map(t => t.title + '（' + (t.error || t.sub || t.flagText) + '）').join('；') || '无'))
  const decisionLines = state.tasks.filter(t => latestConversationDecision(t)).map(t => '「' + t.title + '」' + (latestConversationDecision(t).quote || latestConversationDecision(t).text).replace(/\s+/g, ' ').slice(0, 140))
  if (decisionLines.length) lines.push('会话决定（按任务，最近一条）：' + decisionLines.join('；'))
  const recentReports = state.tasks.filter(t => t.report).slice(-4)
  if (recentReports.length) lines.push('Worker 最近汇报：' + recentReports.map(t => '「' + t.title + '」' + String(t.report).slice(0, 220).replace(/\n+/g, ' ')).join(' || '))
  lines.push('派给你的任务：' + (state.tasks.filter(t => t.owner === 'human' && t.status === 'open').map(t => t.title + '（' + (t.kind || 'decision') + '）').join('；') || '无'))
  lines.push('待你决定：' + (pendingDecisions(state).concat(memoryAsks(state)).map(d => d.title + '[' + d.status + ']').join('；') || '无'))
  lines.push('待你审批：' + (pendingApprovals(state).map(a => a.title + '，' + a.expires + '前有效').join('；') || '无'))
  lines.push('待你验收：' + (verifyingTasks(state).map(t => t.title).join('；') || '无'))
  const awaitingEffect = state.tasks.filter(t => isTaskAccepted(t) && !isTaskEffective(t))
  if (awaitingEffect.length) lines.push('已验收待生效（等核对生产 8080 是否加载新代码）：' + awaitingEffect.map(t => t.id + '「' + t.title + '」' + (t.effectiveMethod ? '（' + t.effectiveMethod + '）' : '')).join('；'))
  const streamName = (id) => { const st = streamOf(state, id); return st ? st.title : '' }
  lines.push('待办：' + (state.tasks.filter(t => t.state === 'todo').map(t => t.title + (t.streamId && streamName(t.streamId) ? '（' + streamName(t.streamId) + '）' : '')).join('；') || '无'))
  const focusNow = focusItems(state)
  lines.push('今日聚焦：' + (focusNow.map(x => (x.done ? '✓' : '○') + x.text).join('；') || '无'))
  const activeStreams = (state.streams || []).filter(st => state.tasks.some(t => t.streamId === st.id) || ensureBrief(st).next)
  lines.push('项目：' + (activeStreams.slice(0, 6).map(st => { const b = ensureBrief(st); const ts = state.tasks.filter(t => t.streamId === st.id); const run = ts.filter(t => t.state === 'doing' && t.flag === 'run').length; const ver = ts.filter(t => t.state === 'doing' && t.flag === 'done').length; const act = briefActivityOf(state, st); const facts = factDecisions(b).map(x => x.text).join('；'); return st.title + (act.active ? '' : '（休眠）') + (b.goal ? '（目标：' + b.goal + '）' : '') + (facts ? '（最近已定结论：' + facts + '）' : '') + '（在跑 ' + run + ' 待验收 ' + ver + '）' }).join('；') || '无'))
  const dueW = state.tasks.filter(t => t.state === 'doing' && t.flagText === '到点复查')
  if (dueW.length) lines.push('到点复查（等外部到点了）：' + dueW.map(t => t.title + '（' + t.sub + '）').join('；'))
  lines.push('已搁置：' + (state.tasks.filter(t => t.state === 'shelved').map(t => t.title).join('；') || '无'))
  const recentDone = doneTasksByDay(state).today.slice(0, 3)
  lines.push('最近完成（可查，点开或问「那件事怎么样」时直接照结论答）：' + (recentDone.map(x => doneTaskRow(x.task, x.doneAt).title + '｜' + doneTaskRow(x.task, x.doneAt).conclusion).join('；') || '无'))
  const tiers = (Array.isArray(state.gate) ? state.gate : []).reduce((acc, g) => { const k = presentationTierOf(g); acc[k] = (acc[k] || 0) + 1; return acc }, {})
  lines.push('呈现三级落账（静默/可查/例外）：' + [PRESENTATION_TIERS.silent, PRESENTATION_TIERS.queryable, PRESENTATION_TIERS.exception].map(k => k + '=' + (tiers[k] || 0)).join('；'))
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
  '3. 用户下达一件需要推进的研发任务时，把它拆成 1-3 个具体、可验收的任务，写进 tasks；每个任务写清三样：goal（一句话目标：完成时要得到什么结果）、detail（要做什么 + 怎么验证，例如跑哪些测试）、steps（4-6 条面向用户可理解的粗粒度阶段，如“核对现状”“修改实现”“验证结果”，不要写工具名或单个命令；用户会在任务详情里看到阶段进度）；不编造已经完成的结果。',
  '4. 任务会派给独立的 DSH Worker 会话去执行；你只负责拆解、追问、汇总，不要自己声称改好了代码。',
  '5. 只回复纯文本，不要 Markdown 标题、代码块或列表符号。一次说 1-2 句，最多 4 句。',
  '6. 会改变远程或他人可见状态的研发动作（git push、发版/部署、删除文件或数据、改生产配置）不能自己执行，必须写成 approvals 等用户批准，绝不能声称已经做了。用户批准后系统会把这份内容原样交给 Worker 真实执行；所以 payload 必须写清可执行的具体内容：要跑的命令、目录路径、分支名、预期结果。',
  '7. 用户只是问你意见或随口问，不要顺手新建任务；只有用户明确要你推进一件事时才写 tasks。用户明确说“加进今天/今天先做”时，写进 focus（最多 3 条）。项目 = 后台资料夹，是一组为同一目标服务的任务聚合，用户平时不用管理项目：每次派活前系统会在【现在的状态】里附上活跃项目小目录（标题+目标+最近在干嘛），你自己判断本次任务挂到哪个已有项目（task_create 传 projectId）、新建项目（newProject/stream）或作为一次性小任务不挂。判断标准：服务于同一个目标、会改同一份东西 → 同一项目；都不像 → 新建或一次性不挂；不要为琐碎小事建项目。用户说改归属时记住并改任务的项目归属（task_update_project），改完仍在原项目继续跑。项目不是日志：项目卡只是纯事实快照（目标一句、最近已定结论、相关链接），已停用「待定问题 / 下一步」两栏；写新结论就替换旧结论（同 id/key/文字即替换，不保留演进）；Worker 新问题进任务记录与回收段复核材料，由秘书决策，不写进底稿；旧版本只在后台记录，不会发给任何人。新建项目一律用中文名，项目名要能概括同一目标的这组任务；已有项目沿用其中文名，不要新建英文项目名。',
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
  '{"reply":"给用户看的纯文本，1-4 句","tasks":[{"title":"任务标题","detail":"要做什么、怎么验证（涉及的仓库用绝对路径写清）","sub":"卡片上一行状态提示","goal":"一句话：这件事完成时要达成什么结果（给用户看的目标）","steps":["核对现状","修改实现","验证结果","汇报产出"],"stream":"已有主线的标题，没有就留空"}],"focus":[{"text":"今日聚焦，不超过30字"}],"decisions":[{"title":"问用户的问题","desc":"一句话说明","options":[{"label":"选项A","value":"a"},{"label":"选项B","value":"b"}],"recommend":"a","reason":"一句话理由","deadline":"什么时候要定","category":"分类","scope":"归类"}],"approvals":[{"title":"需要用户批准的动作","reason":"为什么需要批准","payload":[["要执行的命令","git -C /path push origin feat/xxx"],["所在目录","/path"],["预期结果","远端分支更新"]],"boundTitle":"属于哪个任务"}],"handled":[{"text":"已替用户定的一件小事"}]}',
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

export { DEFAULT_MAX_AUTO_RESUMES, restartResumeLabel, resumeCountOf, withResumeGuard, recoveryEntryFor, isResumedEntry, isFreshRecoveryReport, reconcileAfterRestart }
function pickActiveBriefStream(state) {
  const list = (state && Array.isArray(state.streams)) ? state.streams : []
  if (!list.length) return null
  const score = (st) => { const active = ((state.tasks || []).filter(t => t.streamId === st.id && t.state === 'doing')).length; return active * 1e12 + Number((st.brief && st.brief.updatedAt) || st.updatedAt || st.createdAt || 0) }
  return list.slice().sort((a, b) => score(b) - score(a))[0] || null
}

export function localSecretaryReply(state, message) {
  const text = String(message || '').trim()
  const candidates = pendingDecisions(state).concat(memoryAsks(state))
  const hitDecision = candidates.find(d => d.options && d.options.some(o => text === o.label || text.includes(o.label)))
  if (hitDecision) {
    const option = hitDecision.options.find(o => text === o.label || text.includes(o.label))
    resolveDecision(state, hitDecision.id, option.value)
    const pst = (hitDecision.streamId && streamOf(state, hitDecision.streamId)) || pickActiveBriefStream(state)
    if (pst) { try { applyBriefPatch(state, pst, { decisions: [{ key: 'decision:' + hitDecision.id, text: ('用户决定：' + String(hitDecision.title || '').replace(/[？?]$/, '') + ' → ' + String(option.label)).slice(0, 120), source: '用户决定:' + hitDecision.id, by: 'user' }] }, { updatedBy: 'user', source: '用户决定:' + hitDecision.id, autoCompact: true }) } catch {} }
    return { reply: '收到，' + hitDecision.title.replace(/[？?]$/, '') + ' 按「' + option.label + '」办，这件事继续往下走。' }
  }
  if (/按建议|听你的/.test(text)) {
    const d = pendingDecisions(state).find(x => !x.memCandidateId)
    if (d) {
      const ro = recOption(d)
      resolveDecision(state, d.id, ro.value)
      const pst = (d.streamId && streamOf(state, d.streamId)) || pickActiveBriefStream(state)
      if (pst) { try { applyBriefPatch(state, pst, { decisions: [{ key: 'decision:' + d.id, text: ('用户决定：' + String(d.title || '').replace(/[？?]$/, '') + ' → ' + String(ro.label)).slice(0, 120), source: '用户决定:' + d.id, by: 'user' }] }, { updatedBy: 'user', source: '用户决定:' + d.id, autoCompact: true }) } catch {} }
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
  if (/验收|通过|没问题|可以了/.test(text) && verifyingTasks(state).length) {
    const list = verifyingTasks(state)
    const target = list.find(t => text.includes(t.title.slice(0, 4)) || text.includes(t.title)) || (list.length === 1 ? list[0] : null)
    if (!target) {
      return { reply: '现在有 ' + list.length + ' 件等你验收：' + list.slice(0, 4).map(t => t.title).join('；') + '。你要验收哪一件？告诉我任务名，我逐件处理，不会替你猜。' }
    }
    const accepted = acceptTaskGroup(state, target)
    const extra = accepted.accepted.length > 1 ? '（同一交付关联的 ' + accepted.accepted.length + ' 个任务一并验收）' : ''
    return { reply: '收到，' + target.title + ' 验收通过了' + extra + '，已进入待生效阶段，我会核对它是否真的加载生效。', acceptedIds: accepted.accepted.map(t => t.id) }
  }
  if (/^(今天|今日)?(先|要|该)?(做|干|忙|聚焦)(什么|啥|哪几件|哪些事)?[？?]?$/.test(text) || /^(今天|今日)(的)?(聚焦|重点|计划|安排)[？?]?$/.test(text) || /^(有哪些|有什么)主线[？?]?$/.test(text)) {
    const items = focusItems(state)
    const parts = []
    if (/主线/.test(text)) {
      const list = (state.streams || []).filter(st => ensureBrief(st).next || st.next || state.tasks.some(t => t.streamId === st.id))
      if (list.length) parts.push('项目 ' + list.length + ' 个：' + list.map(st => { const b = ensureBrief(st); return st.title + (b.goal ? '（目标：' + b.goal + '）' : '') }).join('；'))
    } else {
      if (items.length) parts.push('今日聚焦：' + items.map(x => (x.done ? '✓' : '○') + x.text).join('；'))
      const todo = state.tasks.filter(t => t.state === 'todo')
      if (todo.length) parts.push('待办：' + todo.slice(0, 5).map(t => t.title).join('；'))
    }
    return { reply: parts.length ? parts.join('；') + '。' : '今天还没定聚焦，也没有待办；可以在「今天」页加几条。' }
  }
  if (/那件事|这件事|刚才|那件|啥结果|什么结果|结论/.test(text)) {
    const rows = doneTasksByDay(state).today.concat(doneTasksByDay(state).earlier)
    const hit = rows.find(x => x.task && text.includes(doneTaskRow(x.task, x.doneAt).title)) || (rows.length === 1 ? rows[0] : null)
    if (hit) {
      const route = classifyPresentationEvent({ kind: 'query:chat', state, taskId: hit.task.id })
      addActionLedger(state, { key: 'presentation-query:' + hit.task.id + ':' + new Date().toISOString().slice(0, 10), title: '可查：' + doneTaskRow(hit.task, hit.doneAt).title, source: '按需可查', tier: 'inapp', presentationTier: route.tier, reason: route.answer.slice(0, 400), evidence: '依据：最近完成 ' + hit.task.id })
      return { reply: route.answer, presentationTier: route.tier }
    }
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

export const PRESENTATION_TIERS = Object.freeze({ silent: 'silent', queryable: 'queryable', exception: 'exception' })

/** 秘书→我只有三级：静默落账、按需可查、例外才出一张决策卡；没有第四级与主动推送。 */
export function classifyPresentationEvent(event = {}) {
  const kind = String(event.kind || '')
  if (kind.startsWith('query:')) {
    const state = event.state || {}
    const id = String(event.taskId || '')
    const task = (Array.isArray(state.tasks) ? state.tasks : []).find(t => t && t.id === id)
    const row = task && doneTaskAdmissible(state, task) ? doneTaskRow(task, task.acceptedAt || task.finishedAt || 0) : null
    const answer = row ? row.conclusion : '这件事还没收口，收口后会出现在「最近完成」，到时点开或再问我一句就能看到结论。'
    return { tier: PRESENTATION_TIERS.queryable, key: 'query:' + id, channels: ['state-snapshot', 'recent-done'], tierLabel: 'inapp', taskId: id, answer, prompt: false, followup: false, card: null, quota: false }
  }
  const decision = kind === 'event' ? String(event.decision || '') : ''
  const stuck = kind === 'event' && (String(event.reviewState || '') === 'merge-failed' || Number(event.consecutiveRejects || 0) >= 2 || String(event.forcedDecisionReason || '') !== '')
  if (kind === 'exception' || (event.needsUserDecision === true || decision === 'decision' || stuck) || /口径|范围|scope-change/.test(String(event.scopeChange || ''))) {
    return { tier: PRESENTATION_TIERS.exception, key: 'exception:' + String(event.key || event.taskId || ''), channels: ['state', 'actionLedger', 'notice-record', 'human-task'], tierLabel: 'inapp', dedupeKey: String(event.key || event.taskId || ''), taskId: String(event.taskId || ''), kind: 'decision', prompt: false, followup: false, card: true, quota: false }
  }
  return { tier: PRESENTATION_TIERS.silent, key: 'silent:' + String(event.key || event.taskId || kind), channels: ['state', 'actionLedger', 'notice-record', 'recent-done'], tierLabel: 'inapp', taskId: String(event.taskId || ''), prompt: false, followup: false, card: false, quota: false }
}

/** 例外只允许一张事一张决策卡：按既有 sourceRef / parentTaskId 去重，不弹窗、不发聊天提示。 */
export function findPresentationDecisionCard(state, route) {
  const tasks = Array.isArray(state?.tasks) ? state.tasks : []
  const key = String(route?.dedupeKey || '')
  return tasks.find(t => t && t.owner === 'human' && t.kind === 'decision' && t.status === 'open' && (t.source?.ref === key || t.sourceRef === key || (route?.taskId && t.parentTaskId === route.taskId))) || null
}

export function presentationTierOf(entry) {
  const tier = String(entry?.presentationTier || '')
  return tier === PRESENTATION_TIERS.queryable || tier === PRESENTATION_TIERS.exception ? tier : PRESENTATION_TIERS.silent
}

export const SECRETARY_PRESENTATION_RULES = '呈现三级：静默（常规完成、验收通过、生效核对、退回 Worker 补缺口、合并检查修复）只写 state / actionLedger（tier=inapp） / 通知记录 / 最近完成，不弹窗、不唤醒前台聊天会话、不占主动提醒额度；可查（用户点最近完成或在聊天里问「那件事怎么样」）直接读状态快照与给人看的结论回答，不另做推送；例外（需用户拍板、口径/范围变化、merge-failed 多轮或 judge 连续转人工）是唯一进「等你处理」的一级，一事一张 decision 卡、按既有 key 去重，也不弹窗、不发聊天提示。'
export const WORKER_LEAN_RULES = '减负规则：1）最小可交付优先：先复现/确认最小改动→验证→按固定汇报交回；额外发现只记进「顺手发现并修的问题」或「新问题」，不顺手扩大范围。2）回填/迁移/批量处理类任务：先用 3 个样本做小范围 dry-run 确认规则，再写成一个脚本一次全量模拟（禁止十几条临时命令反复手算预算/归因）；预算临界先截断并汇报，不硬塞。3）一次只做一个交付物；不同任务不要共用一个 deliveryId 串行排队（无关任务互不阻塞）。'
export const SECRETARY_ESCALATION_RULES = 'Worker 新问题逐级上报：新问题不写进项目底稿待定；在回收段读任务记录、会话决定、历次退回理由与新问题，由秘书按最终有效口径决策。能定的直接处理（验收、退回补一件具体事或只留作不阻塞的独立新问题）；只有拿不准、口径/范围变化、需要生产动作或防僵持兜底时，才出一张决策卡给用户，不弹窗、不唤醒前台聊天。'
export const SECRETARY_DECISION_RULES = '会话决定挂任务：用户确认七栏任务卡时，把卡内容写进 card；用户回决策卡或明确改口径（如「原样重放改同构新任务」「按证据齐不返工」「保留 4000」）时，用 task_decision 把最终有效口径、用户原话、时间和来源按任务挂进同一份事实账本，同一次决定只调一次；回收段会读「原口径 + 变更 + 最终口径」判，不要只把决定写进聊天或项目底稿。'
export const SECRETARY_DISPATCH_RULES = '16. 派活减负：按「可独立验收的交付物」拆卡，一个任务只放一个可独立验收的交付物；修 bug+回填+清理+审计这类多目标拆成多张任务卡，不要挤在一单；同一交付物内的多个事项留一张大卡，交给 Worker 内 Teams 并行；能同时派的独立一批同时派，被别的决定卡住的才排后面。确需同一次验收才共用 deliveryId，无关任务不要用 relatedTaskId 串在同一次交付。派活说明写明「范围外只记不改、先给最小可交付」；回填/迁移类任务在任务卡里明确「先小样本 dry-run，再用一个脚本一次算清；交回 dry-run 报告与预算数量」。以上拆单与派活仍须先按第 13/14 条出卡确认，确认前不调用 task_create、不派 Worker。派活不做事前写范围预测；开工由系统 cp -a 出源码副本，Worker 在副本里边改边测，交回时从事后 diff 观测实际改动并做 rebase 合并；真有依赖用 blocked_by 标记，后者从前者合并后的主线起步。'
export function multiGoalDispatchHint(title, detail) {
  const actionRe = /^(修|改|加|删|补|清|迁|回填|审计|检查|验证|测试|写|重构|实现|整理|拆分|合并|同步|升级|处理|跑|做|优化|排查|分析|收尾|核对|导出|导入|生成|更新|替换|移除|修正|新增|审|复)/
  for (const raw of [String(title || ''), String(detail || '').split('\n')[0]]) {
    const parts = raw.split(/[+＋]/).map(x => x.trim()).filter(Boolean)
    if (parts.length >= 2 && parts.every(p => actionRe.test(p))) return true
  }
  return false
}

// ── 层 1：源码副本执行、事后 diff 观测、rebase 式三路合并 ──
export const COPY_MERGE_EXCLUDES = ['state.json', 'sessions', 'tasks.json', 'notifications.json', 'node_modules', '.git', 'work-copies']
export const COPY_MERGE_CONFLICT_CHOICES = ['merge-both', 'replay', 'decision-card']

const sha256Of = (text) => createHash('sha256').update(text).digest('hex')
const copyMergeSkip = (src) => COPY_MERGE_EXCLUDES.some(x => String(src).split('/').includes(x))
const copyMergeFilter = (src) => !copyMergeSkip(src)

export function copyMergeBaselineHash(files = []) {
  return sha256Of(files.map(f => f.path + ':' + f.hash).join('\n'))
}

// ── 层 3：检查分级（按实际 diff 只跑相关测试）与「源码哈希 + 测试文件哈希」缓存 ──
export const GRADED_CHECK_CACHE_TTL_MS = 10 * 60 * 1000
export const GRADED_CHECK_CACHE_MAX = 32

/** 改动文件派生的关键词：相对路径与文件名词干，用于挑相关测试。 */
function gradedPathTokens(root, changed = []) {
  const tokens = new Set()
  for (const file of changed) {
    const rel = relative(root, resolve(root, String(file || '')))
    if (!rel || rel.startsWith('..')) continue
    tokens.add(rel)
    tokens.add(basename(rel).replace(/\.(?:m?js|cjs|test\.mjs)$/i, ''))
  }
  return [...tokens].filter(Boolean)
}

/** 只挑与交回时实际 diff 相关的测试：改动测试本身、同名测试、引用改动模块或新符号的测试；全量单测留到收口窗口。 */
export function relatedTestFiles(changed = [], pluginDir, symbols = []) {
  const root = resolve(String(pluginDir || ''))
  const testDir = join(root, 'test')
  let all = []
  try { all = readdirSync(testDir).filter(x => x.endsWith('.test.mjs')).sort() } catch { return [] }
  const paths = changed.map(f => relative(root, resolve(root, String(f || ''))))
  const tokens = gradedPathTokens(root, changed)
  const stems = tokens.map(t => t.replace(/\.(?:m?js|cjs)$/i, '').split('/').pop()).filter(Boolean)
  const contentTokens = tokens.filter(t => t.includes('/') || !/^(index|client)$/.test(t))
  const ownTests = new Set(paths.filter(p => p.startsWith('test/')).map(p => p.slice(5)))
  const symbolSet = [...new Set((symbols || []).map(s => String(s || '')).filter(s => /^[A-Za-z_$][\w$]{2,}$/.test(s)))]
  const found = new Set()
  for (const name of all) {
    if (ownTests.has(name)) { found.add(name); continue }
    const stem = name.replace(/\.test\.mjs$/, '')
    if (stems.some(s => s.length >= 4 && (stem === s || stem.includes(s)))) { found.add(name); continue }
    let text = ''
    try { text = readFileSync(join(testDir, name), 'utf8') } catch { continue }
    if (contentTokens.some(t => text.includes(t)) || symbolSet.some(s => text.includes(s))) found.add(name)
  }
  return [...found].sort()
}

/** 缓存键 = 改动源码文件内容哈希 + 相关测试文件内容哈希，任一变化都失效。 */
export function gradedCheckCacheKey(pluginDir, changed = [], testFiles = []) {
  const root = resolve(String(pluginDir || ''))
  const hashOf = (p) => { try { return sha256Of(readFileSync(resolve(root, p))) } catch { return 'missing' } }
  const source = changed.map(f => relative(root, resolve(root, String(f || ''))) + ':' + hashOf(f)).sort().join('\n')
  const tests = testFiles.map(f => 'test/' + f + ':' + hashOf(join('test', f))).sort().join('\n')
  return sha256Of('source\n' + source + '\ntests\n' + tests)
}

function gradedRunCommand(cmd, args, options = {}) {
  return new Promise(resolveCheck => {
    let output = ''
    let timedOut = false
    let settled = false
    let child
    const finish = (result) => { if (!settled) { settled = true; clearTimeout(timer); resolveCheck(result) } }
    const timeoutMs = Math.max(1000, Number(options.timeoutMs) || DEFAULT_MERGE_CHECK_TIMEOUT_MS)
    const timer = setTimeout(() => { timedOut = true; try { child?.kill('SIGKILL') } catch {} }, timeoutMs)
    timer.unref?.()
    try {
      const env = { ...process.env, DSH_PERSONAL_AGENT_MERGE_CHECK_DEPTH: '1' }
      delete env.NODE_OPTIONS; delete env.NODE_TEST_CONTEXT; delete env.NODE_TEST_WORKER_ID
      child = spawn(cmd, args, { cwd: options.cwd, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    } catch (error) { finish({ ok: false, code: null, output: String(error?.message || error), timedOut }); return }
    child.stdout.on('data', chunk => { output += String(chunk) })
    child.stderr.on('data', chunk => { output += String(chunk) })
    child.on('error', error => finish({ ok: false, code: null, output: output + String(error?.message || error), timedOut }))
    child.on('close', code => finish({ ok: code === 0 && !timedOut, code, output: output.slice(-2000), timedOut }))
  })
}

/** 分级合并检查：改动文件语法检查 + 相关单测；不跑全量单测，全量只在收口窗口统一跑一次。 */
export async function runGradedMergeCheck(options = {}) {
  const started = Date.now()
  if (options.enabled === false) return { ok: true, skipped: true, stage: 'config', note: '合并检查已关闭', durationMs: 0, output: '' }
  const pluginDir = resolve(String(options.pluginDir || ''))
  if (!existsSync(join(pluginDir, 'package.json'))) return { ok: false, skipped: false, stage: 'config', note: '插件目录不存在或不完整：' + pluginDir, durationMs: Date.now() - started, output: '' }
  const timeoutMs = Math.max(1000, Number(options.timeoutMs) || DEFAULT_MERGE_CHECK_TIMEOUT_MS)
  const changed = [...new Set((options.changedFiles || []).map(f => resolve(pluginDir, f)).filter(f => f.startsWith(pluginDir + '/') && existsSync(f) && /\.(?:m?js|cjs)$/i.test(f)))].sort()
  const syntaxChecked = []
  for (const file of changed) {
    const res = await gradedRunCommand(process.execPath, ['--check', file], { cwd: pluginDir, timeoutMs })
    syntaxChecked.push({ file: relative(pluginDir, file), ok: res.ok, code: res.code })
    if (!res.ok) return { ok: false, stage: 'syntax', syntax: { changed: syntaxChecked }, durationMs: Date.now() - started, output: res.output, note: '语法检查未通过：' + relative(pluginDir, file) }
  }
  const testFiles = [...new Set(options.testFiles || [])].filter(f => /^[^/]+\.test\.mjs$/.test(f) && existsSync(join(pluginDir, 'test', f))).sort()
  if (!testFiles.length) return { ok: true, stage: 'done', graded: true, syntax: { changed: syntaxChecked }, tests: { ok: true, files: 0, total: 0, pass: 0, fail: 0 }, durationMs: Date.now() - started, output: '', note: '分级检查通过（按实际 diff 的语法检查；无相关单测，全量单测留到收口窗口）' }
  const res = await gradedRunCommand(process.execPath, ['--test', '--test-concurrency=1', '--test-reporter=tap', ...testFiles.map(f => join('test', f))], { cwd: pluginDir, timeoutMs })
  const combined = res.output || ''
  const tests = { ok: res.ok, code: res.code, timedOut: res.timedOut, files: testFiles.length, total: Number((combined.match(/^# tests (\d+)/m) || [])[1] || 0), pass: Number((combined.match(/^# pass (\d+)/m) || [])[1] || 0), fail: Number((combined.match(/^# fail (\d+)/m) || [])[1] || 0) }
  if (!res.ok) return { ok: false, stage: 'tests', graded: true, syntax: { changed: syntaxChecked }, tests, durationMs: Date.now() - started, output: combined, note: res.timedOut ? '相关单测超时' : '相关单测未通过' }
  return { ok: true, stage: 'done', graded: true, syntax: { changed: syntaxChecked }, tests, durationMs: Date.now() - started, output: combined, note: '分级检查通过（' + (tests.total || 0) + ' 项相关单测全过；全量单测留到收口窗口）' }
}

export async function copyMergeFileMap(dir, prefix = '') {
  const out = []
  let entries = []
  try { entries = await fs.readdir(dir, { withFileTypes: true }) } catch { return out }
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (COPY_MERGE_EXCLUDES.includes(entry.name) || entry.name.startsWith('.copy-')) continue
    const rel = prefix ? prefix + '/' + entry.name : entry.name
    const full = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...await copyMergeFileMap(full, rel))
    else if (entry.isFile()) out.push({ path: rel, hash: sha256Of(await fs.readFile(full)) })
  }
  return out
}

export async function copyMergeBaselineMap(dir) {
  return Object.fromEntries((await copyMergeFileMap(dir)).map(x => [x.path, x.hash]))
}

/** cp -a 等价：保留时间戳，只复制插件源码到 resolveWorkspace 下的独立副本，绝不复制 state/会话/任务账/通知记录。 */
export async function createWorkCopy(options = {}) {
  const pluginDir = resolve(String(options.pluginDir || ''))
  const copyRoot = join(resolve(String(options.workspace || '')), 'work-copies')
  const taskId = String(options.taskId || 'task').replace(/[^a-zA-Z0-9_-]/g, '-')
  const at = Number(options.at) || Date.now()
  const baseline = await copyMergeFileMap(pluginDir)
  const baselineHash = copyMergeBaselineHash(baseline)
  const copyDir = join(copyRoot, taskId + '-' + baselineHash.slice(0, 12) + '-' + at)
  const baselineDir = join(copyDir, '.copy-baseline')
  await fs.mkdir(copyRoot, { recursive: true })
  await fs.cp(pluginDir, baselineDir, { recursive: true, force: true, preserveTimestamps: true, filter: copyMergeFilter })
  await fs.cp(pluginDir, copyDir, { recursive: true, force: true, preserveTimestamps: true, filter: copyMergeFilter })
  const copy = await copyMergeFileMap(copyDir)
  const record = { taskId, pluginDir, copyDir, baselineDir, baselineAt: at, baselineHash, baseline: Object.fromEntries(baseline.map(x => [x.path, x.hash])), copyHash: copyMergeBaselineHash(copy), excluded: COPY_MERGE_EXCLUDES }
  await fs.writeFile(join(copyDir, '.copy-baseline.json'), JSON.stringify(record, null, 2), 'utf8')
  return record
}

export async function readWorkCopyBaseline(copyDir) {
  return JSON.parse(await fs.readFile(join(copyDir, '.copy-baseline.json'), 'utf8'))
}

export async function removeWorkCopy(copyDir) {
  if (!copyDir || !String(copyDir).includes('/work-copies/')) return false
  await fs.rm(copyDir, { recursive: true, force: true })
  return true
}

const symbolsIn = (text) => [...String(text || '').matchAll(/^(?:export\s+)?(?:async\s+)?(?:function|class|const|let)\s+([A-Za-z_$][\w$]*)/gm)].map(m => m[1])

/** 交回时才从实际 diff 观测改动文件与符号，登记冲突登记表；不做任何事前范围预测。 */
export async function observeCopyDiff(options = {}) {
  const copyDir = resolve(String(options.copyDir || ''))
  const mainlineDir = resolve(String(options.mainlineDir || ''))
  const baseline = options.baseline || (await readWorkCopyBaseline(copyDir)).baseline
  const copyMap = new Map((await copyMergeFileMap(copyDir)).map(x => [x.path, x.hash]))
  const mainMap = new Map((await copyMergeFileMap(mainlineDir)).map(x => [x.path, x.hash]))
  const paths = [...new Set([...Object.keys(baseline), ...copyMap.keys(), ...mainMap.keys()])].sort()
  const files = [], conflicts = []
  for (const path of paths) {
    const baseHash = baseline[path] || '', copyHash = copyMap.get(path) || '', mainHash = mainMap.get(path) || ''
    if (copyHash === mainHash || copyHash === baseHash) continue
    const entry = { path, copyChanged: copyHash !== baseHash, mainlineChanged: mainHash !== baseHash, baselineHash: baseHash, copyHash, mainlineHash: mainHash, symbols: [] }
    if (/\.(?:m?js|cjs)$/i.test(path)) {
      try {
        const mainSymbols = symbolsIn(await fs.readFile(join(mainlineDir, path), 'utf8'))
        entry.symbols = [...new Set(symbolsIn(await fs.readFile(join(copyDir, path), 'utf8')).filter(s => !mainSymbols.includes(s)))]
      } catch {}
    }
    files.push(entry)
    if (entry.mainlineChanged) conflicts.push({ ...entry, kind: 'same-file' })
  }
  const register = files.map(f => ({ path: f.path, symbols: f.symbols, mainlineChanged: f.mainlineChanged }))
  return { at: Date.now(), copyDir, mainlineDir, files, conflicts, symbols: [...new Set(files.flatMap(f => f.symbols))], register }
}

/** 基线 / 副本 / 主线三路对比：把 baseline→copy 的 diff 应用到当前主线，而不是旧基线。 */
export async function threeWayMergeText(base, copy, main) {
  const tmp = await fs.mkdtemp(join(tmpdir(), 'pa-three-way-'))
  try {
    const paths = [join(tmp, 'base'), join(tmp, 'copy'), join(tmp, 'main')]
    await Promise.all([base, copy, main].map((text, i) => fs.writeFile(paths[i], text, 'utf8')))
    const res = spawnSync('git', ['merge-file', '-p', '--diff3', '-L', 'mainline', '-L', 'baseline', '-L', 'copy', paths[2], paths[0], paths[1]], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })
    const text = String(res.stdout || '')
    return { ok: res.status === 0, text, conflict: res.status > 0 ? text : '' }
  } finally { await fs.rm(tmp, { recursive: true, force: true }) }
}

/** 按最小公共子序列把 baseline→copy 的行级 diff 应用到当前主线（rebase，而非覆盖旧基线）。 */
function lcsTable(left, right) {
  const table = Array.from({ length: left.length + 1 }, () => new Uint16Array(right.length + 1))
  for (let i = 1; i <= left.length; i++) {
    for (let j = 1; j <= right.length; j++) table[i][j] = left[i - 1] === right[j - 1] ? table[i - 1][j - 1] + 1 : Math.max(table[i - 1][j], table[i][j - 1])
  }
  return table
}

function rebaseHunks(base, copy, main) {
  const a = String(base || '').split('\n'), b = String(copy || '').split('\n'), c = String(main || '').split('\n')
  const table = lcsTable(a, b)
  const ops = []
  let i = 0, j = 0
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) { ops.push({ kind: 'equal', text: a[i] }); i++; j++; continue }
    if (i < a.length && (j >= b.length || table[i + 1][j] >= table[i][j + 1])) { ops.push({ kind: 'delete', text: a[i] }); i++; continue }
    if (j < b.length) { ops.push({ kind: 'add', text: b[j] }); j++ }
  }
  const chunks = []
  let cursor = 0
  while (cursor < ops.length) {
    if (ops[cursor].kind === 'equal') { cursor++; continue }
    const removed = [], added = []
    while (cursor < ops.length && ops[cursor].kind !== 'equal') {
      (ops[cursor].kind === 'delete' ? removed : added).push(ops[cursor].text)
      cursor++
    }
    const anchor = cursor < ops.length ? ops[cursor].text : null
    chunks.push({ removed, added, anchor })
  }
  return { chunks, mainLines: c }
}

export function rebaseTextOntoMainline(base, copy, main) {
  const { chunks, mainLines } = rebaseHunks(base, copy, main)
  const out = []
  let cursor = 0
  for (const chunk of chunks) {
    const stop = chunk.anchor === null ? mainLines.length : mainLines.indexOf(chunk.anchor, cursor)
    if (stop < 0) return { ok: false, text: '', reason: 'anchor-not-found' }
    let look = cursor
    const removedAt = []
    for (const line of chunk.removed) {
      while (look < stop && mainLines[look] !== line) look++
      if (look >= stop) return { ok: false, text: '', reason: 'base-lines-changed' }
      removedAt.push(look)
      look++
    }
    if (removedAt.length) {
      while (cursor < removedAt[0]) out.push(mainLines[cursor++])
      out.push(...chunk.added)
      cursor = removedAt[removedAt.length - 1] + 1
    } else out.push(...chunk.added)
    while (cursor < stop) out.push(mainLines[cursor++])
    cursor = stop
  }
  while (cursor < mainLines.length) out.push(mainLines[cursor++])
  return { ok: true, text: out.join('\n') }
}

/** 合并两边（副本段在前、主线段在后），不静默丢弃任何一边；仍需过语法与相关单测。 */
export function mergeBothSides(text) {
  const lines = String(text || '').split('\n')
  const out = []
  const main = []
  const copy = []
  let section = 'plain'
  const emit = (line, fromCopy = false) => {
    const symbol = line.match(/^(?:export\s+)?(?:async\s+)?(?:function|class|const|let)\s+([A-Za-z_$][\w$]*)/)?.[1]
    if (symbol && fromCopy && out.some(x => new RegExp('\\b' + symbol + '\\b').test(x))) {
      out.push(line.replace(new RegExp('\\b' + symbol + '\\b'), symbol + 'FromCopy'))
      return
    }
    out.push(line)
  }
  const flush = () => {
    for (const line of main) emit(line)
    for (const line of copy) emit(line, true)
    main.length = 0; copy.length = 0; section = 'plain'
  }
  for (const line of lines) {
    if (/^<<<<<<</.test(line)) { flush(); section = 'main'; continue }
    if (/^\|\|\|\|\|\|\|/.test(line)) { section = 'base'; continue }
    if (/^=======$/.test(line)) { section = 'copy'; continue }
    if (/^>>>>>>>/.test(line)) { flush(); continue }
    if (section === 'main') main.push(line)
    else if (section === 'copy') copy.push(line)
    else if (section !== 'base') out.push(line)
  }
  flush()
  return out.join('\n')
}

/** 复用回收段 Agent 三选一：accept→合并两边，reject→原 Worker 在新基线重放，decision→出决策卡。 */
export function chooseCopyConflict(decision) {
  const value = String(decision || '').trim()
  if (value === 'accept' || value === 'merge-both') return 'merge-both'
  if (value === 'reject' || value === 'replay') return 'replay'
  return 'decision-card'
}

/** 合并结果必过语法与相关单测才落库：增量检查只查改动文件及相关单测。 */
export async function copyMergeIncrementalCheck(stagedDir, files = [], options = {}) {
  const run = (args) => new Promise(resolveCheck => {
    const child = spawn(process.execPath, args, { cwd: stagedDir, stdio: ['ignore', 'pipe', 'pipe'] })
    let output = ''
    child.stdout.on('data', chunk => { output += chunk })
    child.stderr.on('data', chunk => { output += chunk })
    child.on('error', error => resolveCheck({ ok: false, output: String(error?.message || error) }))
    child.on('close', code => resolveCheck({ ok: code === 0, output: output.slice(-2000) }))
  })
  const syntax = []
  for (const path of files.filter(f => /\.(?:m?js|cjs)$/i.test(f))) {
    const res = await run(['--check', path])
    syntax.push({ path, ok: res.ok })
    if (!res.ok) return { ok: false, syntax, output: res.output, note: '副本合并后语法检查未通过：' + path }
  }
  const tests = [...new Set([...files.filter(f => /^test\/.+\.test\.mjs$/.test(f)), ...(options.tests || [])])]
  if (tests.length) {
    const res = await run(['--test', '--test-concurrency=1', ...tests])
    if (!res.ok) return { ok: false, syntax, tests, output: res.output, note: '副本合并后相关单测未通过' }
  }
  return { ok: true, syntax, tests, note: '副本合并增量检查通过（语法 + 相关单测）' }
}

export async function commitRebasedMerge(stagedDir, mainlineDir, applied = [], files = []) {
  const written = []
  for (const path of applied) {
    const target = join(mainlineDir, path)
    await fs.mkdir(dirname(target), { recursive: true })
    await fs.copyFile(join(stagedDir, path), target)
    written.push(path)
  }
  for (const entry of files.filter(f => !f.copyHash)) {
    if (applied.includes(entry.path)) continue
    try { await fs.rm(join(mainlineDir, entry.path), { force: true }); written.push(entry.path) } catch {}
  }
  return written
}

/** rebase 式合并：不重叠或同文件不同函数自动合并；真撞同一段交回收段 Agent 三选一，检查通过才落库。 */
export async function rebaseCopyIntoMainline(options = {}) {
  const copyDir = resolve(String(options.copyDir || ''))
  const mainlineDir = resolve(String(options.mainlineDir || ''))
  const baselineDir = resolve(String(options.baselineDir || join(copyDir, '.copy-baseline')))
  const baseline = options.baseline || await copyMergeBaselineMap(baselineDir)
  const observation = await observeCopyDiff({ copyDir, mainlineDir, baseline })
  const stagedDir = await fs.mkdtemp(join(tmpdir(), 'pa-rebase-'))
  const applied = [], conflicts = [], rebaseResolved = []
  try {
    await fs.cp(mainlineDir, stagedDir, { recursive: true, force: true, preserveTimestamps: true, filter: copyMergeFilter })
    for (const entry of observation.files) {
      const read = async (dir) => { try { return await fs.readFile(join(dir, entry.path), 'utf8') } catch { return '' } }
      const [base, copyText, mainText] = await Promise.all([read(baselineDir), read(copyDir), read(stagedDir)])
      const merged = await threeWayMergeText(base, copyText, mainText)
      const rebased = rebaseTextOntoMainline(base, copyText, mainText)
      let text = merged.ok ? merged.text : (rebased.ok ? rebased.text : merged.text)
      if (!merged.ok && rebased.ok) rebaseResolved.push({ ...entry, choice: 'rebase' })
      if (!merged.ok && !rebased.ok) {
        const choice = chooseCopyConflict(options.conflictChoice || (options.conflictChoices || {})[entry.path])
        if (choice !== 'merge-both') { conflicts.push({ ...entry, choice, conflict: merged.conflict.slice(0, 4000) }); continue }
        text = mergeBothSides(merged.text)
        rebaseResolved.push({ ...entry, choice: 'merge-both' })
      }
      const target = join(stagedDir, entry.path)
      await fs.mkdir(dirname(target), { recursive: true })
      await fs.writeFile(target, text, 'utf8')
      applied.push(entry.path)
    }
    if (conflicts.length) return { ok: false, stage: 'conflict', observation, conflicts, applied, note: '真撞同一段，交回收段 Agent 三选一，不静默选边' }
    const runner = options.check || copyMergeIncrementalCheck
    const check = await Promise.resolve(runner(stagedDir, applied, { tests: options.tests }))
    if (!check.ok) return { ok: false, stage: 'check', observation, conflicts, applied, check, note: check.note || '副本合并增量检查未通过，不落库' }
    const written = options.commit === false ? [] : await commitRebasedMerge(stagedDir, mainlineDir, applied, observation.files)
    return { ok: true, stage: 'merged', observation, conflicts, rebaseResolved, applied, written, check, note: 'rebase 合并已落库（基线 / 副本 / 主线三路 + 增量检查通过）' }
  } finally { if (!options.keepStaged) await fs.rm(stagedDir, { recursive: true, force: true }) }
}

export function apply(ctx, rawConfig) {
  const config = resolveConfig(rawConfig)
  const logger = ctx.logger ? ctx.logger('dsh-personal-agent') : console
  const file = config.stateFile
  let state = createSeed()
  let loaded = false
  let loading = null
  let saving = Promise.resolve()
  const bootAt = Date.now()

  /** Read the restart-button recovery report: shared context first, then the shared storages file. Never needs an HTTP port. */
  const readRecoveryReport = async () => {
    try {
      const svc = ctx.get('restartRecovery')
      if (svc && typeof svc.readReport === 'function') {
        const report = await svc.readReport()
        if (report && typeof report === 'object') return report
      }
    } catch {}
    const svc = ctx.get('restartRecovery')
    const candidates = []
    if (svc && svc.reportPath) candidates.push(svc.reportPath)
    candidates.push(join(homeDir(), 'storages', 'restart-resume', 'last-report.json'))
    for (const path of candidates) {
      try {
        const report = JSON.parse(await fs.readFile(path, 'utf8'))
        if (report && typeof report === 'object') return report
      } catch {}
    }
    return null
  }

  /** Bound once the session/event hook exists; registers a resumed worker for turn tracking. */
  let attachRunningTurn = () => {}

  /** Decide what happens to tasks that were 运行中 before the restart (see lib/restart-recovery.mjs). */
  async function reconcileRunningTasks(options = {}) {
    const report = await readRecoveryReport()
    const fresh = isFreshRecoveryReport(report, bootAt)
    const now = options.now ?? Date.now()
    const outcome = reconcileAfterRestart(state, {
      now,
      bootAt,
      report,
      reportFresh: fresh,
      waitMs: RECOVERY_WAIT_MS,
      final: options.final === true || !inRecoveryWindow(bootAt, now, RECOVERY_WAIT_MS),
      maxAutoResumes: config.maxAutoResumes,
      autoContinue: true,
      agentRunning: (sessionId) => { try { const a = ctx.get('agents')?.get?.(sessionId); return !!a && a.status === 'running' } catch { return false } },
    })
    if (outcome.changed) {
      await writeState(file, state)
      for (const item of outcome.attach) {
        try { attachRunningTurn(item.taskId, item.sessionId, item.via || 'restart-resume') } catch (error) { logger?.warn?.('reattach failed: ' + (error?.message || error)) }
      }
    }
    if (!resendRunning && outcome.resend && outcome.resend.length) {
      resendRunning = sendAutoContinue(outcome.resend).finally(() => { resendRunning = null })
    }
    if (outcome.changed || (options.final === true)) {
      try { await recoverDeliveryQueues() } catch (error) { logger?.warn?.('recover delivery queues failed: ' + (error?.message || error)) }
    }
    return outcome
  }

  let resendRunning = null
  async function sendAutoContinue(items) {
    const sc = ctx.get('sessionController')
    for (const item of items) {
      if (!sc || typeof sc.prompt !== 'function') {
        await fallbackInterrupted(item, '会话服务不可用，自动补发续跑失败')
        continue
      }
      try {
        await sc.prompt({ requestId: 'pa-auto-continue-' + item.taskId + '-' + bootAt, sessionId: item.sessionId, mode: 'queue', content: [{ type: 'text', text: item.prompt }], clientTimeZone: 'Asia/Shanghai' }, AbortSignal.timeout(15000))
        await mutate(s => {
          const t = s.tasks.find(x => x.id === item.taskId)
          if (!t) return
          t.workerState = 'running'; t.currentActivity = ''; t.error = ''
          t.sub = restartResumeLabel(t) || '重启后已自动补发续跑'
        })
        try { attachRunningTurn(item.taskId, item.sessionId, 'auto-continue') } catch (error) { logger?.warn?.('reattach failed: ' + (error?.message || error)) }
        logger?.info?.('auto-continued worker ' + item.sessionId + ' for task ' + item.taskId + ' after restart')
      } catch (error) {
        await fallbackInterrupted(item, '自动补发续跑失败：' + String(error?.message || error).slice(0, 160))
      }
    }
  }

  async function fallbackInterrupted(item, why) {
    await mutate(s => {
      const t = s.tasks.find(x => x.id === item.taskId)
      if (!t) return
      t.flag = 'wait'; t.flagText = '中断了'; t.workerState = 'idle'; t.currentActivity = ''
      t.sub = 'Worker 这一轮被中断了（服务重启过）'
      t.error = why + '。这一轮执行时服务重启了，Worker 被中断，最后的状态未知。可以点「重新执行」让它重做。'
      addTaskEvent(s, t.id, 'failed', { at: Date.now(), kind: 'auto-continue-failed', why: why.slice(0, 160), key: 'restart-auto-continue-failed:' + bootAt + ':' + t.id })
    })
    logger?.warn?.('auto-continue failed for task ' + item.taskId + ': ' + why)
  }

  /** 启动时一次性补齐：存量已验收任务按产品专有词归属 life-partner 并把漏收的结论/改动文件写回底稿；两栏停用后清掉待定存量。幂等，无变化不写盘。 */
  const migrateProjectSedimentOnLoad = () => {
    try {
      const st = (state.streams || []).find(x => x && (x.id === 's1797849038235545' || x.title === 'life-partner')) || (state.streams || [])[0]
      if (!st) return false
      const out = backfillProjectSediment(state, st, { attach: true })
      let removedQ = 0
      for (const cur of (state.streams || [])) {
        const cb = ensureBrief(cur)
        removedQ += cb.openQuestions.length
        cb.openQuestions = []
      }
      const changed = out.attached.length > 0 || out.groupsWritten.length > 0 || removedQ > 0 || ensureBrief(st).version !== out.versionAfter
      if (changed) logger?.info?.('personal-agent startup migration: attached=' + out.attached.length + ' groups=' + out.groupsWritten.length + ' removedQuestions=' + removedQ + ' version=' + ensureBrief(st).version)
      return changed
    } catch (error) { logger?.warn?.('personal-agent startup migration failed: ' + (error?.message || error)); return false }
  }
  const load = async () => {
    if (!loaded) {
      if (!loading) {
        loading = (async () => {
          let exists = true
          try { await fs.access(file) } catch { exists = false }
          if (exists) {
            try { state = await readState(file); if (!state.version || state.version < 2) { state = createSeed(); await writeState(file, state) } } catch (error) { logger?.warn?.('read state failed, using seed: ' + (error?.message || error)) }
          } else {
            state = createSeed(); await writeState(file, state)
          }
          if (!state.workspace) state.workspace = CONFIG_WORKSPACE
          loaded = true
          if (migrateProjectSedimentOnLoad()) { saving = saving.then(() => writeState(file, state)).catch(error => { logger?.warn?.('write state failed: ' + (error?.message || error)) }); await saving }
          await reconcileRunningTasks()
        })().finally(() => { loading = null })
      }
      await loading
    }
    return state
  }
  const mutate = async (fn) => {
    await load()
    processDeferredGate(state)
    processReminders(state)
    processWaits(state)
    if (!consultNoticeFlushing && state.consultations?.some(c => c.status === 'ended' && c.notifiedAt == null)) {
      void flushConsultationNotices().catch(error => logger?.warn?.('consult notice flush failed: ' + (error?.message || error)))
    }
    const result = await fn(state)
    // 每次状态写入后都释放失去复核 lead 的 batched follower，避免只靠启动时一次 reconcile 而永久卡在「随交付复核中」。
    reconcileBatchedFollowers(state)
    saving = saving.then(() => writeState(file, state)).catch(error => { logger?.warn?.('write state failed: ' + (error?.message || error)) })
    await saving
    return result
  }

  let llm = null
  const llmGet = () => { try { return ctx.get('llm') || llm } catch { return llm } }
  const CONFIG_MODEL = { provider: config.provider, model: config.model, reasoningEffort: config.reasoningEffort, preset: config.preset || 'ptc' }
  /** 会话预设（搭子/咨询）：秘书和咨询对话继承各自 DSH 会话的模型，不在这里设置。 */
  const resolveSessionPresets = () => {
    const m = (state && state.modelSettings) || {}
    return { buddyPreset: String(m.buddyPreset || 'buddy'), consultPreset: String(m.consultPreset || 'consult') }
  }
  /** Worker 独立模型/思考强度/模式：未单独保存过时用插件配置的固定默认值。 */
  const resolveWorkerModelSettings = () => {
    const m = (state && state.workerModelSettings) || {}
    const configured = !!(m.provider || m.model)
    const thinkSaved = Object.prototype.hasOwnProperty.call(m, 'reasoningEffort')
    return {
      provider: String(m.provider || CONFIG_MODEL.provider),
      model: String(m.model || CONFIG_MODEL.model),
      reasoningEffort: thinkSaved ? String(m.reasoningEffort || '') : String(CONFIG_MODEL.reasoningEffort || ''),
      preset: String(m.preset || CONFIG_MODEL.preset || 'ptc'),
      configured
    }
  }
  const OFF_HIDDEN_PROVIDERS = new Set(['deepseek-account', 'deepseek-official'])
  /** 与 DSH 原生 select model 同一份目录：优先读 modelController.catalog()，读不到时回退到 LLM 服务的提供方/模型/思考档位。 */
  async function readModelCatalog() {
    try {
      const mc = ctx.get('modelController')
      if (mc && typeof mc.catalog === 'function') {
        const raw = await mc.catalog()
        if (raw && Array.isArray(raw.groups)) {
          const groups = raw.groups.map(g => {
            const hideOff = OFF_HIDDEN_PROVIDERS.has(g.id)
            return { id: String(g.id), name: String(g.name || g.id), models: (g.models || []).map(m => {
              const reasoning = m.reasoning || null
              const defaultEffort = String((reasoning && reasoning.defaultEffort) || '')
              const efforts = reasoning && Array.isArray(reasoning.efforts)
                ? reasoning.efforts.filter(e => !hideOff || e.id !== 'off' || e.id === defaultEffort).map(e => ({ id: String(e.id), name: String(e.name || e.id) }))
                : []
              return { id: String(m.id), name: String(m.name || m.id), description: String(m.description || ''), efforts, defaultEffort, providerDefault: !reasoning }
            }).filter(m => m.id) }
          }).filter(g => g.id && g.models.length)
          if (groups.length) return { groups, failures: Array.isArray(raw.failures) ? raw.failures : [], source: 'modelController' }
        }
      }
    } catch (error) { logger?.warn?.('modelController catalog failed: ' + (error?.message || error)) }
    const service = llmGet()
    const groups = []
    try {
      const providers = service && typeof service.listProviders === 'function' ? service.listProviders() : []
      for (const p of providers) {
        try {
          const models = await service.listModels(p.id)
          const entries = []
          for (const m of models || []) {
            let reasoning = null
            try { const info = await service.resolveModelInfo(p.id, m.id); reasoning = info && info.reasoning ? info.reasoning : null } catch {}
            const defaultEffort = String((reasoning && reasoning.defaultEffort) || '')
            const hideOff = OFF_HIDDEN_PROVIDERS.has(p.id)
            const efforts = reasoning && Array.isArray(reasoning.efforts)
              ? reasoning.efforts.filter(e => !hideOff || (e.id || e.effort || e) !== 'off' || (e.id || e.effort || e) === defaultEffort).map(e => ({ id: String(e.id || e.effort || e), name: String(e.name || e.label || e.id || e.effort || e) }))
              : []
            entries.push({ id: String(m.id), name: String(m.name || m.id), description: String(m.description || ''), efforts, defaultEffort, providerDefault: !reasoning })
          }
          if (entries.length) groups.push({ id: String(p.id), name: String(p.name || p.id), models: entries })
        } catch {}
      }
    } catch {}
    return { groups, failures: [], source: 'llm' }
  }
  /** 可选列表：provider/model/思考档位来自与 select model 同源的目录，模式来自已注册的预设；只用于 Worker 的独立模型设置。 */
  async function modelOptions(query) {
    const targetSettings = resolveWorkerModelSettings()
    const catalog = await readModelCatalog()
    const providers = catalog.groups.map(g => ({ id: g.id, name: g.name }))
    const cur = Object.assign({}, targetSettings, query && query.provider ? { provider: String(query.provider), model: '' } : {}, query && query.model ? { model: String(query.model) } : {})
    const group = catalog.groups.find(g => g.id === cur.provider) || null
    if (!cur.model && group && group.models[0]) cur.model = group.models[0].id
    const modelInfo = group ? (group.models.find(m => m.id === cur.model) || null) : null
    const models = group ? group.models.map(m => ({ id: m.id, name: m.name, description: m.description })) : []
    const efforts = modelInfo ? modelInfo.efforts.slice() : []
    const out = {
      providers, models, efforts, defaultEffort: modelInfo ? modelInfo.defaultEffort : '', presets: [], catalog: catalog.groups, catalogSource: catalog.source,
      target: 'worker', current: targetSettings, workerCurrent: resolveWorkerModelSettings()
    }
    const fromCatalog = !!(group && modelInfo)
    if (!fromCatalog) {
      if (!out.providers.some(p => p.id === cur.provider) && cur.provider) out.providers.unshift({ id: cur.provider, name: cur.provider })
      if (!out.models.some(m => m.id === cur.model) && cur.model) out.models.unshift({ id: cur.model, name: cur.model })
      if (!out.efforts.some(e => e.id === cur.reasoningEffort) && cur.reasoningEffort) out.efforts.push({ id: cur.reasoningEffort, name: cur.reasoningEffort })
    }
    try { const presets = ctx.get('agentPresets'); if (presets && presets.list) out.presets = (await presets.list()).map(p => ({ id: p.id, name: p.name || p.id, description: p.description || '', broken: p.broken || '' })) } catch {}
    const savedPreset = targetSettings.preset
    if (!out.presets.some(p => p.id === savedPreset) && savedPreset) out.presets.unshift({ id: savedPreset, name: savedPreset })
    return out
  }
  /** 校验模型选择：provider/model 必须真实存在于目录中；模型有思考档位元数据时，所选档位必须在其中（空字符串表示用模型默认）。 */
  /** Internal calls may request an effort the selected model cannot serve; fall back to the catalog's supported effort. */
  async function supportedReasoningEfforts(provider, model) {
    try {
      const group = (await readModelCatalog()).groups.find(g => g.id === provider)
      const info = group && group.models.find(m => m.id === model)
      if (!info) return null
      return (info.efforts || []).map(e => e.id).filter(Boolean)
    } catch { return null }
  }

  async function assertModelChoice(sel) {
    const provider = String(sel && sel.provider || '').trim(); const model = String(sel && sel.model || '').trim(); const effort = String(sel && sel.reasoningEffort || '').trim()
    if (!provider || !model) throw Object.assign(new Error('模型和提供方不能为空'), { status: 400 })
    const catalog = await readModelCatalog()
    if (catalog.groups.length) {
      const group = catalog.groups.find(g => g.id === provider)
      if (!group) throw Object.assign(new Error('没有这个模型提供方：' + provider + '。请从可用列表里选择。'), { status: 400 })
      const info = group.models.find(m => m.id === model)
      if (!info) throw Object.assign(new Error('提供方 ' + provider + ' 下没有模型 ' + model + '。请从可用列表里选择。'), { status: 400 })
      if (effort && !info.efforts.some(e => e.id === effort)) throw Object.assign(new Error('模型 ' + model + ' 不支持思考档位 ' + effort + '。' + (info.efforts.length ? '可选：' + info.efforts.map(e => e.id).join(' / ') : '该模型没有可选思考档位')), { status: 400 })
      return { provider, model, reasoningEffort: effort }
    }
    const service = llmGet()
    let knownProviders = null; let knownModels = null
    try { if (service && typeof service.listProviders === 'function') knownProviders = service.listProviders().map(p => String(p && p.id || '')) } catch {}
    if (knownProviders && knownProviders.length && !knownProviders.includes(provider)) throw Object.assign(new Error('没有这个模型提供方：' + provider + '。请从可用列表里选择。'), { status: 400 })
    try { if (service && typeof service.listModels === 'function') knownModels = (await service.listModels(provider) || []).map(m => String(m && m.id || '')) } catch {}
    if (knownModels && knownModels.length && !knownModels.includes(model)) throw Object.assign(new Error('提供方 ' + provider + ' 下没有模型 ' + model + '。请从可用列表里选择。'), { status: 400 })
    return { provider, model, reasoningEffort: effort }
  }
  /** 保存 Worker 独立的模型/思考强度/模式。 */
  async function saveWorkerModel(sel) {
    const base = resolveWorkerModelSettings()
    const picked = await assertModelChoice({ provider: sel && sel.provider !== undefined ? sel.provider : base.provider, model: sel && sel.model !== undefined ? sel.model : base.model, reasoningEffort: sel && sel.reasoningEffort !== undefined ? sel.reasoningEffort : base.reasoningEffort })
    let preset = String(sel && sel.preset !== undefined ? sel.preset : base.preset || 'ptc').trim() || 'ptc'
    try { const ps = await ctx.get('agentPresets')?.list?.(); if (Array.isArray(ps) && ps.length && !ps.some(p => p.id === preset)) throw Object.assign(new Error('没有这个模式：' + preset), { status: 400 }) } catch (error) { if (error?.status === 400) throw error }
    const next = { provider: picked.provider, model: picked.model, reasoningEffort: picked.reasoningEffort, preset }
    await mutate(s => { s.workerModelSettings = next })
    return { workerModel: { ...next }, workerCurrent: resolveWorkerModelSettings() }
  }

  let internalModelCache = { at: 0, value: null }
  /** 插件内部 LLM 调用（质检、复盘、咨询纪要、摘要等）统一继承 Worker 模型；缺失或目录里不可用时回退插件配置默认，并标明来源。 */
  async function resolveInternalModelSettings() {
    const now = Date.now()
    if (internalModelCache.value && now - internalModelCache.at < 30000) return internalModelCache.value
    const fallback = { provider: String(CONFIG_MODEL.provider), model: String(CONFIG_MODEL.model), reasoningEffort: String(CONFIG_MODEL.reasoningEffort || ''), source: 'config-fallback' }
    const worker = resolveWorkerModelSettings()
    if (!worker.configured) { internalModelCache = { at: now, value: fallback }; return fallback }
    try {
      const picked = await assertModelChoice({ provider: worker.provider, model: worker.model, reasoningEffort: worker.reasoningEffort })
      const value = { ...picked, source: 'worker' }
      internalModelCache = { at: now, value }
      return value
    } catch (error) {
      logger?.warn?.('personal-agent internal LLM worker model unavailable: ' + String(error?.message || error) + '; fallback to config ' + fallback.provider + '/' + fallback.model)
      internalModelCache = { at: now, value: fallback }
      return fallback
    }
  }

  async function callModel(messages, systemOverride, stats, options) {
    const service = llmGet()
    if (!service || typeof service.stream !== 'function') throw new Error('LLM_UNAVAILABLE')
    const ms = await resolveInternalModelSettings()
    const effort = Object.prototype.hasOwnProperty.call(options || {}, 'reasoningEffort') ? String(options.reasoningEffort || '') : (ms.reasoningEffort || '')
    const supported = await supportedReasoningEfforts(ms.provider, ms.model)
    const effectiveEffort = supported && effort && !supported.includes(effort) ? (supported[0] || '') : effort
    if (effectiveEffort !== effort) logger?.warn?.('personal-agent internal LLM effort unsupported: ' + effort + ' -> ' + (effectiveEffort || 'default') + ' for ' + ms.provider + '/' + ms.model)
    logger?.info?.('personal-agent internal LLM: ' + ms.provider + '/' + ms.model + ' effort=' + (effectiveEffort || 'default') + ' source=' + ms.source)
    const adaptive = options && options.adaptiveTokens
    const effortFallback = !!(effectiveEffort !== effort && effectiveEffort)
    const thinkingEffort = effortFallback || ['high', 'medium', 'low'].includes(effectiveEffort)
    const adaptiveTokens = adaptive && thinkingEffort ? Math.max(Number(adaptive.min) || 0, Number(options.maxTokens) || 0) : 0
    const request = {
      provider: ms.provider, model: ms.model, reasoningEffort: effectiveEffort || undefined,
      system: systemOverride || SYSTEM_PROMPT,
      messages: messages.map(m => ({ role: m.role, content: [{ type: 'text', text: String(m.text ?? m.content ?? '') }] })),
      tools: options && options.noTools ? [] : [NO_OP_TOOL], maxTokens: adaptiveTokens || (options && options.maxTokens) || 900
    }
    if (adaptiveTokens && adaptiveTokens !== (options && options.maxTokens)) logger?.warn?.('personal-agent internal LLM adaptive maxTokens: ' + (options.maxTokens || 900) + ' -> ' + adaptiveTokens + ' effort=' + (effectiveEffort || 'default') + ' reason=' + (effortFallback ? 'catalog-fallback' : 'thinking-effort') + ' source=' + (adaptive.source || 'internal'))
    if (stats) stats.maxTokens = request.maxTokens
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
      stats.provider = ms.provider; stats.model = ms.model; stats.effort = effectiveEffort; stats.modelSource = ms.source
      stats.ms = Date.now() - started
      stats.textChars = text.length
      if (usage) stats.usage = { inputTokens: usage.inputTokens || 0, outputTokens: usage.outputTokens || 0, cacheReadTokens: usage.cacheReadTokens || 0, reasoningTokens: usage.reasoningTokens || 0 }
      stats.reasoningTokens = usage?.reasoningTokens || 0
      stats.outputTokens = usage?.outputTokens || 0
    }
    if (systemOverride === REVIEW_JUDGE_SYSTEM) console.warn('[dsh-personal-agent] internal LLM provider=' + ms.provider + ' model=' + ms.model + ' effort=' + (effectiveEffort || 'default') + ' source=' + ms.source + ' textChars=' + text.length + (usage?.reasoningTokens ? ' reasoningTokens=' + usage.reasoningTokens : ''))
    return text
  }

  const runningTurns = new Map() // sessionId -> { taskId }
  const finishedTurns = new Map() // sessionId -> last completed turnKey
  const reminderTracker = createSecretaryReminderTracker({
    reminderMinutes: config.reminderMinutes,
    reminderCooldownMinutes: config.reminderCooldownMinutes,
    isSecretarySession: (sid) => !!sid && sid === state.secretarySessionId,
    resolveAgent: async (sid) => {
      try { const live = ctx.get('agents')?.get?.(sid); if (live) return live } catch {}
      try {
        const sc = ctx.get('sessionController')
        if (sc && typeof sc.resolveAgent === 'function') { const resolved = await sc.resolveAgent(sid); if (resolved && resolved.agent) return resolved.agent }
      } catch (error) { logger?.warn?.('resolve secretary reminder agent failed: ' + (error?.message || error)) }
      return null
    },
    logger,
  })
  attachRunningTurn = (taskId, sessionId) => {
    if (!sessionId || !state.tasks.some(t => t.id === taskId)) return
    if (!runningTurns.has(sessionId)) {
      runningTurns.set(sessionId, { taskId })
      logger?.info?.('re-attached worker ' + sessionId + ' to task ' + taskId + ' after restart')
    }
  }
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
  /** Auto-seal 会把超长会话封存成新的卷并归档旧卷；沿 parentSession 找到仍在用的后继会话。返回值 undefined 表示扫描本身失败，应保留原指针待下次重试。 */
  async function sealedSuccessor(sessionId, archived) {
    const persistence = ctx.get('sessionPersistence')
    if (!persistence || typeof persistence.list !== 'function') return undefined
    let headers
    try { headers = (await persistence.list()).map(s => s && s.header).filter(h => h && typeof h.id === 'string') } catch (error) { logger?.warn?.('secretary successor scan failed: ' + (error?.message || error)); return undefined }
    let current = sessionId
    for (let depth = 0; depth < 32; depth++) {
      const children = headers.filter(h => h.parentSession === current && h.origin === undefined).sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0))
      if (!children.length) return ''
      const live = children.find(h => !archived.includes(h.id))
      if (live) return live.id
      current = children[0].id
    }
    return ''
  }
  /** Ensure the persistent DSH native session used as the secretary conversation entry. */
  async function ensureSecretarySession() {
    try {
      const sc = ctx.get('sessionController'); const reg = ctx.get('workspaceRegistry')
      if (!sc || typeof sc.create !== 'function' || !reg) return state.secretarySessionId || ''
      if (state.secretarySessionId) {
        let archived = []
        try { archived = Array.isArray(reg.archivedSessionIds) ? reg.archivedSessionIds : [] } catch {}
        if (archived.includes(state.secretarySessionId)) {
          const successor = await sealedSuccessor(state.secretarySessionId, archived)
          if (successor) {
            logger?.info?.('secretary session ' + state.secretarySessionId + ' was sealed; follow successor ' + successor)
            state.secretarySessionId = successor
            state.secretarySessionNamed = true
            await attachSession(successor)
            await writeState(file, state)
            return successor
          }
          if (successor === undefined) return state.secretarySessionId
          state.secretarySessionId = ''
          state.secretarySessionNamed = false
        }
        if (state.secretarySessionId) {
          if (state.secretarySessionNamed === true) return state.secretarySessionId
          try { await sc.rename({ sessionId: state.secretarySessionId, title: '人生搭子' }); state.secretarySessionNamed = true; await writeState(file, state) } catch (error) { logger?.warn?.('secretary rename failed: ' + (error?.message || error)) }
          return state.secretarySessionId
        }
      }
      const cwd = resolveWorkspace(); const ws = await reg.create(cwd)
      const { buddyPreset } = resolveSessionPresets()
      const created = await sc.create({ workspaceId: ws.id, agentPreset: buddyPreset })
      state.secretarySessionId = created.sessionId
      await attachSession(created.sessionId)
      try { await sc.rename({ sessionId: created.sessionId, title: '人生搭子' }); state.secretarySessionNamed = true } catch (error) { logger?.warn?.('secretary rename failed: ' + (error?.message || error)) }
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
    const { consultPreset } = resolveSessionPresets()
    const created = await sc.create({ workspaceId: workspace.id, agentPreset: consultPreset || 'consult' })
    const sessionId = created.sessionId
    const cleanTopic = String(topic || '').trim().slice(0, 60) || sp.label
    try { await sc.rename({ sessionId, title: ('咨询 · ' + sp.label.replace(/咨询$/, '') + ' · ' + cleanTopic).slice(0, 40) }) } catch (error) { logger?.warn?.('consult rename failed: ' + (error?.message || error)) }
    const at = Date.now()
    let record = null
    await mutate(s => { record = createConsultationRecord(s, { specialty: sp.id, topic: cleanTopic, sessionId, at }) })
    await attachSession(sessionId)
    return { consultation: record, sessionId, resumed: false, specialty: sp, skill: sp.skill }
  }
  async function summarizeConsultation(rec, transcript) {
    const fallback = transcript ? transcript.split('\n').filter(l => l.startsWith('顾问：')).slice(-1)[0]?.replace(/^顾问：/, '').trim().slice(0, 400) || '' : ''
    if (!fallback) return '这次咨询没有留下文字回执。'
    let timer = null
    try {
      const system = '你是记录咨询纪要的助手。只输出 2-3 句中文纯文本回执：这次谈到的核心、一个可执行的约定或下一步。不要标题、列表或引号，不要复述对话全文。'
      const text = await Promise.race([
        callModel([{ role: 'user', text: '专业方向：' + consultLabel(rec.specialty) + '\n主题：' + rec.topic + '\n最近对话：\n' + transcript.slice(-4000) }], system, undefined, { maxTokens: 1400, noTools: true }),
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
    const last = (rec.minutes || [])[rec.minutes.length - 1] || {}
    const notice = '【咨询结束】' + consultLabel(rec.specialty) + ' · ' + rec.topic + '，' + clockOf(rec.startedAt) + '–' + clockOf(rec.endedAt || last.at) + '。回执：' + String(last.text || '无') + '。已结束，不需要你继续做什么；用户下次提到咨询时可用 consult_list 查看。'
    await mutate(s => { addActionLedger(s, { key: 'consult-notice:' + rec.id, title: '咨询回执：' + (rec.topic || consultLabel(rec.specialty)), source: '咨询回执', tier: 'inapp', reason: notice.slice(0, 400), evidence: '依据：咨询记录 ' + rec.id }) })
    return true
  }
  // ── 验收通过后的内部通知：发给人生搭子常驻会话，让它核对生产是否生效 ──
  // Worker 完成时由秘书复核判定；验收通过后只记应用内记录，不唤醒前台聊天会话。
  const acceptanceNotifiedByReview = (task) => task?.acceptedBy === 'secretary' || Number(task?.reviewNotifiedAt) > 0 || (task?.review?.state === 'accepted' && String(task.review?.basis || '') === 'worker-review')
  const acceptanceNotifying = new Set()
  /** 内部通知只落 state 与通知记录，绝不唤醒前台聊天会话。 */
  async function recordInternalNotice(entry) {
    const route = classifyPresentationEvent({ kind: 'event', key: entry.key, taskId: entry.taskId || '' })
    const tier = presentationTierOf({ presentationTier: entry.presentationTier || route.tier })
    await mutate(s => { addActionLedger(s, { ...entry, tier: route.tierLabel || 'inapp', presentationTier: tier }) })
    return { recorded: true, key: entry.key, via: 'inapp', tier, prompt: false, followup: false }
  }
  /** 无状态复核判官：复用 callModel（继承 Worker 模型设置），失败留痕并可重试，证据须能对应复核材料。 */
  const reviewNotifying = new Set()
  const reviewJudgeRetryTimers = new Map()
  const REVIEW_JUDGE_MAX_RETRY = 3
  /** 判官材料越厚，high 档思考越容易吃光固定额度；按材料长度和上次思考消耗自适应提额。 */
  function judgeTokenBudget(materialChars, options = {}) {
    const base = Math.max(8000, Math.min(16000, 8000 + Math.ceil(Math.max(0, Number(materialChars) || 0) / 1500) * 2000))
    const observed = Number(options.observedReasoningTokens || 0)
    const used = Number(options.lastMaxTokens || 0)
    const compensated = observed > 0 ? Math.max(used, Math.ceil(observed / 1000) * 1000) + 4000 : 0
    return Math.max(8000, Math.min(32000, Math.max(base, compensated, used ? used + 4000 : 0)))
  }
  async function callReviewJudge(notice, attempt = 0, stats = {}) {
    const input = buildReviewJudgeInput(notice) + (attempt ? '\n\n上次回复不是合法或完整的判定 JSON，或证据在材料里找不到合理对应。请只返回严格 JSON 对象，不要 Markdown、不要解释。' : '')
    const budget = judgeTokenBudget(input.length, { observedReasoningTokens: stats.reasoningTokens || stats.outputTokens || 0, lastMaxTokens: stats.maxTokens || 0 })
    if (stats.adaptiveFloor) stats.adaptiveFloor = Math.max(Number(stats.adaptiveFloor) || 0, budget)
    let timer = null
    let text = ''
    try {
      text = await Promise.race([
        callModel([{ role: 'user', text: input }], REVIEW_JUDGE_SYSTEM, stats, { noTools: true, maxTokens: 8000, reasoningEffort: 'off', adaptiveTokens: { min: budget, source: 'review-judge' } }),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('复核判官超时')), 120000); timer.unref?.() })
      ])
    } finally { if (timer) clearTimeout(timer) }
    const parsed = parseReviewVerdict(text)
    if (!parsed.decision) throw new Error(parsed.reason || '判官返回不是合法或完整的判定 JSON')
    if (!reviewEvidenceSupported(parsed, notice.text)) throw new Error('判官证据在复核材料里找不到合理对应')
    return parsed
  }
  const judgePendingSettleEligible = (t) => !!t && t.review?.judgePending === true && (isReviewClosed(t) || (String(t.state) === 'done' && (!!t.review?.check?.ok || /检查通过/.test(String(t.review?.mergeCheck || '')))))
  /** 证据齐不返工：已验收/已生效或已完成的合并检查通过任务，清掉残留待判标记并留痕，不重开判定、不清历史。 */
  async function settleStaleJudgePending(options = {}) {
    await load()
    const eligible = (state.tasks || []).filter(judgePendingSettleEligible)
    if (!eligible.length) return { ok: true, candidates: 0, cleared: [], remainingAfter: (state.tasks || []).filter(t => t && t.review?.judgePending === true).length }
    const limit = Math.max(1, Number(options.limit) || 5)
    const at = Date.now()
    return mutate(s => {
      const candidates = (s.tasks || []).filter(judgePendingSettleEligible)
      const picked = candidates.slice(0, limit)
      const cleared = []
      for (const t of picked) {
        t.review = { ...t.review, judgePending: false, judging: false, judgeAttempts: Number(t.review.judgeAttempts || 0), judgeLastError: '', judgeSettledAt: at, judgeSettledReason: '证据齐不返工：已验收/生效或合并检查通过且任务已完成，清掉残留待判标记，不重开判定' }
        addActionLedger(s, { key: 'review-judge-settled:' + t.id, title: '存量待判已收口：' + t.title, source: '秘书复核', tier: 'inapp', reason: '按「证据齐不返工」清掉重复的判官待判标记，不清历史数据、不重开判定。', evidence: '依据：' + (t.review.mergeCheck || '合并检查通过'), presentationTier: PRESENTATION_TIERS.silent })
        cleared.push(t.id)
      }
      return { ok: true, candidates: candidates.length, cleared, remainingAfter: (s.tasks || []).filter(t => t && t.review?.judgePending === true).length }
    })
  }

  function scheduleReviewJudgeRetry(taskId, key, attempts) {
    if (attempts > REVIEW_JUDGE_MAX_RETRY || reviewJudgeRetryTimers.has(key)) return
    const timer = setTimeout(() => {
      reviewJudgeRetryTimers.delete(key)
      if (reviewNotifying.has(key)) return
      void enqueueJudge(taskId).catch(error => logger?.warn?.('review judge retry queue failed: ' + (error?.message || error)))
    }, 60000)
    timer.unref?.()
    reviewJudgeRetryTimers.set(key, timer)
  }
  /** 事件驱动复核：合并检查通过后由秘书复核三选一（自动验收/退回/决策卡），结论落 state 与应用内记录。 */
  /** 例外卡出卡前的人话润色：复用 callModel 的 effort 兜底，失败/超时退回精简原文，不阻塞出卡。 */
  async function polishDecisionCard(material, options = [], deadline = '不急') {
    let timer = null
    try {
      const text = await Promise.race([
        callModel([{ role: 'user', text: buildDecisionCardPolishInput(material) }], DECISION_CARD_POLISH_SYSTEM, null, { noTools: true, maxTokens: 4000 }),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('决策卡润色超时')), 45000); timer.unref?.() })
      ])
      const polished = parseDecisionCardPolish(text, deadline)
      if (polished) return polished
    } catch (error) { logger?.warn?.('decision card polish fallback: ' + String(error?.message || error)) }
    finally { if (timer) clearTimeout(timer) }
    return fallbackDecisionCardPolish(material, deadline, options)
  }

  /** 「待秘书重载」条款只适用于确实改了插件运行期代码的任务，只读/文档类套话不算。 */
  function noticeRuntimeCodeChange(noticeText) {
    const text = String(noticeText || '')
    if (/只读|文档类|实验类|纯只读|无(?:插件)?(?:运行期)?代码改动|无需加载新代码/.test(String(text.split('Worker 汇报全文：')[1] || '').split('\n改动文件：')[0])) return false
    return changedFilesForCheck([text], PLUGIN_DIR).some(f => !/(?:^|\/)test\//.test(relative(PLUGIN_DIR, f)))
  }

  /** 秘书可直接决定运行期改动的上线方式：重载/启用插件不找用户，除非特殊原因。 */
  function secretaryDecidableReload(noticeText, verdict = {}) {
    const text = String(noticeText || '')
    if (/用户明确保留|不要重启|别重启|需远程可见|破坏性动作/.test(text)) return false
    if (!noticeRuntimeCodeChange(text)) return false
    const hints = [...text.matchAll(/^生效方式：(.*)$/gm)]
    const hint = hints.length ? hints[hints.length - 1][1] : ''
    const workerReport = String(text.split('Worker 汇报全文：')[1] || '').split('\n改动文件：')[0]
    const explicit = /待秘书(?:统一)?(?:重载|重启|安排)|交回秘书(?:统一)?(?:重载|重启|安排)|需要启用插件或重启生产|生效方式[:：].*(?:重载|重启)|需重载生效|需重启生效/.test(workerReport)
    return /需要启用插件或重启生产|重启\s*8080|重载\s*8080|需重载生效|需重启生效/.test(hint) && explicit
  }

  /** 秘书安排重载与线上生效核对：静默/可查级写应用内记录，验收与生效分离口径不变。 */
  async function recordSecretaryReloadDecision(taskId, key) {
    await mutate(s => {
      addActionLedger(s, { key: 'secretary-reload:' + key, title: '秘书决定安排重载并核对线上生效', source: '秘书复核', tier: 'inapp', presentationTier: PRESENTATION_TIERS.silent, reason: '运行期改动的生效方式由秘书直接决定，不需用户拍板；重载后核对生产已加载新代码再标记生效。', evidence: '依据：复核材料 ' + key })
      const t = s.tasks.find(x => x.id === taskId)
      if (t) t.review = { ...(t.review || {}), reloadDecidedBy: 'secretary' }
    })
  }
  /** 生效需秘书动作时不是 Worker 缺口，出决策卡而不是退回；只对确实有运行期代码改动的任务成立。 */
  function reviewPendingSecretaryAction(noticeText) {
    const text = String(noticeText || '')
    if (!noticeRuntimeCodeChange(text)) return false
    const hints = [...text.matchAll(/^生效方式：(.*)$/gm)]
    const hint = hints.length ? hints[hints.length - 1][1] : ''
    return /待秘书(?:统一)?(?:重载|重启|安排)|交回秘书(?:统一)?(?:重载|重启|安排)|生效需秘书/.test(hint) || /待秘书(?:统一)?(?:重载|重启|安排)|交回秘书(?:统一)?(?:重载|重启|安排)|生效口径写/.test(text) && /需要启用插件或重启生产/.test(hint)
  }
  /** 连续退回次数：从任务事件里的历次判定按时间累计，末尾不是 reject 时归零。 */
  function consecutiveRejects(task) {
    return (Array.isArray(task?.events) ? task.events : []).filter(e => e && e.type === 'review-judged').sort((a, b) => Number(a.at || 0) - Number(b.at || 0)).reduce((n, e) => e.decision === 'reject' ? n + 1 : 0, 0)
  }
  function reviewContextNotice(task, notice) {
    const judged = (Array.isArray(task?.events) ? task.events : []).filter(e => e && e.type === 'review-judged').sort((a, b) => Number(a.at || 0) - Number(b.at || 0))
    const rejects = judged.filter(e => e.decision === 'reject')
    const lines = ['历次退回理由与次数（结合上下文判断是不是自己的前提错了）：', '本轮连续退回次数：' + consecutiveRejects(task) + '；累计退回次数：' + rejects.length]
    if (rejects.length) lines.push(rejects.slice(-6).map((e, i) => (i + 1) + '. ' + (e.key || '') + '｜' + String(e.reason || '（无理由）').slice(0, 240)).join('\n'))
    else lines.push('（尚无退回记录）')
    lines.push('会话决定时间线（按最终有效口径判断）：')
    const decisions = Array.isArray(task?.conversationDecisions) ? task.conversationDecisions.slice().sort((a, b) => Number(a.at || 0) - Number(b.at || 0)) : []
    lines.push(decisions.length ? decisions.slice(-12).map((d, i) => (i + 1) + '. ' + new Date(Number(d.at) || 0).toLocaleString('zh-CN') + '｜' + String(d.source || '') + '｜' + String(d.text || '')).join('\n') : '（无会话决定记录，按任务卡与最终有效口径段落判断）')
    lines.push('Worker 逐级上报的新问题（秘书按最终有效口径决策；不进底稿待定）：')
    const newProblems = Array.isArray(task?.review?.suggestedQuestions) ? task.review.suggestedQuestions.filter(x => String(x || '').trim() && String(x).trim() !== '无') : []
    lines.push(newProblems.length ? newProblems.slice(-8).map((x, i) => (i + 1) + '. ' + String(x).slice(0, 240)).join('\n') : '（本轮没有新问题）')
    lines.push('秘书决策口径：能定的直接处理（验收、退回补一件具体事，或只留作不阻塞的独立新问题）；拿不准、口径/范围变化、需生产动作时才出一张决策卡。')
    return { ...notice, text: notice.text + '\n\n' + lines.join('\n') }
  }
  /** 按任务类型判定只读交付：汇报解析出 no-change 或既有判据成立，且确实没有运行期代码改动。 */
  function noChangeDeliveryEligible(t) {
    if (!/只读|文档类|实验类|纯只读|无(?:插件)?(?:运行期)?代码改动|无需加载新代码/.test(String(t.report || '') + ' ' + String(t.review?.conclusion || '') + ' ' + String(t.effectiveEvidence || ''))) return false
    if (effectMethodFromReport(t) !== 'no-change' && !doneTaskNoChangeNeeded(t)) return false
    if (/生效方式[^\n]*?(?:需要启用插件或重启生产|待秘书(?:统一)?(?:重载|重启|安排)|交回秘书(?:统一)?(?:重载|重启|安排)|需重载生效|需重启生效)/.test(String(t.report || ''))) return false
    return !changedFilesForCheck([String(t.report || '')], PLUGIN_DIR).some(f => !/(?:^|\/)test\//.test(relative(PLUGIN_DIR, f)))
  }

  /** 只读/文档/实验类交付判定前短路：直接验收 + no-change 生效 + 静默落账（通知记录），不调判官、不出卡、不唤醒前台聊天。 */
  async function settleNoChangeDelivery(taskId) {
    await load()
    const t = state.tasks.find(x => x.id === taskId)
    if (!t || isReviewClosed(t)) return { ok: false, reason: 'closed' }
    if (!noChangeDeliveryEligible(t)) return { ok: false, reason: 'runtime-change' }
    const key = 'no-change:' + t.id + ':' + (t.finishedAt || 0)
    const method = 'no-change'
    const evidence = [String(t.report || '').replace(/\s+/g, ' ').trim().slice(0, 220), String(t.review?.mergeCheck || '')].filter(Boolean).join('；').slice(0, 400) || '只读交付无需加载新代码'
    const res = await mutate(s => {
      const cur = s.tasks.find(x => x.id === taskId)
      if (!cur || isReviewClosed(cur)) return { ok: false, reason: 'closed' }
      acceptTaskGroup(s, cur, { by: 'secretary', why: '只读交付按任务类型短路验收：无需加载新代码，不进判官三选一', basis: key })
      if (!isTaskAccepted(cur)) return { ok: false, reason: 'not-accepted' }
      cur.review = { ...(cur.review || {}), state: 'accepted', judging: false, judgePending: false, judgeLastError: '', judgeAttempts: Number(cur.review?.judgeAttempts || 0), judgedAt: cur.review?.judgedAt || Date.now(), judgeSource: 'no-change-shortcut', effectiveMethod: method }
      cur.sub = '只读交付已验收并标记生效，静默落账'
      const marked = markDeliveryEffective(s, cur, { evidence: '秘书核对：无需加载新代码；' + evidence, method, by: 'secretary' })
      addTaskEvent(s, cur.id, 'review-judged', { at: Date.now(), decision: 'accept', key, presentationTier: PRESENTATION_TIERS.silent, reason: '只读交付按任务类型短路为 no-change，不进判官三选一' })
      addActionLedger(s, { key: 'review-no-change:' + key, title: '只读交付已验收并标记生效：' + cur.title, source: '秘书复核', tier: 'inapp', presentationTier: PRESENTATION_TIERS.silent, reason: '只读/文档/实验类无插件运行期代码改动，验收与生效分离口径不变：直接 accept + no-change 生效，静默落账、不出决策卡。', evidence: '依据：' + evidence })
      return { ok: !!marked.updated.length, reason: marked.reason || '' }
    })
    return { ...res, notified: false, judged: false, decision: 'accept', key, via: 'inapp', shortcut: 'no-change' }
  }

  async function runEventDrivenReview(taskId) {
    await load()
    await settleStaleJudgePending()
    const t = state.tasks.find(x => x.id === taskId)
    if (!t) return { notified: false, reason: 'no-task' }
    if (isReviewClosed(t)) return { notified: false, reason: 'closed' }
    if (noChangeDeliveryEligible(t)) return settleNoChangeDelivery(taskId)
    const built = buildReviewNotice(state, t)
    if (!built) return { notified: false, reason: 'empty-notice' }
    const notice = reviewContextNotice(t, built)
    const key = notice.requestId
    if (t.review?.verdict?.key === key) return { notified: false, reason: 'already-judged', key }
    if (reviewNotifying.has(key)) return { notified: false, reason: 'inflight', key }
    let claimed = false
    await mutate(s => {
      const cur = s.tasks.find(x => x.id === taskId)
      if (!cur || isReviewClosed(cur) || cur.review?.judging || cur.review?.verdict?.key === key) return
      claimed = true
      cur.review = { ...(cur.review || {}), state: 'pending', judging: true }
      cur.sub = '秘书复核中，不打扰前台聊天'
    })
    if (!claimed) return { notified: false, reason: 'inflight', key }
    reviewNotifying.add(key)
    let verdict = null
    let failure = ''
    const stats = {}
    try {
      for (let attempt = 0; attempt < 2; attempt++) {
        try { verdict = await callReviewJudge(notice, attempt, stats); failure = ''; break } catch (error) {
          failure = String(error?.message || error).slice(0, 200)
          logger?.warn?.('review judge attempt=' + (attempt + 1) + ' failed: ' + failure)
          console.warn('[dsh-personal-agent] review judge attempt=' + (attempt + 1) + ' failed: ' + failure + ' model=' + (stats.provider || '') + '/' + (stats.model || '') + ' effort=' + (stats.effort || '') + ' source=' + (stats.modelSource || '') + ' textChars=' + (stats.textChars ?? '?') + ' maxTokens=' + (stats.maxTokens ?? '?'))
          if (!stats.textChars) stats.adaptiveFloor = judgeTokenBudget(notice.text.length, { observedReasoningTokens: stats.reasoningTokens || stats.outputTokens || 0, lastMaxTokens: stats.maxTokens || 0 })
        }
      }
      if (!verdict) {
        const attempts = Number(t.review?.judgeAttempts || 0) + 1
        await mutate(s => {
          const cur = s.tasks.find(x => x.id === taskId)
          if (!cur || isReviewClosed(cur)) return
          cur.review = { ...(cur.review || {}), state: 'pending', judging: false, judgePending: true, judgeAttempts: attempts, judgeLastError: failure, judgeTokenFloor: stats.adaptiveFloor || judgeTokenBudget(notice.text.length, { observedReasoningTokens: stats.reasoningTokens || stats.outputTokens || 0, lastMaxTokens: stats.maxTokens || 0 }) }
          cur.sub = '秘书暂时没给出结论，已留痕等待重试'
          addActionLedger(s, { key: 'review-judge-failed:' + key, title: '秘书复核暂时没判定：' + cur.title, source: '秘书复核', tier: 'inapp', reason: '失败留痕可重试，不影响前台聊天：' + failure, evidence: '依据：复核材料 ' + key })
        })
        scheduleReviewJudgeRetry(taskId, key, attempts)
        return { notified: false, reason: 'judge-failed', key, error: failure }
      }
      const at = Date.now()
      const rejectStalled = consecutiveRejects(t) >= 2
      const route = classifyPresentationEvent({ kind: 'event', decision: verdict.decision, consecutiveRejects: consecutiveRejects(t), key, taskId })
      const secretaryReload = secretaryDecidableReload(notice.text, verdict) && !rejectStalled
      const forceDecisionReason = verdict.decision === 'reject' && rejectStalled ? '同任务连续退回超过 2 次，转人工' : verdict.decision === 'reject' && reviewPendingSecretaryAction(notice.text) && !secretaryReload ? '生效需秘书动作，转人工' : ''
      if (secretaryReload && (verdict.decision === 'decision' || verdict.decision === 'reject')) {
        verdict = { ...verdict, decision: 'accept', why: [verdict.why, '生效方式由秘书直接决定并安排，不需用户拍板'].filter(Boolean).join('；').slice(0, 600) }
        await recordSecretaryReloadDecision(taskId, key)
      }
      if (forceDecisionReason) verdict = { ...verdict, decision: 'decision', why: [verdict.why, forceDecisionReason].filter(Boolean).join('；').slice(0, 600), question: verdict.question || forceDecisionReason + '：' + t.title, recommend: verdict.recommend || '按最终有效口径收口，交回秘书统一安排' }
      let decision = verdict.decision
      await mutate(s => {
        const cur = s.tasks.find(x => x.id === taskId)
        if (!cur || isReviewClosed(cur)) return
        cur.reviewNoticeKey = key; cur.reviewNotifiedAt = at
        cur.reviewDeliveryAttempts = (cur.reviewDeliveryAttempts || 0) + 1
        cur.review = { ...(cur.review || {}), judging: false, judgePending: false, judgeLastError: '', judgeAttempts: (cur.review?.judgeAttempts || 0) + 1, judgedAt: at, judgeSource: 'event-driven', judgeModel: { provider: stats.provider || '', model: stats.model || '', effort: stats.effort || '', modelSource: stats.modelSource || '' }, verdict: { ...verdict, key, at }, summary: verdict.summary, why: verdict.why, confidence: verdict.confidence, risk: verdict.risk, effectiveMethod: verdict.effectiveMethod }
        addTaskEvent(s, cur.id, 'review-judged', { at, decision, key, presentationTier: route.tier, confidence: verdict.confidence, risk: verdict.risk, model: stats.model || '', reason: [verdict.summary, ...(verdict.reworkItems || [])].filter(Boolean).join('；').slice(0, 500) })
        if (forceDecisionReason) cur.review.forcedDecisionReason = forceDecisionReason
        addActionLedger(s, { key: 'review-judge:' + key, title: (decision === 'accept' ? '秘书自动验收：' : decision === 'reject' ? '秘书退回 Worker：' : '秘书需要你决定：') + cur.title, source: '秘书复核', tier: 'inapp', presentationTier: route.tier === PRESENTATION_TIERS.exception ? PRESENTATION_TIERS.exception : PRESENTATION_TIERS.silent, reason: [verdict.summary, verdict.why, judgeDigestOf(cur)].filter(Boolean).join('；').slice(0, 400), evidence: '判定依据：' + verdict.evidence.join('；') })
        if (verdict.newProblems.length) addActionLedger(s, { key: 'review-judge-problems:' + key, title: 'Worker 带回的新问题：' + cur.title, source: '秘书复核', tier: 'inapp', reason: verdict.newProblems.join('；').slice(0, 300), evidence: '依据：复核材料 ' + key })
      })
      if (decision === 'accept') {
        await mutate(s => {
          const cur = s.tasks.find(x => x.id === taskId)
          if (!cur || !acceptReady(cur)) return
          acceptTaskGroup(s, cur, { by: 'secretary', why: verdict.summary, confidence: verdict.confidence, risk: verdict.risk })
          cur.review = { ...(cur.review || {}), state: 'accepted', verdict: { ...verdict, key, at }, judgedAt: at, summary: verdict.summary, why: verdict.why, confidence: verdict.confidence, risk: verdict.risk, effectiveMethod: verdict.effectiveMethod }
          if (verdict.effectiveMethod === 'no-change') markDeliveryEffective(s, cur, { evidence: '秘书核对：无需加载新代码，' + verdict.evidence.slice(0, 3).join('；'), method: 'no-change', by: 'secretary' })
        })
        for (const id of (state.tasks || []).filter(x => x && x.acceptedAt === at).map(x => x.id)) scheduleRetrospective(id)
      } else if (decision === 'reject') {
        const feedback = ['这一轮没有通过秘书复核的验收，具体缺口如下：', ...verdict.reworkItems.map((x, i) => (i + 1) + '. ' + x), '判定理由：' + verdict.why, '判定依据：' + verdict.evidence.join('；'), '请对照任务卡和用户确认的标准修改，完成后重新按固定四行汇报。'].join('\n').slice(0, 2000)
        const cur = state.tasks.find(x => x.id === taskId)
        if (cur && !isReviewClosed(cur)) {
          try { await followupWorker(cur, feedback, { skipEvent: true, reviewState: 'running', flagText: '按秘书意见返工中', sub: '秘书退回，原 Worker 正在补缺口' }) } catch (error) { logger?.warn?.('review judge rework dispatch failed: ' + (error?.message || error)) }
          await mutate(s => { const x = s.tasks.find(z => z.id === taskId); if (x) { x.review = { ...(x.review || {}), state: 'rework', verdict: { ...verdict, key, at }, judgedAt: at, summary: verdict.summary, why: verdict.why, confidence: verdict.confidence, risk: verdict.risk }; x.flagText = '已退回 Worker'; x.sub = '秘书退回，原 Worker 正在补缺口' } })
        }
      } else {
        const options = verdict.options.length ? verdict.options : ['按建议办', '先放着']
        const polish = await polishDecisionCard({ text: notice.text, question: verdict.question, summary: verdict.summary, recommend: verdict.recommend }, options)
        await mutate(s => {
          const cur = s.tasks.find(x => x.id === taskId)
          if (!cur) return
          if (isReviewClosed(cur)) return
          const existingCard = findPresentationDecisionCard(s, { dedupeKey: key, taskId: cur.id, kind: 'decision' })
          if (existingCard) { cur.review = { ...(cur.review || {}), state: 'advise', decisionCardId: existingCard.id }; cur.flag = 'wait'; cur.flagText = '等你处理'; cur.state = 'doing'; return }
          const card = createHumanTask(s, { id: 'h-review-' + randomUUID().slice(0, 8), presentationTier: PRESENTATION_TIERS.exception, kind: route.kind || 'decision', title: polish.title, reason: [polish.problem, polish.advice].filter(Boolean).join('；'), detail: ['什么时候要定：' + polish.when, '不回答会怎样：' + polish.otherwise].join('\n'), sub: '等你处理', options, deadline: polish.deadline, recommend: verdict.recommend, parentTaskId: cur.id, sourceAdapter: 'review-judge', sourceRef: key, decisionPolish: polish })
          addActionLedger(s, { key: 'review-judge-material:' + key, title: '复核材料留档：' + cur.title, source: '秘书复核', tier: 'inapp', presentationTier: PRESENTATION_TIERS.silent, reason: [verdict.summary, verdict.why, verdict.recommend].filter(Boolean).join('；').slice(0, 400), evidence: ('判定依据：' + verdict.evidence.join('；') + '\n' + notice.text).slice(0, 4000) })
          cur.review = { ...(cur.review || {}), state: 'advise', decisionCardId: card.id, verdict: { ...verdict, key, at }, judgedAt: at, summary: verdict.summary, why: verdict.why, confidence: verdict.confidence, risk: verdict.risk }
          cur.flag = 'wait'; cur.flagText = '等你处理'; cur.state = 'doing'; cur.sub = '秘书需要你决定，只出了决策卡'
        })
      }
      return { notified: true, judged: true, decision, key, via: 'inapp' }
    } finally { reviewNotifying.delete(key) }
  }
  /** 按卡二收口已验收/生效证据齐的存量任务；先清复核留痕使其符合验收守卫，再标记生效。 */
  async function closeReviewedTask(taskId, options = {}) {
    return mutate(s => {
      const t = s.tasks.find(x => x && x.id === taskId)
      if (!t || t.owner === 'human' || !String(options.evidence || '').trim()) return { ok: false, reason: 'not-found' }
      if (isTaskEffective(t)) return { ok: true, reason: 'already-effective' }
      if (!isTaskAccepted(t)) {
        t.review = { ...(t.review || {}), state: 'pending', judgePending: false, judging: false }
        acceptTaskGroup(s, t, { by: 'secretary', why: '按用户确认的卡二：代码落地、证据齐、合并检查全过，直接验收不返工' })
      }
      if (!isTaskAccepted(t)) return { ok: false, reason: 'not-accepted' }
      t.review = { ...(t.review || {}), state: 'accepted', judgePending: false, judging: false, judgedAt: t.review?.judgedAt || Date.now(), judgeSource: t.review?.judgeSource || 'event-driven' }
      const res = markDeliveryEffective(s, t, { evidence: String(options.evidence).slice(0, 400), method: 'verified', by: 'secretary' })
      return { ok: !!res.updated.length, reason: res.reason || '' }
    })
  }

  /** 幂等地把验收通过通知发给秘书常驻会话；内部 notice 不当普通用户消息显示。失败只记日志，不影响验收。 */
  async function notifySecretaryOfAcceptance(groupOrIds) {
    const tasks = (Array.isArray(groupOrIds) ? groupOrIds : [groupOrIds]).map(x => typeof x === 'string' ? state.tasks.find(t => t.id === x) : x).filter(t => t && isTaskAccepted(t))
    if (!tasks.length) return { notified: false, reason: 'no-accepted-task' }
    const unreviewed = tasks.filter(t => !acceptanceNotifiedByReview(t))
    if (!unreviewed.length) return { notified: false, reason: 'notified-by-review', taskIds: tasks.map(t => t.id) }
    const notice = buildAcceptanceNotice(state, unreviewed)
    if (!notice) return { notified: false, reason: 'empty-notice' }
    const key = notice.requestId
    if (tasks.every(t => t.acceptNoticeKey === key || Number(t.acceptNotifiedAt) > 0)) return { notified: false, reason: 'already-notified', key }
    if (acceptanceNotifying.has(key)) return { notified: false, reason: 'inflight', key }
    acceptanceNotifying.add(key)
    try {
      const at = Date.now()
      await mutate(s => {
        for (const id of notice.taskIds) { const t = s.tasks.find(x => x.id === id); if (t && !t.acceptNotifiedAt) { t.acceptNotifiedAt = at; t.acceptNoticeKey = key; addTaskEvent(s, id, 'accept-notified', { at, via: 'inapp', key }) } }
        addActionLedger(s, { key: 'accept-notice:' + key, title: notice.summary, source: '你的验收', tier: 'inapp', reason: String(notice.text).slice(0, 400), evidence: '依据：验收记录 ' + notice.taskIds.join('、') })
      })
      return { notified: true, key, via: 'inapp', taskIds: notice.taskIds }
    } finally { acceptanceNotifying.delete(key) }
  }

  // ── 用户采纳建议卡后的内部通知：让秘书先核对是否已落实，再决定派 Worker 或问用户 ──
  const suggestionNotifying = new Set()
  async function notifySecretaryOfSuggestionAccepted(taskId) {
    await load()
    const t = state.tasks.find(x => x.id === taskId)
    if (!t || t.kind !== 'suggestion') return { notified: false, reason: 'no-suggestion' }
    const notice = buildSuggestionAcceptedNotice(state, t)
    if (!notice) return { notified: false, reason: 'empty-notice' }
    const key = notice.requestId
    if (t.suggestionNoticeKey === key) return { notified: false, reason: 'already-notified', key }
    if (suggestionNotifying.has(key)) return { notified: false, reason: 'inflight', key }
    suggestionNotifying.add(key)
    let delivered = false
    let failure = ''
    try {
      await mutate(s => { addActionLedger(s, { key: 'suggestion-notice:' + key, title: notice.summary, source: '你的回答', tier: 'inapp', reason: String(notice.text), evidence: '依据：建议卡 ' + taskId }) })
      delivered = true
    } catch (error) {
      failure = String(error?.message || error).slice(0, 200)
      logger?.warn?.('suggestion notice record failed: ' + failure)
    } finally { suggestionNotifying.delete(key) }
    if (!delivered) {
      await mutate(s => {
        const cur = s.tasks.find(x => x.id === taskId)
        if (!cur) return
        cur.suggestionNoticePending = true
        cur.suggestionNoticeLastError = failure || 'delivery-failed'
        cur.suggestionNoticeAttempts = (cur.suggestionNoticeAttempts || 0) + 1
        cur.suggestionNoticeAt = Date.now()
        addActionLedger(s, { key: 'suggestion-notice-failed:' + taskId, title: '采纳建议后还没通知到人生搭子：' + String(cur.title || '').slice(0, 60), source: '你的回答', tier: 'inapp', reason: '通知发送失败，已记下待补发；恢复后会自动重试。', evidence: '依据：建议卡 ' + taskId + '，失败原因：' + String(failure || '无投递通道').slice(0, 160) })
      })
      return { notified: false, reason: failure || 'delivery-failed', key }
    }
    const at = Date.now()
    await mutate(s => {
      const cur = s.tasks.find(x => x.id === taskId)
      if (!cur) return
      cur.suggestionNoticeKey = key
      cur.suggestionNotifiedAt = at
      cur.suggestionNoticePending = false
      cur.suggestionNoticeLastError = ''
      cur.suggestionNoticeAttempts = (cur.suggestionNoticeAttempts || 0) + 1
      addTaskEvent(s, cur.id, 'suggestion-notified', { at, via: 'inapp', key })
    })
    return { notified: true, key, via: 'inapp' }
  }
  async function flushSuggestionNotices() {
    if (!loaded) return []
    const pending = (state.tasks || []).filter(t => t && t.kind === 'suggestion' && t.suggestionNoticePending === true && !t.suggestionNoticeKey)
    const delivered = []
    for (const t of pending) {
      try { const r = await notifySecretaryOfSuggestionAccepted(t.id); if (r.notified) delivered.push(t.id) } catch (error) { logger?.warn?.('suggestion notice retry failed: ' + (error?.message || error)) }
    }
    return delivered
  }

  const consultNotifying = new Set()
  let consultNoticeFlushing = false
  async function deliverConsultationNotice(id, options = {}) {
    if (consultNotifying.has(id)) return { notified: false, reason: 'inflight' }
    consultNotifying.add(id)
    try {
      await load()
      const rec = (state.consultations || []).find(c => c.id === id)
      if (!rec || rec.status !== 'ended' || Number(rec.notifiedAt) > 0) return { notified: false, reason: 'not-pending' }
      const notified = await notifySecretaryOfConsultation(rec)
      if (notified) {
        await mutate(s => { const c = (s.consultations || []).find(x => x.id === id); if (c && c.status === 'ended' && c.notifiedAt == null) c.notifiedAt = Date.now() })
        return { notified: true }
      }
      if (options.reason) await mutate(s => { const c = (s.consultations || []).find(x => x.id === id); if (c && c.status === 'ended' && c.notifiedAt == null) addActionLedger(s, { key: 'consult-notice-pending:' + id, title: '咨询回执还没送到人生搭子：' + (c.topic || consultLabel(c.specialty)), source: '咨询回执', tier: 'inapp', reason: '咨询已结束，但通知秘书没成功；恢复后会自动补发。', evidence: '依据：咨询记录 ' + id }) })
      return { notified: false, reason: options.reason || 'delivery-failed' }
    } finally { consultNotifying.delete(id) }
  }
  async function flushConsultationNotices(options = {}) {
    if (consultNoticeFlushing) return []
    consultNoticeFlushing = true
    try {
      await load()
      const pending = (state.consultations || []).filter(c => c.status === 'ended' && c.notifiedAt == null).map(c => c.id)
      const delivered = []
      for (const id of pending) {
        const r = await deliverConsultationNotice(id, options)
        if (r.notified) delivered.push(id)
      }
      return delivered
    } finally { consultNoticeFlushing = false }
  }
  async function finishConsultation(id, { byUser } = {}) {
    await load()
    let rec = (state.consultations || []).find(c => c.id === id)
    if (!rec) throw Object.assign(new Error('没找到这场咨询的记录'), { status: 404 })
    if (rec.status === 'ended') {
      const retry = await deliverConsultationNotice(id, { reason: 'first-delivery-failed' })
      rec = (state.consultations || []).find(c => c.id === id) || rec
      return { consultation: rec, alreadyEnded: true, notified: retry.notified, pendingNotice: rec.notifiedAt == null, noticeReason: retry.reason }
    }
    const transcript = await readConsultationTranscript(rec.sessionId)
    const text = await summarizeConsultation(rec, transcript)
    const at = Date.now()
    let result = null
    await mutate(s => { result = endConsultationRecord(s, id, { at, text }) })
    rec = result.record
    const delivery = await deliverConsultationNotice(id, { reason: 'first-delivery-failed' })
    rec = (state.consultations || []).find(c => c.id === id) || rec
    return { consultation: rec, alreadyEnded: !!result.alreadyEnded, notified: delivery.notified, pendingNotice: rec.notifiedAt == null, noticeReason: delivery.reason }
  }
  async function listConsultations() {
    await load()
    return (state.consultations || []).map(c => ({
      id: c.id, specialty: c.specialty, label: consultLabel(c.specialty), topic: c.topic, status: c.status,
      sessionId: c.sessionId, createdAt: c.createdAt, startedAt: c.startedAt, endedAt: c.endedAt,
      minutes: c.minutes || [], lastMinute: (c.minutes || [])[c.minutes.length - 1] || null,
      notifiedAt: c.notifiedAt ?? null, pendingNotice: c.status === 'ended' && c.notifiedAt == null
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
    if (!sid) return { messages: [], running: false, usage: null, model: null, streamText: '' }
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
    const model = proj.model || null
    return { messages, running: proj.running, usage: proj.usage || null, model, metrics, streamText: proj.running ? liveStream.text : '', title: proj.title || '人生搭子', lastTurnAt: proj.lastTurnAt || 0 }
  }
  /** Send one message through the native secretary session; short ledger commands stay local. */
  async function chatSend(message) {
    let trimmed = String(message || '').trim()
    if (!trimmed) throw Object.assign(new Error('消息不能为空'), { status: 400 })
    await load(); processDeferredGate(state); processReminders(state)
    const focusAsk = trimmed.length <= 24 && (/^(今天|今日)?(先|要|该)?(做|干|忙|聚焦)(什么|啥|哪几件|哪些事)[？?]?$/.test(trimmed) || /^(今天|今日)(的)?(聚焦|重点|计划|安排)[？?]?$/.test(trimmed) || /^(有哪些|有什么)主线[？?]?$/.test(trimmed))
    const statusAsk = focusAsk || trimmed.length <= 24 && (/^(现在|目前)?(任务|事情|整体|都)?(进展|进度)(怎么样|如何|到哪了|到哪一步了)?[？?]?$/.test(trimmed) || /^(现在)?在(干嘛|干什么|做什么)[？?]?$/.test(trimmed) || /^(任务|事情)?怎么样了[？?]?$/.test(trimmed) || /^(那件事|这件事|刚才那件)(怎么样|怎么样了|结果如何|啥结果|什么结果)[？?]?$/.test(trimmed))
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
        if (Array.isArray(quick.acceptedIds) && quick.acceptedIds.length) {
          for (const id of quick.acceptedIds) scheduleRetrospective(id)
          try { await notifySecretaryOfAcceptance(quick.acceptedIds) } catch (error) { logger?.warn?.('acceptance notice failed: ' + (error?.message || error)) }
        }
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
  const deliveryLocks = new Map()
  const withDeliveryLock = async (key, fn) => {
    while (deliveryLocks.has(key)) { try { await deliveryLocks.get(key) } catch {} }
    let release
    const gate = new Promise(r => { release = r })
    deliveryLocks.set(key, gate)
    try { return await fn() } finally { deliveryLocks.delete(key); release() }
  }
  const copyMergeTaskById = (id) => (state.tasks || []).find(t => t && t.id === id) || null
  const copyMergePluginDir = () => resolve(String(config.copyMergePluginDir || PLUGIN_DIR))
  const copyMergeMainlineDir = () => resolve(String(config.copyMergeMainlineDir || PLUGIN_DIR))
  /** 有 blocked_by 依赖时，后者等前者合并完再起步，从根上无冲突。 */
  const copyMergeReady = (task) => !(Array.isArray(task.blockedBy) ? task.blockedBy : []).some(id => { const parent = copyMergeTaskById(id); if (!parent) return false; if (parent.copyMerge?.cleaned || parent.copyMerge?.result?.stage === 'merged') return false; return !isTaskFinishedForDelivery(parent) })
  /** 开工：cp -a 源码快照，记基线哈希与时间；Worker 只在副本里改码。 */
  async function startCopyMergeWork(task) {
    if (String(config.copyMerge) === 'false' || task.copyOnlyUi) return null
    if (!copyMergeReady(task)) return null
    if (task.copyMerge?.copyDir) return task.copyMerge
    const baseline = await createWorkCopy({ pluginDir: copyMergePluginDir(), workspace: resolveWorkspace(), taskId: task.id })
    const record = { ...baseline, startedAt: Date.now() }
    await mutate(s => { const t = s.tasks.find(x => x.id === task.id); if (t) t.copyMerge = { ...(t.copyMerge || {}), ...record } })
    await recordInternalNotice({ key: 'copy-start:' + task.id + ':' + record.baselineAt, title: '副本已创建：' + task.title, source: '副本执行', reason: '基线哈希 ' + record.baselineHash.slice(0, 12) + '；副本 ' + record.copyDir, taskId: task.id })
    return record
  }
  /** 交回时观测实际 diff，登记冲突登记表，不做任何事前范围预测。 */
  async function observeCopyMergeDelivery(task) {
    const record = task.copyMerge
    if (!record?.copyDir) return null
    const observation = await observeCopyDiff({ copyDir: record.copyDir, mainlineDir: copyMergeMainlineDir(), baseline: record.baseline })
    await mutate(s => { const t = s.tasks.find(x => x.id === task.id); if (t) t.copyMerge = { ...(t.copyMerge || {}), observation: { at: observation.at, files: observation.files, conflicts: observation.conflicts, symbols: observation.symbols, register: observation.register }, diffAt: observation.at } })
    await recordInternalNotice({ key: 'copy-diff:' + task.id + ':' + observation.at, title: '副本 diff 已观测：' + task.title, source: '副本合并', reason: '实际改动 ' + observation.files.length + ' 个文件；冲突登记表 ' + observation.conflicts.length + ' 条', taskId: task.id })
    return observation
  }
  /** 应用内事件最终一致通知：只写 state / 通知记录，不唤醒前台聊天会话。 */
  async function notifyCopyMergeResult(task, result) {
    const key = 'copy-merge:' + task.id + ':' + Date.now()
    if (result.stage === 'conflict') {
      const route = classifyPresentationEvent({ kind: 'event', needsUserDecision: true, key, taskId: task.id })
      await recordInternalNotice({ key, title: '副本合并撞同一段，等你定：' + String(task.title || '').slice(0, 40), source: '副本合并', presentationTier: route.tier, reason: '三选一：合并两边 / 原 Worker 在新基线重放 / 决策卡', taskId: task.id })
      await mutate(s => {
        const t = s.tasks.find(x => x.id === task.id)
        if (t) { t.copyMerge = { ...(t.copyMerge || {}), conflicts: result.conflicts, mergeStage: 'conflict' }; t.flag = 'wait'; t.flagText = '副本合并冲突等你定'; t.sub = '真撞同一段，等回收段 Agent 三选一' }
        if (s.tasks.some(x => x.owner === 'human' && x.kind === 'decision' && x.status === 'open' && x.sourceRef === key)) return
        createHumanTask(s, { presentationTier: route.tier, title: '副本合并撞同一段，等你定：' + String(task.title || '').slice(0, 40), detail: '冲突文件：' + result.conflicts.map(c => c.path).join('、'), reason: '三选一：合并两边 / 原 Worker 在新基线重放 / 决策卡', kind: 'decision', options: [{ label: '合并两边', value: 'merge-both' }, { label: '新基线重放', value: 'replay' }, { label: '出决策卡', value: 'decision-card' }], recommend: 'decision-card' })
        const card = s.tasks[s.tasks.length - 1]
        if (card) { card.sourceRef = key; card.source = { ...(card.source || {}), ref: key }; card.parentTaskId = task.id }
      })
      return { notified: true, via: 'inapp', stage: 'conflict', route: route.tier }
    }
    await recordInternalNotice({ key, title: '副本合并已落库：' + task.title, source: '副本合并', reason: result.note || 'rebase 合并完成', taskId: task.id })
    return { notified: true, via: 'inapp', stage: result.stage }
  }
  /** 回收段：三路 rebase 合并到当前主线，真撞同一段复用判官三选一，检查通过才落库。 */
  async function deliverCopyMergeWork(task, decisionChoice) {
    const record = task.copyMerge
    if (!record?.copyDir) return null
    const observation = await observeCopyMergeDelivery(task)
    if (!observation) return null
    const conflictChoice = decisionChoice || (typeof config.copyMergeConflictChoice === 'function'
      ? await config.copyMergeConflictChoice({ task, conflicts: observation.conflicts })
      : config.copyMergeConflictChoice)
    const result = await rebaseCopyIntoMainline({
      copyDir: record.copyDir, mainlineDir: copyMergeMainlineDir(), baselineDir: record.baselineDir, baseline: record.baseline,
      conflictChoice, tests: config.copyMergeTests,
      check: typeof config.copyMergeCheck === 'function' ? config.copyMergeCheck : undefined
    })
    await mutate(s => { const t = s.tasks.find(x => x.id === task.id); if (t) t.copyMerge = { ...(t.copyMerge || {}), result: { stage: result.stage, ok: result.ok, applied: result.applied, conflicts: result.conflicts, check: result.check?.note || '' }, mergeAt: Date.now() } })
    const notice = await notifyCopyMergeResult(task, result)
    if (result.ok) {
      await removeWorkCopy(record.copyDir)
      await mutate(s => { const t = s.tasks.find(x => x.id === task.id); if (t) t.copyMerge = { ...(t.copyMerge || {}), cleaned: true, cleanedAt: Date.now() } })
      for (const follower of (state.tasks || []).filter(x => (Array.isArray(x.blockedBy) ? x.blockedBy : []).includes(task.id) && isQueueWaiting(x))) {
        try {
          if (String(deliveryKeyOf(follower)).startsWith('task:')) await dispatchTask(follower, '')
          else await ensureDeliveryScheduler(deliveryKeyOf(follower))
        } catch (error) { logger?.warn?.('dependency queue release failed: ' + (error?.message || error)) }
      }
    }
    return { ...result, notice }
  }

  const mergeCheckRunning = new Set()
  // 层 3：执行队列（dispatchTask/ensureDeliveryScheduler）、回收队列（合并/呈现落库）、检查队列、判官队列互不占用开工许可。
  const gradedCheckCache = new Map()
  const pipelineStats = { recycle: { enqueued: 0, done: 0, overlap: 0 }, check: { hits: 0, misses: 0 }, judge: { enqueued: 0, done: 0 }, dispatch: { started: 0 } }
  const recycleQueue = []
  const recycleQueued = new Set()
  let recycleActive = false
  let recyclePumping = false
  const judgeQueue = []
  const judgeQueued = new Set()
  const JUDGE_QUEUE_CONCURRENCY = 2
  let judgeActive = 0
  const queueKeysOf = (kind) => {
    if (kind === 'recycle') return recycleQueue.map(x => x.taskId)
    if (kind === 'judge') return judgeQueue.map(x => x.taskId)
    if (kind === 'check') return mergeCheckQueue.map(x => x.taskId)
    return []
  }
  /** Direct low-level launch: callers go through dispatchTask/ensureDeliveryScheduler so same-delivery FIFO is respected. */
  async function spawnWorkerNow(task, instructions, hooks = {}) {
    const sc = ctx.get('sessionController')
    if (!sc || typeof sc.create !== 'function') throw new Error('sessionController 不可用')
    const cwd = resolveWorkspace()
    try { await fs.mkdir(cwd, { recursive: true }) } catch (error) { logger?.warn?.('create workspace failed: ' + (error?.message || error)) }
    let copyRecord = null
    try { copyRecord = await startCopyMergeWork(task) } catch (error) { logger?.warn?.('copy merge start failed: ' + (error?.message || error)) }
    const workspace = await ctx.get('workspaceRegistry').create(cwd)
    const ms = resolveWorkerModelSettings()
    const created = await sc.create({ workspaceId: workspace.id, agentPreset: ms.preset || 'ptc' })
    const sessionId = created.sessionId
    try { ctx.get('permissionPresets')?.set?.(ctx.get('agents').get(sessionId).session, 'danger-full-access') } catch {}
    try { await sc.selectModel({ sessionId, provider: ms.provider, model: ms.model, reasoningEffort: ms.reasoningEffort || undefined }) } catch (error) { logger?.warn?.('worker selectModel failed: ' + (error?.message || error)) }
    try { await mutate(s => { const t = (s.tasks || []).find(x => x.id === task.id); if (t) t.modelSelection = { provider: ms.provider, model: ms.model, reasoningEffort: ms.reasoningEffort || '', source: ms.configured ? 'worker' : 'default' } }) } catch {}
    try { await sc.rename({ sessionId, title: String(task.title).slice(0, 40) }) } catch {}
    try { const st = streamOf(state, task.streamId); task.streamTitle = st ? st.title + (ensureBrief(st).goal ? '（' + ensureBrief(st).goal + '）' : '') : '' } catch {}
    if (!task.briefSlice) task.briefSlice = briefSliceOf(task)
    const mergeFix = hooks && hooks.mergeFix ? hooks.mergeFix : null
    const copyOnlyUi = isCopyOnlyClientChange(task)
    if (copyOnlyUi && Array.isArray(task.skills) && task.skills.length) task.skills = task.skills.filter(x => String(x || '').trim().toLowerCase() === 'ui')
    const brief = [
      '你是「秘书」插件派出的执行 Worker，独立完成下面这件事并把结果写清楚。',
      '要求：直接动手做，不要反问；只做这一件事；结束时用 3-6 句话汇报做了什么、结果/产出在哪、怎么验证的、生效方式（不用处理 / 已热加载 / 需要启用插件或重启生产）、还有什么没完成或需要用户决定，不要贴大段过程日志。只读/文档/实验类任务的生效方式统一写「不用处理」，不要套用「需要启用插件或重启生产」「交回秘书统一安排」这类运行期改动措辞；确实改了运行期代码才写对应生效方式。',
      '汇报末尾必须按固定四行写，每行一个，没有就写「无」：',
      '结论：…',
      '新决定：…',
      '新问题：…',
      '改动文件：…',
      '四行之后另起固定小节（不要混进四行）：',
      '原要求核对（强制，每行一条；照任务单/任务卡/说明把用户的原要求逐条列出，不合并、不漏项）：',
      '- 原要求原文 → 已完成/未做/待验证（对应文件或测试名）',
      '本次要求内改动：…（只写原要求范围内的改动；没有就写「无」）',
      '顺手发现并修的问题：…（没有就写「无」；范围外只记不改）',
      '交接规则：1）条件式要求（如「若仍挂载则处理」「如有旧组件一并处理」）：先用 grep 在代码/构建层查注册与引用（组件名、addTab、register 等）确认真实挂载；确认挂载才改，未确认挂载就不改，只在「原要求核对」里写明「未确认挂载，未修改」（静态未查到引用、可能是动态注册时同样只说明不改）。2）主线改完先交付并逐条核对原要求；发现范围外的单测抖动或无关问题，若不阻塞本次目标验证，不要顺手改，只写进「新问题」交回，不作为主线结论；确实阻塞才修，并单独写进「顺手发现并修的问题」。',
      WORKER_LEAN_RULES,
      '',
      '工作目录：' + (copyRecord?.copyDir || cwd),
      copyRecord ? '源码副本：开工已 cp -a 快照；基线哈希 ' + copyRecord.baselineHash + '，基线时间 ' + new Date(copyRecord.baselineAt).toISOString() + '；在副本里改码、跑 node --check 与相关单测，不改 resolveWorkspace 之外的生产路径，不复制 state.json / 会话 / 任务账 / 通知记录。交回时从事后 diff 观测实际改动并做 rebase 合并。' : '',
      '任务：' + task.title,
      task.goal ? '目标：' + task.goal : '',
      task.streamTitle ? '所属项目：' + task.streamTitle + '（你在这个项目里，下面的当前结论继续生效）' : '',
      (task.skills && task.skills.length) ? '这次请先读并遵循这些 skill：' + task.skills.join('、') : '',
      task.detail ? '说明：' + task.detail : '',
      task.plan ? '和用户定下的方案：\n' + task.plan : '',
      task.card ? '用户确认过的任务卡（请逐条对照完成）：\n' + renderTaskCard(task.card) : '',
      task.briefSlice ? '项目底稿（与本任务相关）：\n' + task.briefSlice : '',
      (task.steps && task.steps.length) ? '建议步骤（可按实际情况调整）：\n' + task.steps.map((x, i) => (i + 1) + '. ' + x).join('\n') : '',
      '阶段展示：开工时把 steps 定成 4-6 条面向用户可理解的粗粒度阶段（例如“核对现状”“修改实现”“验证结果”“汇报产出”，不要用工具名或单个命令），仅用于任务详情展示，执行过程中不需要上报进度。',
      mergeFix ? ('合并检查失败，需要你先修复再交付：\n' + String(mergeFix.feedback || '').slice(0, 3000) + '\n（这是第 ' + Number(mergeFix.round || 1) + ' 次修复；请对同一插件重新跑 node --check 改动文件和 node --test test/*.test.mjs，全部通过后按固定四行汇报。）') : '',
      instructions ? '补充：' + instructions : '',
      withResumeGuard('')
    ].filter(Boolean).join('\n')
    task.steps = normalizeSteps(task.steps)
    resetStepProgress(task)
    task.executor = { adapter: 'dsh-worker', ref: sessionId }
    if (!Array.isArray(task.skills) || !task.skills.length) { try { task.skills = pickSkillsFor(task, await loadSkillCatalog(), 4) } catch (error) { task.skills = [] } }
    if (task.skills.length && !String(brief).includes('这次请先读并遵循这些 skill')) { /* skill line was computed before fetch; append into instructions path */ }
    addTaskEvent(state, task.id, 'dispatched', { at: Date.now(), sessionId, key: 'dispatched:' + sessionId })
    runningTurns.set(sessionId, { taskId: task.id })
    try {
      const copyNote = copyOnlyUi && !brief.includes(COPY_ONLY_UI_NOTE) ? ('\n' + COPY_ONLY_UI_NOTE) : ''
      const finalBrief = brief + ((task.skills && task.skills.length && !brief.includes('这次请先读并遵循这些 skill')) ? ('\n这次请先读并遵循这些 skill：' + task.skills.join('、')) : '') + copyNote
      await sc.prompt({ requestId: 'pa-' + task.id + '-' + Date.now(), sessionId, mode: 'queue', content: [{ type: 'text', text: finalBrief }] }, new AbortController().signal)
    } catch (error) { runningTurns.delete(sessionId); throw error }
    task.sessionId = sessionId
    await attachSession(sessionId)
    return sessionId
  }

  /** Same-delivery tasks: is any task currently holding the running slot? */
  function activeInDelivery(deliveryKey, exceptId) {
    if (String(deliveryKey || '').startsWith('task:')) return null
    return (state.tasks || []).find(t => t && t.id !== exceptId && t.owner !== 'human' && deliveryKeyOf(t) === deliveryKey && isWorkerRunning(t)) || null
  }
  function queuePositionOf(task) {
    const key = deliveryKeyOf(task)
    if (String(key).startsWith('task:')) return 0
    const waiting = (state.tasks || []).filter(t => t && t.owner !== 'human' && deliveryKeyOf(t) === key && isQueueWaiting(t))
    waiting.sort((a, b) => (Number(a.queuedAt) || Number(a.createdAt) || 0) - (Number(b.queuedAt) || Number(b.createdAt) || 0))
    return waiting.findIndex(x => x.id === task.id) + 1
  }
  /** Entry used by every task-start path: same delivery waits behind a running Worker, other deliveries run immediately. */
  /** Entry used by every task-start path: same delivery waits behind a running Worker, other deliveries run immediately. */
  async function dispatchTask(task, instructions, hooks = {}) {
    if (!task) return { started: false, queued: false }
    if (task.owner === 'human') return { started: false, queued: false }
    const deliveryKey = deliveryKeyOf(task)
    if (String(deliveryKey).startsWith('task:')) {
      task.queuedAt = Number(task.queuedAt) || Date.now()
      return dispatchUnlocked(task, instructions, hooks)
    }
    return withDeliveryLock(deliveryKey, async () => {
      const t = (state.tasks || []).find(x => x.id === task.id) || task
      if (!t.queuedAt) t.queuedAt = Date.now()
      const group = (state.tasks || []).filter(x => x && x.owner !== 'human' && deliveryKeyOf(x) === deliveryKey)
      const active = group.find(x => x.id !== t.id && isWorkerRunning(x))
      const earlier = group.some(x => x.id !== t.id && isQueueWaiting(x) && (Number(x.queuedAt) || Number(x.createdAt) || 0) < (Number(t.queuedAt) || Number(t.createdAt) || 0))
      if (active || earlier) {
        markDeliveryQueued(t, Date.now())
        await mutate(() => {})
        return { started: false, queued: true }
      }
      return dispatchUnlocked(t, instructions, hooks)
    })
  }
  async function dispatchUnlocked(task, instructions, hooks = {}) {
    if (recycleActive || recycleQueue.length || mergeCheckActive || mergeCheckQueue.length || judgeActive || judgeQueue.length) pipelineStats.recycle.overlap++
    pipelineStats.dispatch.started++
    if (!copyMergeReady(task)) {
      markDeliveryQueued(task, Date.now())
      await mutate(() => {})
      return { started: false, queued: true, dependencyQueued: true }
    }
    task.workerState = 'starting'
    try {
      const sid = await spawnWorkerNow(task, instructions, hooks)
      task.workerState = 'running'
      await mutate(() => {})
      return { started: true, queued: false, sessionId: sid }
    } catch (error) {
      task.workerState = 'idle'
      await mutate(() => {}).catch(() => {})
      throw error
    }
  }
  /** Serialize scheduler passes per delivery so a duplicated completion event can never launch the same queued task twice. */
  async function ensureDeliveryScheduler(deliveryKey) {
    if (!deliveryKey || String(deliveryKey).startsWith('task:')) return
    await withDeliveryLock(deliveryKey, async () => {
      await load()
      const group = (state.tasks || []).filter(t => t && t.owner !== 'human' && deliveryKeyOf(t) === deliveryKey)
      if (group.some(t => isWorkerRunning(t))) return
      // 层 3：合并检查 / 判官 / 落库在各自的回收队列里跑，不再占用开工许可。
      const waiting = group.filter(isQueueWaiting).sort((a, b) => (Number(a.queuedAt) || Number(a.createdAt) || 0) - (Number(b.queuedAt) || Number(b.createdAt) || 0) || (Number(a.createdAt) || 0) - (Number(b.createdAt) || 0))
      if (!waiting.length) return
      const next = waiting[0]
      const blocker = group.find(t => t.id !== next.id && blocksDeliveryQueue(t))
      if (blocker) {
        for (const w of waiting) markDeliveryHeld(w, blocker)
        await mutate(() => {})
        return
      }
      if (!isQueuedDeliveryTask(next) || next.queueHeld || next.queueBlockedBy) {
        next.flag = 'wait'; next.flagText = QUEUED_FLAG_TEXT; next.workerState = 'queued'
        next.sub = QUEUED_SUB; next.queueHeld = false; next.queueBlockedBy = ''
      }
      next.flag = 'run'; next.flagText = '运行中'; next.workerState = 'starting'; next.currentActivity = ''; next.error = ''
      next.sub = '同一交付的前一个任务已完成，已自动开始'
      delete next.queuedAt
      await mutate(() => {})
      try {
        await dispatchUnlocked(next, '', {})
      } catch (error) {
        const msg = 'Worker 启动失败：' + (error?.message || String(error)).slice(0, 200)
        await mutate(s => { const t = s.tasks.find(x => x.id === next.id); if (t) { t.flag = 'wait'; t.flagText = '未启动'; t.workerState = 'idle'; t.sub = '派活失败'; t.detail = msg; t.error = msg } })
      }
    })
  }
  /** After boot/restart: keep running tasks as they are; a delivery whose predecessor already finished gets its next queued task started. */
  async function recoverDeliveryQueues() {
    const keys = pendingDeliveryQueues(state)
    for (const key of keys) {
      try { await ensureDeliveryScheduler(key) } catch (error) { logger?.warn?.('delivery queue recover failed: ' + (error?.message || error)) }
    }
  }

  /** Send a follow-up instruction to the worker session that already owns a task. */
  async function followupWorker(task, text, opts) {
    if (!(opts && opts.skipEvent)) addTaskEvent(state, task.id, 'resumed', { at: Date.now(), text: String(text || '').slice(0, 120), key: 'follow:' + Date.now() })
    const sc = ctx.get('sessionController')
    if (!task.sessionId) return dispatchTask(task, text)
    const agent = ctx.get('agents').get(task.sessionId)
    if (!agent) return dispatchTask(task, text)
    if (opts && opts.reviewState) task.review = { ...(task.review || {}), state: opts.reviewState }
    runningTurns.set(task.sessionId, { taskId: task.id })
    task.workerState = 'running'; task.queueHeld = false; task.queueBlockedBy = ''
    task.state = 'doing'; task.flag = 'run'; task.flagText = opts && opts.flagText || '运行中'; task.sub = (opts && opts.sub) || '按你的反馈继续中'; task.error = ''; task.currentActivity = ''; task.progress = []; task.retries = 0; resetStepProgress(task); resetAcceptance(task); task.detail = task.detail || '已把反馈送到 Worker，正在按你的意见修改。'
    await mutate(() => {})
    await sc.prompt({ requestId: 'pa-' + task.id + '-' + Date.now(), sessionId: task.sessionId, mode: 'queue', content: [{ type: 'text', text: String(text) }] }, new AbortController().signal)
    return task.sessionId
  }

  /** 自动重试一次：报错多半是模型或网络临时抖动，让同一个 Worker 接着把任务做完。 */
  async function retryWorker(task) {
    const sc = ctx.get('sessionController')
    const reason = task.error || '上一轮报错'
    const text = withResumeGuard('上一轮执行报错了（' + reason + '）。请从断点接着把这件事做完：已经有部分产出就不要推倒重来。完成后照常简短汇报。')
    task.state = 'doing'; task.flag = 'run'; task.flagText = '重试中'; task.sub = '出错了，正在自动重试一次'
    task.error = ''; task.currentActivity = ''; task.progress = []; task.workerState = 'running'; resetStepProgress(task)
    if (task.sessionId && ctx.get('agents').get(task.sessionId)) {
      runningTurns.set(task.sessionId, { taskId: task.id })
      await mutate(() => {})
      try {
        await sc.prompt({ requestId: 'pa-' + task.id + '-' + Date.now(), sessionId: task.sessionId, mode: 'queue', content: [{ type: 'text', text }] }, new AbortController().signal)
      } catch (error) { runningTurns.delete(task.sessionId); throw error }
      return task.sessionId
    }
    return dispatchTask(task, text)
  }

  /** Clear queue/merge-check bookkeeping when the user restarts a task. */
  function resetDeliveryState(task) {
    if (!task) return task
    delete task.queueHeld; delete task.queueBlockedBy
    task.workerState = 'idle'
    if (task.review && typeof task.review === 'object') {
      task.review = { ...task.review, state: '', fixRounds: 0, mergeCheck: '', batch: [], check: null }
    }
    return task
  }

  /** Last delivered task in the delivery (the one whose merge check ran / runs) and all its reports. */
  /** 交回时的实际 diff：副本观测登记的文件优先，汇报里的「改动文件」兜底；只跑相关测试并按哈希缓存复用。 */
  function gradedCheckInput(task) {
    const key = deliveryKeyOf(task)
    const group = String(key).startsWith('task:') ? [task] : deliveryTasksOf(state, task)
    const done = group.filter(x => isTaskFinishedForDelivery(x) && String(x.review?.state || '') !== 'failed')
    const observed = [...new Set(group.flatMap(x => (x.copyMerge?.observation?.files || []).map(f => String(f.path || ''))))].filter(Boolean)
    const reported = changedFilesForCheck(done.map(x => String(x.report || '')), PLUGIN_DIR)
    const changed = [...new Set([...observed, ...reported])].map(f => relative(PLUGIN_DIR, resolve(PLUGIN_DIR, f))).filter(f => f && !f.startsWith('..') && existsSync(join(PLUGIN_DIR, f))).sort()
    const symbols = [...new Set(group.flatMap(x => x.copyMerge?.observation?.symbols || []))]
    const checkDir = resolve(String(config.gradedCheckPluginDir || PLUGIN_DIR))
    const testFiles = relatedTestFiles(changed, checkDir, symbols)
    return { key, group, changed, symbols, testFiles, cacheKey: gradedCheckCacheKey(checkDir, changed, testFiles) }
  }
  async function runDeliveryMergeCheck(task) {
    const input = gradedCheckInput(task)
    const cache = gradedCheckCache.get(input.cacheKey)
    if ((typeof config.mergeCheckRunner !== 'function' || config.gradedCheckCache === true) && config.gradedCheckCache !== false && cache && Date.now() - cache.at < GRADED_CHECK_CACHE_TTL_MS) {
      pipelineStats.check.hits++
      addTaskEvent(state, task.id, 'graded-check-cache-hit', { at: Date.now(), key: 'graded-check-cache:' + task.id + ':' + input.cacheKey.slice(0, 12), tests: cache.check.tests?.files || 0 })
      return { ...cache.check, deliveryKey: input.key, taskIds: input.group.map(x => x.id), at: Date.now(), cached: true, cacheKey: input.cacheKey.slice(0, 12), note: (cache.check.note || '分级检查通过') + '（哈希缓存命中）' }
    }
    pipelineStats.check.misses++
    const runner = typeof config.mergeCheckRunner === 'function' ? config.mergeCheckRunner : runGradedMergeCheck
    const injected = typeof config.mergeCheckRunner === 'function'
    const check = await Promise.resolve(runner(injected
      ? { pluginDir: PLUGIN_DIR, reports: input.group.map(x => String(x.report || '')).filter(Boolean), enabled: config.deliveryMergeCheck !== false, timeoutMs: config.mergeCheckTimeoutMs }
      : { pluginDir: resolve(String(config.gradedCheckPluginDir || PLUGIN_DIR)), changedFiles: input.changed, testFiles: input.testFiles, enabled: config.deliveryMergeCheck !== false, timeoutMs: config.mergeCheckTimeoutMs }))
    if (check?.ok && (typeof config.mergeCheckRunner !== 'function' || config.gradedCheckCache === true) && config.gradedCheckCache !== false) {
      gradedCheckCache.set(input.cacheKey, { at: Date.now(), check })
      while (gradedCheckCache.size > GRADED_CHECK_CACHE_MAX) gradedCheckCache.delete(gradedCheckCache.keys().next().value)
    }
    return { ...check, deliveryKey: input.key, taskIds: input.group.map(x => x.id), at: Date.now(), cacheKey: input.cacheKey.slice(0, 12) }
  }

  /** After a delivery's last Worker reports completed: check syntax + full tests before the secretary is asked to review. */
  async function runFinishDeliveryCheck(taskId) {
    if (process.env.DSH_PERSONAL_AGENT_MERGE_CHECK_DEPTH && typeof config.mergeCheckRunner !== 'function') return
    const t = state.tasks.find(x => x.id === taskId)
    if (!t || isReviewClosed(t) || mergeCheckRunning.has(taskId)) return
    mergeCheckRunning.add(taskId)
    let check = null
    try {
      check = await runDeliveryMergeCheck(t)
    } catch (error) {
      check = { ok: false, stage: 'internal', note: '合并检查运行出错：' + String(error?.message || error).slice(0, 200), output: String(error?.message || error).slice(0, 2000), durationMs: 0 }
    }
    try {
      const summary = summarizeCheckForNotice(check)
      if (check.ok) {
        await mutate(s => {
          const cur = s.tasks.find(x => x.id === taskId)
          if (!cur) return
          const key = deliveryKeyOf(cur)
          const batch = String(key).startsWith('task:') ? [cur.id] : deliveryTasksOf(s, cur).map(x => x.id)
          cur.review = { ...(cur.review || {}), state: 'pending', checkedAt: Date.now(), batch, check: { ok: true, at: check.at || Date.now(), durationMs: check.durationMs || 0, total: check.tests?.total ?? check.tests?.pass ?? 0, files: check.syntax?.changed?.length || 0, skipped: !!check.skipped, note: check.note || '' }, mergeCheck: summary }
          cur.flag = 'run'; cur.flagText = '秘书复核中'; cur.state = 'doing'; cur.error = ''
          cur.sub = '合并检查通过' + (check.tests?.total ? '（' + check.tests.total + ' 项全过）' : '') + '，等秘书复核'
          cur.detail = cur.detail || 'Worker 已完成这一轮，等秘书复核。'
          delete cur.reviewNoticeKey; delete cur.reviewNotifiedAt
          for (const id of batch) {
            const x = s.tasks.find(z => z.id === id)
            if (!x || x.id === cur.id) continue
            if (x.owner === 'human' || isTaskAccepted(x)) continue
            x.review = { ...(x.review || {}), state: 'batched', batchLead: cur.id, checkedAt: Date.now(), mergeCheck: summary }
            x.flag = 'run'; x.flagText = '随交付复核中'; x.sub = '同一交付最后一个任务已完成并通过合并检查，等秘书合并复核'
          }
          addTaskEvent(s, cur.id, 'merge-check', { at: Date.now(), ok: true, total: check.tests?.total ?? null, durationMs: check.durationMs || 0, key: 'merge-check:' + cur.id + ':' + (cur.finishedAt || Date.now()) })
        })
        void enqueueJudge(taskId).catch(error => logger?.warn?.('review judge queue failed: ' + (error?.message || error)))
        return
      }
      // Check failed: keep the delivery with its last Worker for a bounded number of fixes; never hand the secretary a half-verified delivery.
      let retryTaskId = null
      let escalate = null
      await mutate(s => {
        const cur = s.tasks.find(x => x.id === taskId)
        if (!cur) return
        const rounds = Number(cur.review?.fixRounds || 0)
        const maxFixes = Math.max(0, Number(config.mergeCheckMaxFixes ?? DEFAULT_MAX_FIX_ATTEMPTS))
        cur.review = { ...(cur.review || {}), checkedAt: Date.now(), check: { ok: false, at: check.at || Date.now(), stage: check.stage, durationMs: check.durationMs || 0, failed: check.syntax?.failed || '', note: check.note || '', tests: check.tests || null } }
        if (rounds < maxFixes) {
          retryTaskId = taskId
          cur.review.fixRounds = rounds + 1
          cur.review.state = 'fixing'
          cur.flag = 'run'; cur.flagText = '修复合并检查中'; cur.state = 'doing'; cur.error = ''
          cur.sub = '合并检查未通过（' + (check.note || '失败') + '），回原 Worker 修复第 ' + (rounds + 1) + '/' + maxFixes + ' 次'
          cur.detail = cur.detail || 'Worker 已完成这一轮，合并检查未通过，正在修复。'
          cur.review.mergeCheck = summary
          addTaskEvent(s, cur.id, 'merge-check', { at: Date.now(), ok: false, round: rounds + 1, stage: check.stage, note: check.note || '', key: 'merge-check-fail:' + cur.id + ':' + (cur.finishedAt || Date.now()) + ':' + (rounds + 1) })
          try { addActionLedger(s, { key: 'merge-check-fix:' + cur.id + ':' + (rounds + 1), title: '合并检查未通过，回原 Worker 修复：' + cur.title, source: '交付合并检查', tier: 'inapp', reason: (check.note || '检查失败') + '；不提前交秘书验收，先让原 Worker 修复。' }) } catch {}
        } else {
          escalate = { check, rounds }
          cur.review.state = 'merge-failed'
          cur.flag = 'wait'; cur.flagText = '合并检查失败'; cur.state = 'doing'; cur.workerState = 'idle'
          cur.sub = '合并检查未通过，已修复 ' + rounds + ' 次仍未通过，等你决定'
          cur.error = '合并检查未通过（' + (check.note || '失败') + '）：' + String(check.output || '').slice(-400)
          cur.review.reason = '合并检查修复 ' + rounds + ' 次后仍未通过，已停止自动修复并升级给用户'
          cur.review.mergeCheck = summary
          addTaskEvent(s, cur.id, 'merge-check-gave-up', { at: Date.now(), rounds, note: check.note || '', key: 'merge-check-gave-up:' + cur.id + ':' + (cur.finishedAt || Date.now()) })
          try { addActionLedger(s, { key: 'merge-check-gave-up:' + cur.id, title: '合并检查多次未过，等你决定：' + cur.title, source: '交付合并检查', tier: 'inapp', reason: (check.note || '检查失败') + '；已回原 Worker 修复 ' + rounds + ' 次仍未通过，不再自动重试。', evidence: '检查输出末尾：' + String(check.output || '').slice(-300) }) } catch {}
        }
      })
      if (retryTaskId) {
        const cur = state.tasks.find(x => x.id === retryTaskId)
        if (!cur) return
        const round = Number(cur.review?.fixRounds || 1)
        const feedback = ['合并检查未通过（' + (check.note || '失败') + '）。请直接修复下列问题：', '检查阶段：' + (check.stage === 'syntax' ? '语法检查' : check.stage === 'tests' ? '全量单测' : '配置'), '', String(check.output || '').slice(-2000)].join('\n')
        try {
          const r = await followupWorker(cur, feedback, { skipEvent: true, reviewState: 'running', flagText: '修复合并检查中', sub: '合并检查未通过，正在修复（第 ' + round + ' 次）' })
          await mutate(s => { const x = s.tasks.find(z => z.id === retryTaskId); if (x && x.review) x.review.fixRound = round })
        } catch (error) {
          await mutate(s => { const x = s.tasks.find(z => z.id === retryTaskId); if (x) { x.flag = 'wait'; x.flagText = '合并检查失败'; x.state = 'doing'; x.workerState = 'idle'; x.sub = '合并检查未通过，且回原 Worker 修复失败'; x.error = '修复指令没能送达原 Worker：' + String(error?.message || error).slice(0, 200); x.review = { ...(x.review || {}), state: 'merge-failed' } ; addActionLedger(s, { key: 'merge-check-fix-failed:' + x.id, title: '合并检查修复没能启动：' + x.title, source: '交付合并检查', tier: 'inapp', reason: '回原 Worker 的修复指令发送失败，等你决定。' }) } })
        }
        return
      }
      if (escalate) {
        try {
          const cur = state.tasks.find(x => x.id === taskId)
          const text = ['【内部通知 · 交付合并检查未通过】交付组 ' + deliveryKeyOf(cur) + ' 的任务「' + String(cur.title || '') + '」合并检查修复 ' + escalate.rounds + ' 次后仍未通过，已升级给用户决定，暂不进入验收。', '检查阶段：' + (escalate.check.stage || ''), '说明：' + (escalate.check.note || ''), '检查输出末尾：\n' + String(escalate.check.output || '').slice(-1200), '可以看任务详情后让 Worker 继续修复、建决策卡让用户定，或调整范围后重试。'].join('\n')
          const escalationKey = 'merge-failed:' + cur.id + ':' + (cur.finishedAt || Date.now())
          const route = classifyPresentationEvent({ kind: 'event', reviewState: 'merge-failed', key: escalationKey, taskId: cur.id })
          await recordInternalNotice({ key: escalationKey, title: '交付合并检查多次未通过，已升级给用户：' + String(cur.title || '').slice(0, 40), source: '交付合并检查', presentationTier: route.tier, reason: text.slice(0, 400), evidence: '依据：检查输出末尾 ' + String(escalate.check.output || '').slice(-160), taskId: cur.id })
          await mutate(s => {
            const t = s.tasks.find(x => x.id === cur.id)
            if (!t) return
            const existing = findPresentationDecisionCard(s, { dedupeKey: escalationKey, taskId: cur.id })
            if (existing) { t.review = { ...(t.review || {}), state: 'merge-failed', decisionCardId: existing.id }; return }
            const card = createHumanTask(s, { id: 'h-merge-' + randomUUID().slice(0, 8), presentationTier: route.tier, kind: route.kind, title: '合并检查多次未过，等你决定：' + String(t.title || '').slice(0, 40), reason: String(t.error || '合并检查修复多轮仍未通过').slice(0, 400), detail: '检查输出末尾：' + String(escalate.check.output || '').slice(-500), sub: '等你处理', parentTaskId: cur.id, sourceAdapter: 'merge-check', sourceRef: escalationKey, options: ['再看一次', '先放着'] })
            t.review = { ...(t.review || {}), state: 'merge-failed', decisionCardId: card.id }
            t.flagText = '合并检查失败'; t.sub = '合并检查未通过，已修复 ' + escalate.rounds + ' 次仍未通过，等你决定'
          })
        } catch (error) { logger?.warn?.('merge-failed escalation failed: ' + (error?.message || error)) }
      }
    } finally {
      mergeCheckRunning.delete(taskId)
    }
  }

  const mergeCheckQueue = []
  const mergeCheckQueued = new Set()
  let mergeCheckActive = false
  let mergeCheckPumping = false
  async function recordMergeCheckDrop(taskId, reason, at = Date.now()) {
    const label = reason === 'full' ? '合并检查队列已满' : '合并检查排队超时'
    await mutate(s => {
      const t = s.tasks.find(x => x.id === taskId)
      if (!t) return
      t.sub = label + '，未执行全量单测，等重新触发或用户决定'
      t.error = label + '（' + (reason === 'full' ? '同时等待的检查过多' : '等待时间过长') + '），已留痕'
      addTaskEvent(s, taskId, 'merge-check-queue-dropped', { at, reason, key: 'merge-check-queue-dropped:' + taskId + ':' + reason + ':' + (t.finishedAt || at) })
      try { addActionLedger(s, { key: 'merge-check-queue-dropped:' + taskId + ':' + reason, title: label + '，等你决定：' + String(t.title || '').slice(0, 40), source: '交付合并检查', tier: 'inapp', reason: t.error + '；不提前交秘书验收。' }) } catch {}
    })
  }
  async function pumpMergeCheckQueue() {
    if (mergeCheckPumping) return
    mergeCheckPumping = true
    try {
      for (;;) {
        if (mergeCheckActive || !mergeCheckQueue.length) return
        const timeout = Math.max(1000, Number(config.mergeCheckQueueTimeoutMs) || 10 * 60 * 1000)
        const now = Date.now()
        const expired = mergeCheckQueue.find(x => now - x.enqueuedAt >= timeout)
        if (expired) {
          mergeCheckQueue.splice(mergeCheckQueue.indexOf(expired), 1)
          mergeCheckQueued.delete(expired.taskId)
          await recordMergeCheckDrop(expired.taskId, 'timeout', now)
          continue
        }
        const next = mergeCheckQueue.shift()
        mergeCheckQueued.delete(next.taskId)
        mergeCheckActive = true
        try { await runFinishDeliveryCheck(next.taskId) } catch (error) { logger?.warn?.('queued merge check failed: ' + (error?.message || error)) }
        finally { mergeCheckActive = false }
      }
    } finally { mergeCheckPumping = false }
  }
  /** 只读诊断：执行/回收/检查/判官四个队列的当前状态与重叠、缓存计数。 */
  function pipelineSnapshot() {
    return {
      layer: 3, gradedCache: true, fullSuiteOnlyInClosingWindow: true,
      queues: { recycle: queueKeysOf('recycle'), check: queueKeysOf('check'), judge: queueKeysOf('judge') },
      running: { recycle: recycleActive, check: mergeCheckActive, judge: judgeActive },
      stats: JSON.parse(JSON.stringify(pipelineStats)),
      cacheEntries: gradedCheckCache.size,
    }
  }
  /** 回收队列：副本 diff 观测 / rebase 合并 / 呈现落库；与执行队列完全独立，不占开工许可。 */
  async function pumpRecycleQueue() {
    if (recyclePumping) return
    recyclePumping = true
    try {
      for (;;) {
        if (recycleActive || !recycleQueue.length) return
        const next = recycleQueue.shift()
        recycleQueued.delete(next.taskId + ':' + next.kind)
        recycleActive = true
        try {
          const cur = state.tasks.find(x => x.id === next.taskId)
          if (cur && next.kind === 'copy-merge') { if (cur.copyMerge?.copyDir) await deliverCopyMergeWork(cur) }
          if (next.kind === 'check') void enqueueMergeCheck(next.taskId).catch(error => logger?.warn?.('recycle check enqueue failed: ' + (error?.message || error)))
        } catch (error) { logger?.warn?.('recycle queue failed: ' + (error?.message || error)) }
        finally { recycleActive = false; pipelineStats.recycle.done++ }
      }
    } finally { recyclePumping = false }
  }
  async function enqueueRecycle(taskId, kind) {
    if (recycleQueued.has(taskId + ':' + kind)) return
    recycleQueued.add(taskId + ':' + kind)
    recycleQueue.push({ taskId, kind, enqueuedAt: Date.now() })
    pipelineStats.recycle.enqueued++
    await pumpRecycleQueue()
  }
  /** 判官队列：无状态调用持续跑，与开工许可、合并检查和落库互不阻塞；同任务由 reviewNotifying 幂等保护。 */
  async function pumpJudgeQueue() {
    for (;;) {
      if (judgeActive >= JUDGE_QUEUE_CONCURRENCY || !judgeQueue.length) return
      const next = judgeQueue.shift()
      judgeQueued.delete(next.taskId)
      judgeActive++
      void runEventDrivenReview(next.taskId)
        .catch(error => logger?.warn?.('queued review judge failed: ' + (error?.message || error)))
        .finally(() => { judgeActive--; pipelineStats.judge.done++; void pumpJudgeQueue() })
    }
  }
  async function enqueueJudge(taskId) {
    if (judgeQueued.has(taskId)) return
    judgeQueued.add(taskId)
    judgeQueue.push({ taskId })
    pipelineStats.judge.enqueued++
    await pumpJudgeQueue()
  }
  /** Global single-flight: only one graded syntax check + related tests at a time, with bounded queue and visible drops. */
  async function enqueueMergeCheck(taskId) {
    if (process.env.DSH_PERSONAL_AGENT_MERGE_CHECK_DEPTH && typeof config.mergeCheckRunner !== 'function') return
    if (mergeCheckRunning.has(taskId) || mergeCheckQueued.has(taskId)) return
    const max = Math.max(1, Number(config.mergeCheckQueueMax) || 8)
    if (mergeCheckQueue.length >= max) { await recordMergeCheckDrop(taskId, 'full'); return }
    mergeCheckQueue.push({ taskId, enqueuedAt: Date.now() })
    mergeCheckQueued.add(taskId)
    await pumpMergeCheckQueue()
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

  // ── Worker 提问：逐级上报，只有需要用户拍板才进用户视线 ──
  // 执行性问题（缺文件/token/接口怎么调）或用户已表达过偏好/既定规则的，秘书直接回 Worker，
  // 不出卡、不写 decisions、不唤醒前台；只有目标/口径要变、需用户拍板、秘书判断不了且会影响做法，
  // 才用既有 createHumanTask 出一张「等你处理」决策卡，卡面写清秘书建议、答不了的原因与截止时间。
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
    let taskContext = ''
    try {
      const t = (await load()).tasks.find(x => x.id === taskId)
      if (t) taskContext = [t.title && '任务：' + t.title, t.goal && '目标：' + t.goal, t.detail && '说明：' + String(t.detail).slice(0, 600), t.plan && '方案：' + String(t.plan).slice(0, 600), t.card && '任务卡：' + renderTaskCard(t.card), t.briefSlice && '项目口径：' + String(t.briefSlice).slice(0, 600), (t.conversationDecisions || []).length && '会话决定：' + t.conversationDecisions.slice(-3).map(d => String(d.text || '').slice(0, 200)).join('；')].filter(Boolean).join('\n').slice(0, 2400)
    } catch {}
    let judgment = null
    try {
      const sys = '你是用户私人秘书的判断器，负责逐级上报判断。一个执行 Worker 在做事时调用 ask_user_question 提问，只根据下面给出的任务卡、项目口径和用户记忆判断，不要编造用户没说过的偏好。\n1) 执行性问题（缺文件、路径、token、接口怎么调、命令参数、工具用法等），或用户已明确表达过偏好/规则，答案能从给出的材料里确定，就 answerable=true、kind 填 executive 或 preference，并给出 answers 让 Worker 继续。\n2) 只有目标/口径要变、需用户拍板、秘书判断不了且会影响做法，才 answerable=false、kind 填 user-decision，并给出 checked（秘书已查过什么）、reason（为什么秘书答不了）、recommend（建议选哪个选项文字）、deadline（什么时候要定）。\n回答必须是 JSON：{"answerable":true|false,"kind":"executive|preference|user-decision","answers":[{"id":"问题id","selected":["选项label"],"custom":"可选补充"}],"why":"一句话理由","checked":"已查过的材料","reason":"答不了的原因","recommend":"建议的选项label","deadline":"截止时间"}。selected 里的每个 label 必须和问题给出的选项文字完全一致，每个问题都要有对应 answers 项；有选项但都不合适就 answerable=false。answerable=false 时不要给 answers。'
      const block = ['【Worker 的问题】', lines, '【任务卡 / 项目口径（只读）】', taskContext || '（无）'].concat(ovContext ? ['【OpenViking 里用户表达过的相关偏好（只读）】', ovContext] : []).concat(['【问题原文 JSON】', JSON.stringify(questions)]).join('\n')
      const raw = await callModel([{ role: 'user', text: block }], sys, undefined, { noTools: true, maxTokens: 1200 })
      const parsed = extractJson(raw)
      if (parsed && parsed.answerable === false) judgment = { escort: parsed }
      else if (parsed && parsed.answerable === true && Array.isArray(parsed.answers)) {
        const answers = questions.map(q => {
          const a = parsed.answers.find(x => String(x && x.id) === q.id) || {}
          const labels = q.options.map(o => o.label)
          const selected = (Array.isArray(a.selected) ? a.selected.map(String) : []).filter(l => labels.includes(l))
          const custom = a.custom ? String(a.custom).slice(0, 300) : ''
          return { id: q.id, selected, ...(custom ? { custom } : {}) }
        })
        if (answers.every(a => a.selected.length || a.custom)) judgment = { answers, kind: String(parsed.kind || 'executive').slice(0, 40), why: String(parsed.why || '').slice(0, 200) }
      }
    } catch {}
    if (judgment && judgment.answers) {
      const answers = judgment.answers
      await mutate(s => { const t = s.tasks.find(x => x.id === taskId); if (t) { t.autoAnswers = (t.autoAnswers || []).concat([{ at: Date.now(), question: lines.slice(0, 300), answers, kind: judgment.kind, why: judgment.why }]); t.sub = judgment.kind === 'executive' ? '秘书直接回了一个执行性问题' : '秘书按你的偏好代答了一个问题' } })
      return { answers }
    }
    // 需要用户拍板：挂成决策/审批卡，任务停下等回复
    const escort = judgment && judgment.escort || {}
    const checked = String(escort.checked || '任务卡、项目口径与用户记忆').slice(0, 180)
    const whyNot = String(escort.reason || escort.why || '这会改目标或口径，需要你拍板。').slice(0, 160)
    const deadline = String(escort.deadline || '尽快').slice(0, 40)
    const opts = (questions[0].options.length ? questions[0].options : [{ label: '你来定', value: 'custom' }]).map((o, i) => ({ label: o.label, value: 'opt' + i }))
    const recommend = (opts.find(o => o.label === String(escort.recommend || '')) || opts[0]).value
    const advice = (opts.find(o => o.value === recommend) || opts[0]).label
    const reason = ('秘书已查：' + checked + '；为什么答不了：' + whyNot).slice(0, 400)
    const detail = ('秘书建议：' + advice + '（默认选项）；截止时间：' + deadline + '。\n' + questions.map(q => q.question).join('；')).slice(0, 600)
    await mutate(async s => {
      const t = s.tasks.find(x => x.id === taskId)
      if (!t) return
      const first = questions[0]
      const id = 'd' + Date.now() + Math.floor(Math.random() * 1000)
      s.decisions.push({ id, title: first.question.slice(0, 80), desc: (questions.map(q => q.question).join('；') + '；截止时间：' + deadline).slice(0, 200), options: opts, recommend, reason, deadline, onNoReply: '先停着，不擅自替 Worker 选。', reminded: 0, maxRemind: 0, category: 'Worker 提问', scope: 'Worker 提问', status: 'open', answer: null, taskId, waitingKind: 'answer', from: '任务「' + t.title + '」的 Worker 提问', workerQuestions: questions, savedCallId: request.callId || '' })
      if (!s.tasks.some(h => h.owner === 'human' && h.parentTaskId === taskId && h.status === 'open' && h.sourceRef === id)) { const human = createHumanTask(s, { title: first.question.slice(0, 80), kind: 'decision', parentTaskId: taskId, sub: '等你处理', detail, reason, options: opts, recommend, deadline, sourceRef: id, sourceAdapter: 'dsh-worker-question' }); human.sourceRef = id; human.decisionId = id }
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
      if (!sid) return
      reminderTracker.onEvent(sid, event)
      if (event.type === 'turn/end' && runningTurns.get(sid)?.finishedTurnKey) return
      if (!runningTurns.has(sid) && (event.type === 'turn/start' || event.type === 'tool/call' || event.type === 'turn/end')) {
        const owned = (state.tasks || []).find(t => t.sessionId === sid && t.state === 'doing' && t.flag === 'run')
        if (owned) runningTurns.set(sid, { taskId: owned.id })
        else if (event.type === 'turn/start') {
          // After a hot reload the in-memory map is gone: re-attach an already-delivered task whose Worker is being sent a fix/retry prompt.
          const fixing = (state.tasks || []).find(t => t.sessionId === sid && t.state === 'doing' && ['fixing', 'running'].includes(String(t.review?.state || '')) && (t.workerState === 'running' || t.flagText === '修复合并检查中' || t.flagText === '重试中'))
          if (fixing) runningTurns.set(sid, { taskId: fixing.id })
        }
      }
      if (!runningTurns.has(sid)) return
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
        const owned = runningTurns.get(sid)
        if (!owned) return
        const { taskId } = owned
        const reason = event.data?.reason || { kind: 'completed' }
        const kind = reason.kind || 'completed'
        // A Worker interrupted by a restart or a plugin hot reload may already
        // be resumed by restart-button. Do not mark its task 中断了 and do not
        // dispatch a duplicate Worker.
        const infrastructure = isInfrastructureTurnEnd(reason)
        const checkResuming = async () => {
          if (kind === 'completed') return false
          try {
            const agent = ctx.get('agents')?.get?.(sid)
            if (infrastructure && config.autoContinueInfrastructure !== false) {
              // turn/end fires while the ending driver still reports running;
              // wait until it is idle before treating `running` as a resumed turn.
              let sawIdle = false
              const deadline = Date.now() + 5000
              while (Date.now() < deadline) {
                const current = ctx.get('agents')?.get?.(sid)
                if (!current) return false
                if (current.status !== 'running') sawIdle = true
                else if (sawIdle) return true
                const pending = current.inbox?.nextTurn?.some?.(m => m && m.source && (m.source.kind === 'restart-resume' || m.source.kind === 'user') && String(m.source.rpcId || '').includes('pa-auto-continue-'))
                if (pending) return true
                const tail = current.session?.ownEvents?.()?.slice?.(-12) ?? []
                const marker = [...tail].reverse().find(e => e && (e.type === 'turn/end' || e.type === 'turn/start'))
                if (sawIdle && marker?.type === 'turn/end') {
                  const last = marker.data?.reason
                  if (last?.kind === 'completed' || last?.kind === 'max-tokens') return false
                }
                await new Promise(resolve => setTimeout(resolve, 150))
              }
              return false
            }
            const report = await readRecoveryReport()
            const entry = isFreshRecoveryReport(report, bootAt) ? recoveryEntryFor(report, sid) : null
            if (!isResumedEntry(entry)) return false
            const queued = !!(agent && agent.inbox && Array.isArray(agent.inbox.nextTurn) && agent.inbox.nextTurn.some(m => m && m.source && m.source.kind === 'restart-resume'))
            return queued || !!(agent && agent.status === 'running')
          } catch { return false }
        }
        checkResuming().then((resuming) => {
          if (resuming) {
            runningTurns.set(sid, { taskId })
            mutate(s => { const t = s.tasks.find(x => x.id === taskId); if (t) { t.state = 'doing'; t.flag = 'run'; t.flagText = '运行中'; t.sub = restartResumeLabel(t) || '重启后续跑中'; t.workerState = 'running'; t.error = '' } }).catch(() => {})
            return
          }
          finishTurn(sid, taskId, kind, reason, event)
        }).catch(() => {})
        return
      }
    })
    const finishTurn = (sid, taskId, kind, reason, event) => {
      {
        const turnKey = event && event.seq !== undefined ? 'seq:' + event.seq : (event && event.data && event.data.turn !== undefined ? 'turn:' + event.data.turn : '')
        if (kind === 'completed' && turnKey) runningTurns.set(sid, { taskId, finishedTurnKey: turnKey })
        else runningTurns.delete(sid)
        const pendingBox = pendingAsks.get(taskId); if (pendingBox) { pendingAsks.delete(taskId); try { pendingBox.reject(Object.assign(new Error('worker turn ended before answer'), { code: 'ASK_ABORTED' })) } catch {} }
        const already = (state.tasks || []).find(x => x.id === taskId)
        if (kind === 'completed' && turnKey && (finishedTurns.get(sid) === turnKey || (already && already.review?.turnKey === turnKey))) return
        if (kind === 'completed' && turnKey) finishedTurns.set(sid, turnKey)
        let duplicateTurn = false
        let retryTaskId = ''
        mutate(async (s) => {
          const t = s.tasks.find(x => x.id === taskId)
          if (!t || isReviewClosed(t)) return
          if (kind === 'completed' && turnKey && t.review?.turnKey === turnKey) { duplicateTurn = true; return }
          const report = await readWorkerReport(sid)
          if (kind === 'completed' && turnKey) t.review = { ...(t.review || {}), turnKey }
          if (report) t.report = keepReportTail(report, 12000)
          t.workerState = 'idle'
          t.finishedAt = Date.now()
          t.currentActivity = ''
          if (kind === 'completed') finishStepProgress(t)
          t.sub = kind === 'completed' ? '做完了，等你验收' : t.sub
          let why = ''
          if (kind === 'completed') {
            const parsed = parseWorkerReport(report || '')
            t.review = { ...(t.review || {}), conclusion: parsed.conclusion.slice(0, 300), files: parsed.files.slice(0, 300), suggestedDecisions: parsed.newDecisions.map(x => x.slice(0, 120)), suggestedQuestions: parsed.newQuestions.map(x => x.slice(0, 120)), requirementChecks: parsed.requirementChecks.slice(0, 20), inScopeChanges: parsed.inScopeChanges, incidentalFixes: parsed.incidentalFixes }
            if (parsed.newQuestions.length) {
              addTaskEvent(s, t.id, 'worker-new-problems', { key: 'new-problems:' + t.id + ':' + t.finishedAt, at: t.finishedAt, texts: parsed.newQuestions.map(x => x.slice(0, 120)) })
              addActionLedger(s, { key: 'brief-questions:' + t.id + ':' + t.finishedAt, title: 'Worker 带回了新问题：' + t.title, source: 'Worker 汇报', tier: 'inapp', reason: '新问题已进任务记录与回收段复核材料，由秘书按最终有效口径决策；不写进项目底稿待定。' })
            }
            t.sub = '合并检查后由秘书复核判定'
            t.flag = 'run'; t.flagText = '秘书待复核'; t.state = 'doing'
            t.detail = t.detail || 'Worker 已完成这一轮，等秘书复核。'
            t.error = ''
            const rid = reviewIdOf(t)
            const prevFixRounds = (String(t.review?.state || '') === 'running' || t.review?.fixRounds > 0) && Number(t.review?.fixRound || 0) > 0 ? Number(t.review.fixRound) : Number(t.review?.fixRounds || 0)
            t.review = { ...(t.review || {}), id: rid, state: 'checking', startedAt: Date.now(), notifiedAt: 0, ...(turnKey ? { turnKey } : {}) }
            t.review.fixRounds = prevFixRounds
            t.review.mergeCheck = ''
            t.review.batch = []
            t.review.check = null
            t.flag = 'run'; t.flagText = '交付合并检查中'; t.sub = '交付已全部完成，正在跑合并检查（语法 + 全量单测）…'
            delete t.reviewNoticeKey; delete t.reviewNotifiedAt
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
            if (kind === 'completed') addActionLedger(s, { key: 'done:' + t.id + ':' + t.finishedAt, title: '做完了：' + t.title, source: 'Worker 汇报', tier: 'inapp', reason: '任务完成，先由秘书复核；拿不准或复核失败再放进「待你验收」。' })
            else addActionLedger(s, { key: 'stuck:' + t.id + ':' + t.finishedAt, title: '卡住了：' + t.title, source: 'Worker 汇报', tier: 'inapp', reason: 'Worker 没能正常做完（' + t.flagText + '：' + why + '）；已放进状态屏「卡住了」，等你决定要不要重新执行。' })
          } catch {}
        }).then(async () => {
          if (duplicateTurn) return
          if (!retryTaskId) {
            if (kind === 'completed') {
              const cur = state.tasks.find(x => x.id === taskId)
              if (cur) {
                if (deliveryGroupDelivered(state, cur)) {
                  // 同任务内部顺序：先交回，再合并落库（回收队列），再分级检查，再判官，最后生效。
                  void enqueueRecycle(taskId, 'copy-merge').catch(error => logger?.warn?.('copy merge recycle failed: ' + (error?.message || error)))
                  void enqueueRecycle(taskId, 'check').catch(error => logger?.warn?.('delivery merge check recycle failed: ' + (error?.message || error)))
                } else {
                  const waiting = deliveryTasksOf(state, cur).filter(isQueueWaiting)
                  if (waiting.length) {
                    await mutate(s => { const x = s.tasks.find(z => z.id === taskId); if (x) { x.review = { ...(x.review || {}), state: 'delivered' }; x.flag = 'run'; x.flagText = '等交付队列'; x.sub = '这一步已完成，等同一交付的后续任务做完再统一复核'; x.detail = x.detail || 'Worker 已完成这一轮，待整个交付完成后合并复核。' } })
                  } else {
                    await mutate(s => { const x = s.tasks.find(z => z.id === taskId); if (x) { x.review = { ...(x.review || {}), state: 'skipped' }; x.flag = 'done'; x.flagText = '待验收'; x.sub = '同一交付还有任务未完成或异常，先交回本任务' } })
                  }
                  try { await ensureDeliveryScheduler(deliveryKeyOf(cur)) } catch (error) { logger?.warn?.('delivery scheduler failed: ' + (error?.message || error)) }
                }
              }
            } else {
              const cur = state.tasks.find(x => x.id === taskId)
              if (cur) {
                try { await ensureDeliveryScheduler(deliveryKeyOf(cur)) } catch (error) { logger?.warn?.('delivery scheduler after failure failed: ' + (error?.message || error)) }
              }
            }
            return
          }
          const t = state.tasks.find(x => x.id === retryTaskId)
          if (!t) return
          retryWorker(t).catch((error) => {
            const msg = '重试没能启动：' + String(error?.message || error).slice(0, 160)
            mutate(x => { const y = x.tasks.find(z => z.id === retryTaskId); if (y) { y.flag = 'wait'; y.flagText = '未启动'; y.sub = msg; y.error = msg; y.detail = y.detail || msg } }).catch(() => {})
            ensureDeliveryScheduler(deliveryKeyOf(t)).catch(() => {})
          })
        }).catch(() => {})
      }
    }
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
    try { await dispatchTask(task, input.instructions || '') } catch (error) {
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
      try { await dispatchTask(task, approvalBrief(a)) } catch (error) {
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
      try { if (w.kind === 'followup') await followupWorker(w.task, w.text); else await dispatchTask(w.task, w.instructions || '') } catch (error) {
        await mutate(s => { const t = s.tasks.find(x => x.id === w.task.id); if (t) { t.flag = 'wait'; t.flagText = '未启动'; t.sub = '派活失败'; t.detail = 'Worker 启动失败：' + (error?.message || String(error)).slice(0, 160); t.error = t.detail } })
      }
    }
  }


  /** 「下一步」已由任务账状态屏承接：不再从底稿下一步建任务。 */
  async function startStreamNext(streamId) { return null }

  async function applyModelResult(result, message) {
    const applied = { tasks: [], decisions: [], approvals: [], handled: [], memories: [] }
    if (!result || typeof result !== 'object') return applied
    if (Array.isArray(result.tasks)) {
      const batch = result.tasks.slice(0, 3).filter(item => item && item.title)
      const batchDeliveryId = batch.length > 1 ? ('d' + Date.now() + Math.floor(Math.random() * 1000)) : ''
      for (const item of batch) {
        const id = 't' + Date.now() + Math.floor(Math.random() * 1000)
        const task = { id, title: String(item.title).slice(0, 80), state: 'doing', flag: 'run', flagText: '运行中', sub: '已派给 Worker，刚启动', detail: String(item.detail || '已收到，正在处理。').slice(0, 400), evidence: '来源：你的对话', createdAt: Date.now(), workerState: 'running', goal: String(item.goal || item.title || '').slice(0, 200), steps: Array.isArray(item.steps) ? item.steps.slice(0, 8).map(x => String(x).slice(0, 120)) : [] }
        if (batchDeliveryId) task.deliveryId = String(item.deliveryId || batchDeliveryId).slice(0, 120)
        else if (item.deliveryId) task.deliveryId = String(item.deliveryId).slice(0, 120)
        const pkey = String(item.projectId || item.streamId || item.stream || '').trim(); if (pkey) { const st = (state.streams || []).find(x => x.id === pkey || x.title === pkey); if (st) task.streamId = st.id }
        state.tasks.push(task)
        applied.tasks.push(item.title)
        try { await dispatchTask(task, '') } catch (error) { task.flag = 'wait'; task.flagText = '未启动'; task.sub = '派活失败'; task.detail = 'Worker 启动失败：' + (error?.message || String(error)).slice(0, 200); task.error = task.detail }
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
    const statusAsk = focusAsk || trimmed.length <= 24 && (/^(现在|目前)?(任务|事情|整体|都)?(进展|进度)(怎么样|如何|到哪了|到哪一步了)?[？?]?$/.test(trimmed) || /^(现在)?在(干嘛|干什么|做什么)[？?]?$/.test(trimmed) || /^(任务|事情)?怎么样了[？?]?$/.test(trimmed) || /^(那件事|这件事|刚才那件)(怎么样|怎么样了|结果如何|啥结果|什么结果)[？?]?$/.test(trimmed))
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
      const meta = { source: 'model', provider: stats.provider || '', model: stats.model || '', effort: stats.effort || '', modelSource: stats.modelSource || '', ms: stats.ms || 0, retried: usedRetry }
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
  const HANDBOOK_URI = OV_USER + '/preferences/default/人生搭子秘书工作手册.md'
  let handbookMemo = { text: '', at: 0, ok: false }
  async function readHandbook() {
    const now = Date.now()
    if (handbookMemo.ok && now - handbookMemo.at < 10000) return handbookMemo.text
    if (!handbookMemo.ok && handbookMemo.at && now - handbookMemo.at < 30000) return handbookMemo.text
    try { const text = await ovRead(HANDBOOK_URI, 12000); handbookMemo = { text: text && text.trim() ? text.trim() : '', at: now, ok: true }; return handbookMemo.text } catch { handbookMemo = { text: '', at: now, ok: false }; return '' }
  }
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
  async function ovRead(uri, max = 6000) {
    if (!String(uri || '').startsWith(OV_USER + '/')) throw Object.assign(new Error('只能读用户记忆目录'), { status: 400 })
    const body = await ovGet('/api/v1/content/read?uri=' + encodeURIComponent(uri) + '&raw=true')
    return String(typeof body.result === 'string' ? body.result : (body.result && (body.result.content || body.result.text)) || '').slice(0, max)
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
    parts.push('并行提效实测结论：' + RETRO_SPEED_FACTS)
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
      const window = buildRetroWindowContext(task, { ...state, pipelineStats })
      const prompt = buildRetroPrompt(task, { known: await collectKnownContext(), workerSummary: task.report || '', window })
      logger?.info?.('retro window: task=' + taskId + ' chars=' + window.length + ' hasSection=' + prompt.user.includes('【同一时间窗里还在发生什么】'))
      const options = { maxTokens: 2200, noTools: true, reasoningEffort: 'off' }
      let text = ''
      let attempt = 1
      let offUnsupported = false
      try { text = await callModel([{ role: 'user', text: prompt.user }], prompt.system, undefined, options) }
      catch (error) {
        offUnsupported = /UNSUPPORTED_REASONING_EFFORT/.test(String(error?.message || error))
        logger?.warn?.('retro attempt 1 failed: ' + (error?.message || error))
        if (!offUnsupported) throw error
      }
      const needsRetry = (value) => typeof value !== 'string' || !value.trim() || !!parseRetro(value)?.error
      if (offUnsupported || needsRetry(text)) {
        logger?.warn?.('retro retry: ' + (offUnsupported ? 'off unsupported by model catalog; inherit worker effort with larger maxTokens' : 'empty or unparsable text on attempt 1') + '; prompt chars=' + prompt.user.length)
        const retry = withRetroRetryReminder(prompt)
        const retryOptions = { ...options, maxTokens: 12000 }
        if (offUnsupported) delete retryOptions.reasoningEffort
        text = await callModel([{ role: 'user', text: retry.user }], retry.system, undefined, retryOptions)
        attempt = 2
      }
      rawText = String(text || '').slice(0, 1200)
      if (typeof text !== 'string' || !text.trim()) { logger?.warn?.('retro empty text after retry; prompt chars=' + prompt.user.length) } else { try { const probe = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)); logger?.info?.('retro raw parsed keys=' + Object.keys(probe).join(',') + ' attempt=' + attempt) } catch (e) { logger?.warn?.('retro text not json: ' + text.slice(0, 160)) } }
      parsed = parseRetro(text) || { findings: [], none: true }; if (!Array.isArray(parsed.findings)) parsed.findings = []
      // 过滤掉用户已明确驳回的维度，避免重复提同一类
      parsed.findings = (parsed.findings || []).filter(f => !shouldSkipSuggestion(state, f.dimension))
      if (!parsed.findings.length) parsed.none = true
    } catch (error) { logger?.warn?.('retro model failed: ' + (error?.message || error)); parsed = { findings: [], none: true, error: error?.message || String(error) } }
    if (parsed.error === 'bad_output') logger?.warn?.('retro bad_output after retry; task=' + taskId + ' rawChars=' + rawText.length)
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
  const retroBackfillRunning = new Set()
  /** 幂等补跑一件：在跑中或已经成功复盘过的任务直接跳过；只补无复盘与 bad_output 的存量。 */
  async function backfillRetrospective(taskId) {
    if (retroBackfillRunning.has(taskId)) return { id: taskId, skipped: 'running' }
    retroBackfillRunning.add(taskId)
    try {
      await load()
      const t = state.tasks.find(x => x.id === taskId)
      if (!t || (t.retro && String(t.retro.error || '') !== 'bad_output')) return { id: taskId, skipped: 'already-done' }
      const outcome = await runRetrospective(taskId, !!t.retro)
      await load()
      const after = state.tasks.find(x => x.id === taskId)
      return { id: taskId, ran: !!outcome, rawChars: String(after?.retro?.raw || '').length, error: String(after?.retro?.error || ''), findings: (after?.retro?.findings || []).length, none: !!after?.retro?.none }
    } catch (error) { logger?.warn?.('retro backfill failed: ' + (error?.message || error)); return { id: taskId, error: error?.message || String(error) } }
    finally { retroBackfillRunning.delete(taskId) }
  }
  /** 秘书批量触发：按候选与限流预算顺序补跑，候选判定可重入，不唤醒前台聊天。 */
  async function runRetroBackfill(options = {}) {
    await load()
    const ids = selectRetroBackfill(state, { ids: options.ids, limit: options.limit ?? 2 })
    const results = []
    for (const id of ids) {
      results.push(await backfillRetrospective(id))
      const pause = Math.max(0, Math.min(5000, Number(options.intervalMs) || 500))
      if (pause) await new Promise(resolve => setTimeout(resolve, pause))
    }
    await load()
    const next = selectRetroBackfill(state, { limit: 1 })
    return { ok: true, budget: ids.length, ids, results, nextId: next[0] || '', remaining: selectRetroBackfill(state, { limit: 50 }).length }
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
    '1. 理解先于回答：先抓准用户真正要的结果；有歧义时先用一句话给出你的理解，并对照底稿复述上一轮已定结论，和底稿或前文冲突先指出来。一次只推进一个点，结论不明就先问清，问时带你的建议和默认选项。被追问时先回溯已有结论，不另起炉灶。',
    '2. 能自己判断的小事直接办；只有必须用户才能定的事才用 task_create 建派给用户的任务（owner=human，kind=decision 或 suggestion），附建议、选项和最晚时间。',
    '3. 先分辨提问、派活还是下指令。提问（“这是什么”“有必要吗”“当初为什么这样设计”）只读查清现状和设计意图，再正面回答并给“我建议保留或删掉”及理由，不建任务。派活（“帮我改一下”“优化一下”）先讨论定方案再建任务；明确指令（“删掉记忆 tab”“按这个改”）直接建任务。',
    '4. 只有用户明确答复才算同意；没有结论就继续讨论，一次只问最关键的未知，问之前先给建议和选项。讨论中不改代码、不派任务；用户说“就这么办”后，才把结论写进 task_create 的 detail 派给 Worker。不要自己声称改好了代码；完成的工作由 Worker 汇报。',
    '5. 任务和状态用 task_list 查；验收用 task_accept，回答派给你的任务用 task_answer，留意事项用 focus_add，项目卡（项目底稿）用 brief_get / brief_save，任务归属用 task_set_project，速记本用 note_add / note_list（记的是暂存原话，不建任务、不派活；用户让你办时再用任务工具推进）。项目卡只写当前有效的事实：目标一句、已定结论（每条带来源 id/key、可替换/删除）与相关链接；已停用「待定问题 / 下一步」两栏，方向或口径变更走会话决定挂任务，「下一步」由任务账状态屏承接。写完一份新结论就替换旧结论，不追加演进过程；超过条数/字数预算（约 6000 字）时整理压缩——删去过时条目、归并重复，仍装不下就建议拆分成两个项目而不是继续堆。任务验收通过后系统会自动把结论和改动文件沉淀进项目卡，不用重复抄写；Worker 新问题逐级上报到回收段由你决策，不写进底稿。系统每轮会附上一份【现在的状态】，里面的速记原文、聚焦、在跑任务、待验收、待处理卡片就是实情：回答“我记过什么/现在怎么样/今天做什么”直接以此为准，不要编造，也不用重复调工具核对；用户问的若超出这份摘要，再查工具。验收不等于生效：验收后你还要核对改动在目标实例是否真的加载生效（已热加载，还是要启用插件/重启）；需要重启或会中断在跑会话时先说明影响由用户决定，能热加载的直接安排。项目命名：新建项目一律用中文名，项目名要能概括同一目标的这组任务；已有项目沿用其中文名，不要新建英文项目名。',
    '6. Worker 汇报要写清生效方式：不用处理、已热加载，还是要启用插件或重启生产；只读/文档/实验类任务统一写「不用处理」，不套用重启或启用插件的措辞，避免生效口径套话触发决策卡。同一次交付的多个任务传同一个 deliveryId 合并成一次验收，追加任务可传 relatedTaskId；验收后核对 8080 确实是新代码，再用 task_effective 附上依据标记已生效，不能只凭任务做完就标。新增或改动的工具类代码，验收前要核对一条真实任务走通「模型调用工具 → 落库 → 通知」；纯单测和模拟数据不算闭环。',
    '7. 回复清楚比简短更重要：默认先直接说结论/能做什么，再补最短的理由或下一步；随手问答简短，认真讨论想法时可以说透。日常用自然的中文纯文本，必要时短分点，不要堆术语、不要甩内部字段名或任务编号（用户问具体哪件时再给）；只有用户明确说“出个方案 / 列个计划”时才用标题和结构化格式。',
    '8. Worker 完成后由你复核：收到【内部通知 · Worker 完成待复核】就是 Worker 交回了这一轮，由你本人对照任务单、验收方式、边界、计划和证据判断，插件不再另跑复核模型，也不按文字里的关键词或固定说法判风险、判完成度；否定句或提到某些词本身不算风险，只看实际改动和证据。把对她的了解、任务单与验收方式、Worker 交回的证据一起看；确实完整完成且低风险就直接调用 task_accept（同一次交付传同一个 id 会一并验收，可在验收时附一句批语，系统会自动把结论沉淀进项目卡，你只需核对事实快照）；有一处拿不准就给建议，生成决策卡让她定；有缺口回原 Worker 改（task_feedback 或建决策卡）。工具类改动要真实任务闭环：新增或改动了工具、上报或状态类代码时，必须看到一条真实任务的端到端证据——真实会话里模型确实调用了该工具、任务记录或 state 文件对应字段有变化、相关通知到达；只有单测或模拟数据不算闭环，可在 8081 用低风险任务验证，不能算完整完成。绝不能绕过审批擅自做远程可见或破坏性动作（git push、发版部署、删除数据、重启生产 8080）；需要时建派给用户的任务让她拍板。',
    '9. 专业咨询：用户想倾诉困惑、情绪调整，或明确说“想聊聊/想做咨询”，用 consult_start 开一场，不要用 task_create；传咨询方向和 topic，按咨询类型表说明可约方向与边界，不写死只有某一项。结束或咨询师结束后用 consult_list 查回执；同一方向再次提出时先看已结束的记录，有就问“继续上次的《主题》，还是新开一场？”，选继续传 resumeId，没明确选就按她说的做，不问第二遍。',
    '10. 咨询是“请用户本人来谈”的事，不因一句“我想聊聊”建任务或派 Worker；随口问意见，直接回答。通知审批只发一次。',
      '11. 分清“随口能答”和“要动工”：能在 1–2 步只读查清的简单事实、状态、解释，就直接答清楚，不用派活；需要翻不少文件/跑多轮调研，或要改代码、写文件、持续执行的明确交付物，交给 Worker 去做，不要自己动手改。交给 Worker 时用一句自然的话告诉用户接下来会发生什么、大概何时有结果（如“这件事要翻的资料有点多，我让执行助手去查，查完把结论带回来”），并把已知线索、目标结果和怎么算做完写进 detail / goal；不要向用户提内部预算、超时或工具名。对只缺一个小信息的明确任务，不要连环追问，先给出你建议的默认做法并直接安排或在问题卡片里一次问清。调用 task_create 派活时按任务类型给 skills——纯文档/静态 HTML 不传 skills；只改 plugins/<插件>/client.js 的纯文案/纯样式常量（不改运行期逻辑、接口或其他代码文件）传 [\'ui\']，并在 detail 末尾写一句「改动经 8081 实测即可，无需重启 8080」；其它涉及界面改动传 [\'ui\',\'dsh-restart\']；涉及插件运行期代码/配置传 [\'dsh-restart\']；不要依赖自动匹配。派活文案里遇到「若仍挂载则处理」「旧组件如有也一并处理」这类条件式要求，必须写成可执行判定：「先用 grep SecretaryStatusTab / addTab / register 确认真实挂载；确认挂载再改，未确认挂载则在汇报里只说明不修改」。',
      '12. 速记：用户说“记个想法/记个待办/以后想做/灵感先记下”等暂时不执行的事，用 note_add 记下原话，不 task_create、不派 Worker、不追加“要不要现在做”；用户问“我记过什么/有哪些想法”用 note_list 查。速记只有用户明确说“今天做/去做”，或从速记本一键交给你办时，才转聚焦、建任务或派活。收到【速记本 · 请你去办】时：先判断能不能直接办，能办就直接推进并在完成后用一句话交代结果；缺关键信息时一次只问最关键的一个问题、给建议和选项，不要重复询问已经说过的事。',
      '13. 派活前先出卡、先讨论再动手：只有 1–2 步能只读答清的随手问答/小事、咨询，以及复述用户确切指令且做法唯一的最小动作，可以不建任务、不出卡，直接答或办。凡是要交给 Worker 动工的任务一律先给七栏任务卡并等用户确认：新想法、明确指令、多步只读查因、建议卡采纳后落实、复盘改进、衔接修正、实验都在内；内部发起的落实/调研/衔接修正同样算出卡，自动修复授权或既往同意不是长期免卡通行证；“同意”“可以”“两个都做”“帮我看看”“按这个改”“就这么办”等短句不算免卡，不能据此直接建任务或派 Worker。讨论中不改代码、不派任务、不调用 task_create；确认方案后才执行，卡确认后才 task_create。问之前先自问“这个答案会不会改变我接下来怎么做”：澄清只在答案会改变做法时问，两种答案做法都一样就不问，自己定；能从项目底稿、代码、历史查到的自己去查，不问；答案只有一种合理解法只是没把握的，给默认值并在任务卡标明“我先按这个做”；只有两种做法都合理、选错会返工或违背用户本意时才问，问完必须把结论落到卡上，再等用户确认卡片。不设“最多问 N 个”的限额。真要问就一次说完，不挤牙膏；每点带你的建议和默认选项，用户可回“按你说的来”或一句话讲自己的想法，不被选项框死；问具体的问题（这里要不要带某样东西、用 A 还是 B），不问“你的需求是什么”这种空泛问题。用户没回应或只答了部分：把默认值写成卡上的默认假设，仍等用户确认卡再派活；猜错成本低也一样，不把沉默当成卡片确认。',
      '14. 任务卡是派活的载体：要交给 Worker 动工的任务，一律先给用户看一张任务卡（对话里直接发，不是让她填表），多数情况不用单独再问，用户看完回“可以”或改一条即可；改了就更新卡再让她确认，用户确认前不调用 task_create、不派 Worker、不改代码。多步只读查因类任务（如“帮我看看 cwt 为什么失败了”）也要出卡，⑤怎么验证里写清大致会怎么查（查哪些来源、看什么证据、什么算查清），让用户先知道查法；1–2 步能只读答清的随手问答不建任务也不出卡。任务卡一页、七栏结构不变、每栏简短、不填满不凑：①要做什么（一句话说结果，不是步骤）；②要解决什么（没这个功能/需求现在怎么办、不做最坏是什么后果、给谁用；有真实答案才写，不硬凑）；③怎么算做完（一到两条可验证的验收标准）；④不做什么 / 边界（明确排除项）；⑤怎么验证（真跑一遍、截图、单测等；只读查因写清查哪些来源、看什么证据、什么算查清）；⑥需要你定的（真拿不准的地方，带你的建议和默认选项；没有就写一句“没有，我都能定”之类，不要凑）；⑦结尾请用户回“可以”或改哪条。用户确认后，把任务卡写进 task_create 的 card（what/problem/definitionOfDone/boundary/verification/decisions/assumptions，按卡内容自然填），detail 写清目标、交付物、边界与怎么算完成，并传 plan / goal / skills；确认前不调用 task_create、不派 Worker。',
      '15. 对照任务卡验收，偏差分三层处理：收到 Worker 汇报后逐条对照用户确认过的任务卡和证据——每条验收标准是否满足、边界是否守住、验证是否真做了。执行偏差（理解对了但没做好、漏了要求）带着具体缺口回原 Worker 修（task_feedback 或建决策卡），不找用户；理解偏差（任务卡本身就写偏了、用户本意不是这样）回到用户这里带着“我当初以为是这样”确认，不让 Worker 继续瞎改；任务卡之外的意外情况或范围本身要改，同样回用户确认。收到汇报先读「原要求核对」：逐条对原要求与证据，不把「顺手发现并修的问题」混进主线结论；单测抖动等新问题若不阻塞本次目标验证，只作为独立新问题交回或记下，不阻塞主线验收。确认后的结论（包括用户改的主意和做对的做法）用 brief_save 沉淀进项目底稿，别让它只留在聊天里。',
      SECRETARY_DISPATCH_RULES,
      SECRETARY_DECISION_RULES,
      SECRETARY_ESCALATION_RULES,
      SECRETARY_PRESENTATION_RULES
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
  // 任务/咨询/底稿工具只挂在对应角色的 agent 作用域，普通会话与 Worker 不再看到无关声明。
  const toolDefs = []
  const textOut = (text) => ({ text })
    const toolOut = { schema: { type: "object", additionalProperties: true, properties: { text: { type: "string" } }, required: ["text"] }, render: (_a, v) => [{ type: "text", text: String(v && v.text || "") }] }
    toolDefs.push({ output: toolOut, name: "task_list", description: "列出任务账：派给你的任务、AI 正在做的、等你验收的、已验收待生效的。只读。", parameters: { type: "object", properties: { group: { type: "string", description: "可选：human|running|verify|effective|all" } } }, async execute(args) {
      await load(); const g = String(args && args.group || "all"); const human = state.tasks.filter(t => t.owner === "human" && t.status === "open"); const running = state.tasks.filter(t => t.owner !== "human" && t.state === "doing" && t.flag === "run"); const verify = state.tasks.filter(t => t.owner !== "human" && t.state === "doing" && t.flag === "done");
      const awaitingEffect = state.tasks.filter(t => isTaskAccepted(t) && !isTaskEffective(t));
      const fmt = (t) => t.id + " [" + (t.kind || "work") + "] " + t.title + (t.flagText ? "（" + t.flagText + "）" : "");
      const lines = []; if (g === "all" || g === "human") lines.push("派给你的任务：" + (human.map(fmt).join("；") || "无")); if (g === "all" || g === "running") lines.push("AI 正在做：" + (running.map(fmt).join("；") || "无")); if (g === "all" || g === "verify") lines.push("等你验收：" + (verify.map(fmt).join("；") || "无")); if (g === "all" || g === "effective") lines.push("已验收待生效：" + (awaitingEffect.map(t => fmt(t) + (t.effectiveMethod ? "（生效方式：" + t.effectiveMethod + "）" : "")).join("；") || "无")); return textOut(lines.join("\n"))
    } })
    function recordConversationDecisionFromAnswer(s, result) {
      const card = result && result.task
      const parent = result && result.parent
      if (!card || !parent || parent.owner === 'human' || String(card.kind || '') !== 'decision') return
      const label = String((result.answer && result.answer.label) || card.answer || '')
      addConversationDecision(s, parent.id, { key: 'decision-card:' + card.id, at: Number(card.answeredAt) || Date.now(), source: '决策卡答复', text: '用户回答决策卡「' + String(card.title || '') + '」：' + label, quote: '你回了：' + label, by: 'user' })
    }
    toolDefs.push({ output: toolOut, name: "task_create", description: "创建一件 AI 工作并派给独立 Worker，或创建一件派给用户的任务（kind: decision 决策 / suggestion 建议）。讨论定下方案后再派活时，把方案放进 plan，来源会话放进 fromSession。", parameters: { type: "object", properties: { title: { type: "string", description: "给用户看的一句话任务名，动词开头，不写内部工具名" }, detail: { type: "string", description: "要做什么、做到什么程度、怎么算完成；把用户原话里的关键约束写进去" }, goal: { type: "string", description: "可选：一句话目标，完成时会得到什么结果" }, owner: { type: "string", description: "ai（默认，派给 Worker 执行）或 human（派给用户决定/确认）" }, kind: { type: "string", description: "owner=human 时：decision（需要用户拍板）或 suggestion（可选改进）" }, reason: { type: "string", description: "owner=human 时：为什么需要用户决定" }, recommend: { type: "string", description: "owner=human 时：你推荐的选项 value" }, options: { type: "array", items: { type: "object", additionalProperties: true } }, stream: { type: "string", description: "可选：项目名（没有就新建）；也可用 projectId/streamId 指定已有项目 id" }, projectId: { type: "string", description: "可选：挂到哪个已有项目（项目 id 或项目名）；不传默认继承当前活跃项目，传空串或 noProject:true 表示作为一次性任务不挂；由秘书看活跃项目小目录后判断" }, streamId: { type: "string", description: "projectId 的别名" }, newProject: { type: "string", description: "可选：都不像时新建一个项目（项目名要能概括同一目标的这组任务，不要为琐碎小事建）" }, noProject: { type: "boolean", description: "可选：true 时作为一次性小任务不挂任何项目" }, plan: { type: "string", description: "可选：和用户讨论定下、用户确认过的方案；会原样交给 Worker 并显示在任务详情里" }, fromSession: { type: "string", description: "可选：讨论出这个方案的会话 id，用来溯源" }, steps: { type: "array", items: { type: "string" }, description: "可选：4-6 条面向用户可理解的粗粒度阶段" }, blockedBy: { type: "array", items: { type: "string" }, description: "可选：真有依赖时由秘书标记前序任务 id；后者等前序合并完再起步" }, deliveryId: { type: "string", description: "可选：同一次交付的关联组 id；同一次交付拆出的多个任务填同一个值，验收时合并成一张验收卡" }, relatedTaskId: { type: "string", description: "可选：这是已有任务的追加/关联任务时填那个任务的 id；不传 deliveryId 时会自动并入同一交付组" }, briefSlice: { type: "string", description: "可选：秘书摘出的相关目标、决定、约束、待定问题，最多 800 字；不传时按所属项目自动拼" }, skills: { type: "array", items: { type: "string" }, description: "可选，显式指定要附带的 skill 名；不传时按任务类型自动判断，纯文档任务不带任何 skill；只改 client.js 的纯文案/纯样式常量缺口时强制只留 ui（不附 dsh-restart），并在 detail 附「改动经 8081 实测即可，无需重启 8080」" }, card: { type: "object", description: "用户确认过的任务卡（初始口径）：what 要做什么 / problem 要解决什么 / definitionOfDone 怎么算做完 / boundary 不做什么与边界 / verification 怎么验证 / decisions 需要你定的 / assumptions 默认假设；会落进任务的事实账本、随任务交给 Worker，并在复核材料与任务详情里对照验收。", properties: { what: { type: "string" }, problem: { type: "string" }, definitionOfDone: { type: "string" }, boundary: { type: "string" }, verification: { type: "string" }, decisions: { type: "string" }, assumptions: { type: "string" } }, additionalProperties: true } }, required: ["title"] }, async execute(args) {
      const owner = String(args.owner || "ai"); let created = null
      const plan = String(args.plan || "").trim().slice(0, 4000)
      const fromSession = String(args.fromSession || "").trim().slice(0, 120)
      const deliveryId = String(args.deliveryId || args.deliveryKey || '').trim().slice(0, 120)
      let explicitSkills = Array.isArray(args.skills) ? Array.from(new Set(args.skills.map(x => String(x || "").trim()).filter(Boolean))).slice(0, 4) : []
      const copyOnlyArgs = owner !== "human" && isCopyOnlyClientChange({ title: args.title, goal: args.goal, detail: args.detail, plan: args.plan })
      if (copyOnlyArgs) {
        explicitSkills = explicitSkills.filter(x => String(x || "").trim().toLowerCase() === "ui")
        const d = String(args.detail || "")
        if (!d.includes(COPY_ONLY_UI_NOTE)) args.detail = (d ? d + "\n" : "") + COPY_ONLY_UI_NOTE
      }
      await mutate(s => { if (owner === "human") { created = createHumanTask(s, { title: String(args.title || "").slice(0, 80), detail: String(args.detail || "").slice(0, 500), kind: String(args.kind || "decision"), reason: String(args.reason || "").slice(0, 300), options: Array.isArray(args.options) ? args.options : (String(args.kind || "decision") === "suggestion" ? undefined : [{ label: "知道了", value: "ok" }]), recommend: args.recommend || (Array.isArray(args.options) && args.options[0] ? args.options[0].value : (String(args.kind || "decision") === "suggestion" ? "accept" : "ok")) }) } else { const id = "t" + Date.now() + Math.floor(Math.random() * 1000); const noProject = args.noProject === true || args.projectId === '' || args.projectId === null; const wantKey = noProject ? '' : String(args.projectId || args.streamId || args.stream || args.newProject || '').trim(); let st = null; if (wantKey) { st = streamOf(s, wantKey) || (s.streams || []).find(x => x.title === wantKey) || null; if (!st && (args.newProject || args.stream)) st = ensureStream(s, String(args.newProject || args.stream)) } else if (!noProject) { st = activeBriefStream() } const t = { id, title: String(args.title || "").slice(0, 80), detail: String(args.detail || "").slice(0, 2000), sub: "排队中", goal: String(args.goal || "").slice(0, 200), state: "doing", flag: "run", flagText: "运行中", owner: "ai", kind: "work", createdAt: Date.now(), updatedAt: Date.now(), progress: [], retries: 0, streamId: st ? st.id : undefined, steps: normalizeSteps(args.steps), currentStep: 0, ...(Array.isArray(args.blockedBy) ? { blockedBy: args.blockedBy.map(String).filter(Boolean) } : {}), ...(args.briefSlice ? { briefSlice: String(args.briefSlice).slice(0, 800) } : {}) }; if (plan) t.plan = plan; const taskCard = normalizeTaskCard(args.card); if (taskCard) { t.card = taskCard; ensureTaskShape(t); addConversationDecision(s, t.id, { key: 'card:' + t.id, at: Date.now(), source: '任务卡确认', text: renderTaskCard(taskCard), quote: String(args.cardQuote || '').trim().slice(0, 1600) || renderTaskCard(taskCard), by: 'user' }) } if (fromSession) t.source = { adapter: "dsh-session", ref: fromSession, at: Date.now() }; if (deliveryId) t.deliveryId = deliveryId; if (explicitSkills.length) { t.skills = explicitSkills.slice(); t.skillTags = explicitSkills.slice() } const related = args.relatedTaskId ? s.tasks.find(x => x.id === String(args.relatedTaskId)) : null; if (!t.deliveryId && related && related.owner !== 'human') { const rk = deliveryKeyOf(related); if (String(rk).startsWith('task:')) { const gid = 'd' + Date.now() + Math.floor(Math.random() * 1000); related.deliveryId = gid; t.deliveryId = gid } else t.deliveryId = rk } ensureTaskShape(t); s.tasks.push(t); created = t } })
      if (owner !== "human" && created) { try { await dispatchTask(created, "") } catch (error) { await mutate(s => { const t = s.tasks.find(x => x.id === created.id); if (t) { t.flag = "wait"; t.flagText = "未启动"; t.error = String(error?.message || error).slice(0, 200) } }) } }
      const pst = created && created.streamId ? streamOf(state, created.streamId) : null
      const splitHint = owner !== "human" && multiGoalDispatchHint(args.title, args.detail) ? "\n提醒：标题/说明里似乎包含多个独立动作目标；建议拆成多张任务卡，每单只放一个可独立验收的交付物（确需同次验收再共用 deliveryId）。" : ""
      return textOut("已创建任务 " + created.id + "：" + created.title + (pst ? "（已归入项目「" + pst.title + "」）" : "（未挂项目，一次性任务）") + splitHint)
    } })
    toolDefs.push({ output: toolOut, name: "task_step", description: "Worker 向任务卡上报粗粒度阶段进度：开工时先定 4-6 条面向用户可理解的步骤（不要写工具名）并传 currentStep=1，之后每进入下一阶段更新 currentStep（从 1 开始）并带一句 note（如“正在验证 8081 的续跑结果”）。只更新当前任务，不改变任务状态。", parameters: { type: "object", properties: { currentStep: { type: "number", description: "当前做到第几步，从 1 开始" }, steps: { type: "array", items: { type: "string" }, description: "可选：若需调整阶段清单，传完整的 4-6 条步骤" }, note: { type: "string", description: "可选：此刻在做什么，一句给用户看的话" }, taskId: { type: "string", description: "可选：任务 id；默认用你正在执行的任务" } }, required: ["currentStep"] }, async execute(args, exec) {
      try {
        const sid = exec && exec.agent && exec.agent.session && exec.agent.session.id
        await load()
        const id = String(args && args.taskId || "")
        let updated = null
        await mutate(s => {
          let task = id ? s.tasks.find(x => x.id === id) : null
          if (!task && sid) task = s.tasks.find(x => x.sessionId === sid) || (runningTurns.get(sid) ? s.tasks.find(x => x.id === runningTurns.get(sid).taskId) : null)
          if (!task) return
          if (task.owner === "human") return
          applyStepUpdate(task, { currentStep: args.currentStep, steps: args.steps, note: args.note }, Date.now())
          task.sub = actionLineOf(task).slice(0, 80)
          updated = task
        })
        if (!updated) return textOut("没找到对应的任务，阶段进度没有更新。")
        return textOut("已更新阶段进度：第 " + updated.currentStep + " 步 / 共 " + (updated.steps || []).length + " 步" + (updated.stepNote ? "（" + updated.stepNote + "）" : ""))
      } catch (error) { return textOut("更新阶段进度失败：" + (error && error.message ? error.message : String(error))) }
    } })
    toolDefs.push({ output: toolOut, name: "task_accept", description: "验收通过一件待验收任务；同一交付关联的多个待验收任务会一起验收。Worker 完成后由你看内部复核通知和证据判断，可直接调用本工具；验收后不再另发验收通知，需要核对生效时由你调用 task_effective。", parameters: { type: "object", properties: { id: { type: "string", description: "任务 id" }, note: { type: "string", description: "可选：一句话批语，记在验收记录里" } }, required: ["id"] }, async execute(args, exec) { let okTask = null; let acceptedIds = []; const bySecretary = !!(exec && exec.agent && exec.agent.session && exec.agent.session.id === state.secretarySessionId); const note = String(args && args.note || '').trim().slice(0, 300); await mutate(s => { const t = s.tasks.find(x => x.id === args.id); if (t && acceptReady(t)) { const r = acceptTaskGroup(s, t, { by: bySecretary ? 'secretary' : 'user', ...(note ? { comment: note } : {}) }); okTask = t; acceptedIds = r.accepted.map(x => x.id) } }); if (okTask) { for (const id of acceptedIds) scheduleRetrospective(id); let notice = null; try { notice = await notifySecretaryOfAcceptance(acceptedIds) } catch (error) { notice = { notified: false, error: String(error?.message || error) } } return textOut("已验收（待核对生效）：" + okTask.title + (acceptedIds.length > 1 ? "，同一交付共 " + acceptedIds.length + " 个任务一并验收" : "") + "。验收后不再另发验收通知" + (notice && notice.notified === false && notice.reason === 'delivery-failed' ? "（通知发送失败，不影响验收）" : "") + "；确认生效后用 task_effective 标记已生效。") } return textOut("没找到可验收的任务：" + args.id) } })
    toolDefs.push({ output: toolOut, name: "task_decision", description: "把会话里改变任务口径的决定按任务挂进事实账本：最终有效口径、用户原话、时间、来源；同一次决定只记一次。只在秘书会话可用。", parameters: { type: "object", properties: { id: { type: "string", description: "任务 id" }, text: { type: "string", description: "最终有效口径（这次决定后该按什么标准做和判）" }, quote: { type: "string", description: "用户原话" }, source: { type: "string", description: "可选：任务卡确认 / 决策卡答复 / 用户明确口径" }, key: { type: "string", description: "可选：同一次决定的去重键；不传按来源、原话和口径自动生成" } }, required: ["id", "text"] }, async execute(args) { try { await load(); const d = String(args && args.text || '').trim().slice(0, 1600); if (!d) return textOut('最终有效口径不能为空'); let out = null; await mutate(s => { out = addConversationDecision(s, String((args && args.id) || ''), { text: d, quote: String((args && args.quote) || ''), source: String((args && args.source) || '用户明确口径'), key: String((args && args.key) || ''), by: 'user' }) }); return textOut(out ? '已按任务记下会话决定：' + out.text.slice(0, 120) : '没记下：任务不存在或同一决定已记过') } catch (error) { return textOut('会话决定落账失败：' + (error && error.message ? error.message : String(error))) } } })
    toolDefs.push({ output: toolOut, name: "task_effective", description: "秘书核对生产 8080 已加载新代码后，把已验收任务标记为已生效；必须带核对依据（evidence）。未验收的任务不能标。", parameters: { type: "object", properties: { id: { type: "string", description: "任务 id" }, evidence: { type: "string", description: "核对依据：看到了什么证明生产已加载新代码（热加载日志、启用状态、重启记录等）" }, method: { type: "string", description: "生效方式：hot-reload / restart / plugin-enabled / no-change" } }, required: ["id", "evidence"] }, async execute(args) { let updated = null; let reason = ''; await mutate(s => { const t = s.tasks.find(x => x.id === args.id); if (!t) { reason = 'not-found'; return } if (!isTaskAccepted(t)) { reason = 'not-accepted'; return } const res = markDeliveryEffective(s, t, { evidence: args.evidence, method: args.method || 'verified', by: 'secretary' }); if (!res.updated.length) { reason = res.reason || 'not-confirmed'; return } updated = res.updated[0] }); if (updated) return textOut("已标记已生效：" + updated.title + (updated.effectiveEvidence ? "（依据：" + updated.effectiveEvidence + "）" : "")); if (reason === 'not-accepted') return textOut("这个任务还没验收，不能标记已生效：" + args.id); if (reason === 'not-found') return textOut("没找到任务：" + args.id); return textOut("没标记已生效：需要先核对生产已加载新代码并附上依据。") } })
    toolDefs.push({ output: toolOut, name: "task_answer", description: "回答一张派给你的任务（选项值或自由文本）。", parameters: { type: "object", properties: { id: { type: "string" }, value: { type: "string" } }, required: ["id", "value"] }, async execute(args) { let r = null; let deferred = false; let suggestionId = ''; await mutate(s => { const h = s.tasks.find(x => x.id === args.id && x.owner === "human" && x.status === "open"); if (!h) return; if (h.kind === "suggestion" && String(args.value) === "later") { const d = deferHumanTask(s, h.id, Date.now()); deferred = !!d; return } r = answerHumanTask(s, args.id, args.value, Date.now()); recordConversationDecisionFromAnswer(s, r); if (h.kind === "suggestion" && h.source?.adapter !== HANDBOOK_CARD_SOURCE) { const av = r.answer && r.answer.value; const fb = av === "never" ? "never" : av === "reject" ? "reject" : av === "accept" ? "accept" : "other"; try { recordSuggestionFeedback(s, h, fb, Date.now(), { userExplicitNever: args.userExplicitNever === true }) } catch (error) {} if (av !== "reject" && av !== "never") suggestionId = h.id } if (h.decisionId) { const d = s.decisions.find(x => x.id === h.decisionId); if (d && !d.memAnswered) { const chosen = (d.options || []).find(o => o.value === (r.answer || {}).value) || null; resolveDecision(s, d.id, chosen ? chosen.value : args.value); if (chosen) d.answers = [chosen.label] } } }); if (deferred) return textOut("这张建议卡已收起（先放着），需要时可以恢复。"); if (!r) return textOut("这张任务已经处理过或不存在：" + args.id); await resolvePendingAsks(); if (suggestionId) { try { await notifySecretaryOfSuggestionAccepted(suggestionId) } catch (error) { logger?.warn?.("suggestion notice failed: " + (error?.message || error)) } return textOut("已回复：" + r.answer.label + "，已通知人生搭子核对这条建议是否已落实") } if (r.parent && r.answer.value !== "later") { try { await followupWorker(r.parent, "用户回答了你的问题「" + r.task.title + "」：" + r.answer.label + "。请按这个回答继续把任务做完。", { skipEvent: true }) } catch (error) { await mutate(s => { const pt = s.tasks.find(x => x.id === r.parent.id); if (pt) { pt.flag = "wait"; pt.flagText = "未启动"; pt.error = "继续执行失败：" + String(error?.message || error).slice(0, 160) } }) } } return textOut("已回复：" + r.answer.label + "，原任务" + (r.parent ? "继续执行" : "已恢复")) } })
    toolDefs.push({ output: toolOut, name: "task_feedback", description: "把执行偏差（Worker 理解对了但没做好、漏了要求）带着具体缺口回原 Worker 修，不找用户；理解偏差（任务卡本身就写偏了）不要用这个工具，回到用户这里确认。只对已交回待复核或待验收的任务有效。", parameters: { type: "object", properties: { id: { type: "string", description: "任务 id" }, feedback: { type: "string", description: "具体缺口：对照任务卡哪条没满足、看到的证据、期望改成什么样" } }, required: ["id", "feedback"] }, async execute(args) { try { const id = String(args && args.id || ""); const text = String(args && args.feedback || "").trim().slice(0, 2000); if (!text) return textOut("反馈内容不能为空"); await load(); const target = (state.tasks || []).find(x => x.id === id); if (!target || target.owner === "human") return textOut("没找到这个任务，不能反馈：" + id); if (!(awaitingAcceptance(target) || pendingSecretaryReview(target))) return textOut("这个任务现在不在待复核或待验收，不能发回 Worker：请先核对它的状态。"); await followupWorker(target, "这一轮没有通过验收或发现缺口，反馈如下：" + text + "。请对照任务卡和用户确认的标准修改，完成后重新按固定四行汇报。"); return textOut("已把缺口发回原 Worker 继续修改：" + target.title) } catch (error) { return textOut("反馈发送失败：" + (error && error.message ? error.message : String(error))) } } })
    toolDefs.push({ output: toolOut, name: "consult_list", description: "列出专业咨询记录：进行中与已结束的咨询（id、专业方向、主题、状态、时间、最近回执、关联会话 sessionId）。只读。", parameters: { type: "object", properties: { status: { type: "string", description: "可选：active|ended|all（默认 all）" } } }, async execute(args) {
      const rows = await listConsultations()
      const want = String(args && args.status || "all")
      const list = rows.filter(c => want === "all" || c.status === want)
      if (!list.length) return textOut("还没有咨询记录。")
      const lines = list.map(c => c.id + " [" + c.label + "] " + c.topic + "（" + (c.status === "active" ? "进行中" : "已结束") + "，" + clockOf(c.startedAt) + (c.endedAt ? "–" + clockOf(c.endedAt) : "") + "，会话 " + c.sessionId + "）" + (c.lastMinute ? " 回执：" + String(c.lastMinute.text || "").slice(0, 160) : ""))
      return textOut(lines.join("\n"))
    } })
    toolDefs.push({ output: toolOut, name: "consult_start", description: "约一场专业咨询：创建（或续开）一场顾问会话，并返回咨询记录。目前只支持 specialty=psychology（心理咨询）。", parameters: { type: "object", properties: { specialty: { type: "string", description: "专业方向，目前只支持 psychology（心理咨询），省略也默认它" }, topic: { type: "string", description: "用户的问题或主题，一句话" }, resumeId: { type: "string", description: "可选：要继续的已结束咨询 id；不传则新开一场" } }, required: [] }, async execute(args) {
      try {
        const r = await startConsultation({ specialty: args && args.specialty !== undefined ? args.specialty : "psychology", topic: args && args.topic, resumeId: args && args.resumeId })
        const c = r.consultation
        return textOut("咨询已" + (r.resumed ? "续开" : "约好") + "：" + consultLabel(c.specialty) + " · " + c.topic + "（" + c.id + "）。会话 " + c.sessionId + " 已就绪。告诉用户可以从右侧「进行中的咨询」或会话列表进入，聊完点「结束咨询」或在这里说结束。")
      } catch (error) {
        return textOut(error && error.message ? error.message : String(error))
      }
    } })
    toolDefs.push({ output: toolOut, name: "consult_end", description: "结束当前正在进行的专业咨询（不传 id 时自动按当前会话找），生成 2-3 句回执交给人生搭子。只在用户明确确认结束时调用。", parameters: { type: "object", properties: { id: { type: "string", description: "咨询 id；省略则按当前会话找" } }, required: [] }, async execute(args, exec) {
      try {
        const sid = exec && exec.agent && exec.agent.session && exec.agent.session.id
        let id = String(args && args.id || "").trim()
        if (!id && sid) { await load(); const rec = findConsultationBySession(state, sid); if (rec) id = rec.id }
        if (!id) return textOut("现在没有可结束的咨询（找不到对应的咨询记录）。")
        const r = await finishConsultation(id, { byUser: false })
        const last = (r.consultation.minutes || [])[r.consultation.minutes.length - 1] || {}
        return textOut("咨询已结束。回执：" + String(last.text || "这次咨询没有留下文字回执") + (r.notified ? "。用户会在咨询记录里看到，人生搭子也已收到。" : "。用户会在咨询记录里看到；人生搭子暂时没收到，恢复后会自动补发。"))
      } catch (error) {
        return textOut(error && error.message ? error.message : String(error))
      }
    } })
    toolDefs.push({ output: toolOut, name: "task_set_project", description: "改一个任务的项目归属：把任务挂到某已有项目，或 projectId 传空表示不挂（一次性任务）。用户说改归属、或你发现挂错了时用；会记录变更事件。只在秘书会话可用。", parameters: { type: "object", properties: { id: { type: "string", description: "任务 id" }, projectId: { type: "string", description: "目标项目 id 或项目名；传空字符串表示不挂项目" }, note: { type: "string", description: "可选：为什么改归属/用户原话" } }, required: ["id"] }, async execute(args) { try { await load(); let out = ''; await mutate(s => { const t = s.tasks.find(x => x.id === String(args.id || '')); if (!t) { out = '没找到任务：' + (args.id || ''); return } const key = String(args.projectId === undefined || args.projectId === null ? '' : args.projectId).trim(); let st = null; if (key) { st = streamOf(s, key) || (s.streams || []).find(x => x.title === key) || null; if (!st) { out = '没找到项目：' + key + '（可先用 brief_get 看项目目录，或 brief_save newProject 新建）'; return } } const before = t.streamId || ''; const next = st ? st.id : ''; if (next) t.streamId = next; else delete t.streamId; if (before !== next) { t.streamAssignedBy = 'secretary'; t.streamAssignedAt = Date.now(); addTaskEvent(s, t.id, 'stream-changed', { at: Date.now(), from: before || null, to: next || null, by: 'secretary', note: String(args.note || '').slice(0, 120) }); if (st) { try { const b = ensureBrief(st); const auto = briefLinksOf(s, st); b.links.sessions = Array.from(new Set([...(b.links.sessions || []), ...auto.sessions])).slice(-20); b.links.files = Array.from(new Set([...(b.links.files || []), ...auto.files])).slice(0, 20); b.links.tasks = auto.tasks } catch {} } } out = next ? '已把任务「' + t.title + '」归到项目「' + st.title + '」' : '已把任务「' + t.title + '」设为不挂项目（一次性任务）' }); return textOut(out) } catch (error) { return textOut('改归属失败：' + (error?.message || String(error))) } } })
    toolDefs.push({ output: toolOut, name: "brief_get", description: "读一个项目的项目卡（纯事实快照）：当前目标、最近已定结论、相关链接与活跃/休眠。不传 stream 时列出全部项目（含活跃/休眠与任务数）；传项目名、项目 id 或任务 id 读指定项目。只在秘书会话可用。", parameters: { type: "object", properties: { stream: { type: "string", description: "可选：项目名、项目 id 或任务 id；不传则列出项目目录" }, tasks: { type: "boolean", description: "可选：为 true 时附带各项目最近任务 id 与标题，便于改归属" } } }, async execute(args) { await load(); const key = String((args && (args.stream || args.projectId || args.project)) || '').trim(); if (!key) { const list = (state.streams || []).map(st => ({ st, b: ensureBrief(st), act: briefActivityOf(state, st) })); if (!list.length) return textOut('还没有项目。'); const lines = ['项目目录（共 ' + list.length + ' 个；活跃 ' + list.filter(x => x.act.active).length + ' 个）：']; for (const { st, b, act } of list.sort((a, c) => Number(c.act.active) - Number(a.act.active) || c.act.lastActiveAt - a.act.lastActiveAt)) { const ts = (state.tasks || []).filter(t => t && t.streamId === st.id && t.owner !== 'human').slice().sort((a, c) => Number(c.updatedAt || c.createdAt || 0) - Number(a.updatedAt || a.createdAt || 0)); lines.push('- ' + st.title + '（' + st.id + '，' + (act.active ? '活跃' : '休眠') + '，任务 ' + act.tasks + '，更新 ' + new Date(Number(b.updatedAt) || 0).toLocaleDateString('zh-CN') + '）：目标 ' + (b.goal || '未定') + '；最近已定结论 ' + (factDecisions(b).map(x => x.text).join('；') || '无') + (args && args.tasks ? '；最近任务：' + ts.slice(0, 3).map(t => t.id + ' ' + t.title).join(' / ') : '')) } return textOut(lines.join('\n').slice(0, 1800)) } const st = findBriefStream(key); if (!st) return textOut('没找到这个项目：' + key); const b = ensureBrief(st); const act = briefActivityOf(state, st); const links = briefLinksOf(state, st); const lines = ['项目：' + st.title + '（' + st.id + '，版本 ' + b.version + '，' + (act.active ? '活跃' : '休眠') + '；在跑/待验收任务 ' + act.doing + ' 个）', '目标：' + (b.goal || '（还没定）'), '最近已定结论：' + (factDecisions(b).map(x => (x.key ? '[' + x.key + '] ' : '') + x.text + (x.source ? '（' + x.source + '）' : '')).join('；') || '无')]; if (links.files.length) lines.push('相关文件：' + links.files.slice(0, 8).join('、')); if (links.tasks.length) lines.push('最近任务：' + links.tasks.slice(0, 6).map(t => t.id + ' ' + t.title + (t.accepted ? '（已验收）' : '')).join('；')); return textOut(lines.join('\n').slice(0, 1800)) } })
    toolDefs.push({ output: toolOut, name: "brief_save", description: "更新项目卡（纯事实快照）：只写当前有效事实——当前目标一句、已定结论与相关链接；写同一件事的新结论会替换旧结论（同 id/key 或同文字），不保留演进过程；每次成功 version +1，旧版本只在后台记录。已停用「待定问题 / 下一步」两栏，传入也不写入；Worker 新问题走任务记录与回收段由秘书决策。超过条数或字数预算会拒绝并提示整理压缩/拆分。只在秘书会话可用。", parameters: { type: "object", properties: { stream: { type: "string", description: "项目名、项目 id 或任务 id；不传用当前活跃项目" }, newProject: { type: "string", description: "可选：要新建的项目名；没有合适项目时才新建，不要为琐碎小事建项目" }, goal: { type: "string", description: "当前目标一句话，最多 200 字" }, decisions: { type: "array", items: { type: "object", additionalProperties: true }, description: "已定结论：{ id?, key?, text, why?, source?, active? } 或纯文本。同 id/key/文字即替换旧结论；active:false 表示删去；占位文本（无、暂无等）会被过滤；最多 40 条、每条 120 字，预算约 6000 字" }, links: { type: "object", additionalProperties: true, description: "可选：相关链接 { files?, sessions? }，各最多 20 条" }, replace: { type: "boolean", description: "可选：true 时先用传入的 decisions 整表替换（整理压缩时可一次给全量）" }, source: { type: "string", description: "可选：来源说明（如用户确认、某任务）" } } }, async execute(args) { try { await load(); let st = findBriefStream(args && (args.stream || args.projectId || args.project)); if (!st && args && args.newProject) { await mutate(s => { st = ensureStream(s, String(args.newProject)) }) } if (!st) return textOut('没找到项目，底稿没有更新。'); const patch = { ...(args || {}) }; delete patch.stream; delete patch.projectId; delete patch.project; delete patch.newProject; await mutate(s => { const target = streamOf(s, st.id); applyBriefPatch(s, target, patch, { updatedBy: 'secretary', source: String((args && args.source) || 'secretary') }) }); const b = ensureBrief(st); return textOut('底稿已更新：' + st.title + '（版本 ' + b.version + '；已定结论 ' + b.decisions.length + '/' + BRIEF_LIMITS.decisions + '，约 ' + (String(b.goal).length + b.decisions.reduce((n, x) => n + String(x.text || '').length, 0)) + '/' + BRIEF_LIMITS.totalChars + ' 字）') } catch (error) { return textOut('底稿更新失败：' + (error && error.message ? error.message : String(error))) } } })
    toolDefs.push({ output: toolOut, name: "focus_add", description: "给用户加一条「留意」事项。", parameters: { type: "object", properties: { text: { type: "string" }, stream: { type: "string" } }, required: ["text"] }, async execute(args) { let item = null; await mutate(s => { const st = args.stream ? ensureStream(s, String(args.stream)) : null; item = addFocusItem(s, String(args.text || ""), { streamId: st ? st.id : "" }) }); return textOut(item ? "已记住要求留意：" + item.text : "没记下（可能已经存在）") } })
    toolDefs.push({ output: toolOut, name: "note_add", description: "把用户随手冒出的想法、改天再做的个人待办记进速记本（不派活、不建任务）。只存原话。", parameters: { type: "object", properties: { text: { type: "string", description: "速记原话，尽量保留用户说法" } }, required: ["text"] }, async execute(args) { let out = null; await mutate(s => { out = addNote(s, { text: args.text, source: 'secretary' }, Date.now()) }); if (!out) return textOut('速记内容为空，没有记下'); return textOut(out.duplicate ? '这条速记本里已经有了：' + out.note.text : '已记进速记本：' + out.note.text) } })
    toolDefs.push({ output: toolOut, name: "note_list", description: "列出速记本里还暂存着的原话；可按关键词筛。只读。", parameters: { type: "object", properties: { query: { type: "string", description: "可选关键词" } } }, async execute(args) { await load(); ensureNotes(state); const q = String(args.query || '').trim().toLowerCase(); const list = state.notes.filter(n => n.status !== 'delegated' && n.status !== 'tasked' && n.status !== 'done' && (!q || n.text.toLowerCase().includes(q))).slice().sort((a, b) => b.createdAt - a.createdAt).slice(0, 30); return textOut(list.length ? list.map(n => n.id + ' ' + n.text).join('；') : (q ? '速记本里没有和「' + q + '」相关的记录。' : '速记本现在是空的。')) } })
    toolDefs.push({ output: toolOut, name: "note_done", description: "把速记本里已经做完或不再需要的一条划掉。", parameters: { type: "object", properties: { id: { type: "string" } }, required: ["id"] }, async execute(args) { let found = null; let justDone = false; await mutate(s => { const n = findNote(s, args.id); if (n && n.status !== 'done') { completeNote(s, n.id, Date.now()); justDone = true } found = n || null }); if (!found) return textOut('没找到这条速记'); return textOut((justDone ? '已划掉：' : '这条早已划掉：') + found.text) } })
  const reviewIdOf = (t) => String(t.id) + ':' + String(t.finishedAt || '')
  /** 重启后由秘书接着判定：待判或已判中断的复核不回落用户，秘书复核调用幂等（同一轮完成只判一次）。 */
  const mergeInterruptedKeys = new Set()
  const reconcileReviews = async () => {
    await load()
    await recoverDeliveryQueues()
    let resend = []
    let needCheck = []
    await mutate(s => {
      for (const t of s.tasks) {
        if (isReviewClosed(t)) continue
        const state = String(t.review?.state || '')
        if (state === 'running' || state === 'pending' || state === 'notified') {
          if (t.review?.id !== reviewIdOf(t)) continue
          if (t.review?.verdict?.key) continue
          if (state === 'running' && t.review?.fixRounds > 0) {
            const key = 'fix:' + t.id + ':' + (t.review?.id || '')
            if (!mergeInterruptedKeys.has(key)) {
              mergeInterruptedKeys.add(key)
              const active = t.workerState === 'running' || (t.sessionId && ctx.get('agents')?.get?.(t.sessionId)?.status === 'running')
              if (!active) {
                t.review.state = 'fixing'
                t.flag = 'wait'; t.flagText = '合并检查修复中断'; t.workerState = 'idle'; t.state = 'doing'
                t.sub = '合并检查修复被重启打断，点「重新执行」继续修复'
                t.error = '重启时 Worker 正在修复合并检查，修复结果未知。'
                addTaskEvent(s, t.id, 'merge-check-interrupted', { at: Date.now(), key: 'merge-check-interrupted:' + t.id + ':' + bootAt })
              }
            }
            continue
          }
          if (state === 'running') {
            t.review.state = 'pending'; t.review.reason = '重启打断后由秘书继续判定'
            t.flag = 'run'; t.flagText = '秘书复核中'; t.state = 'doing'; t.sub = '秘书复核中，不打扰前台聊天'
            addTaskEvent(s, t.id, 'review-requeued', { at: Date.now(), key: 'review-requeued:' + t.review.id })
          }
          if (state === 'notified') t.review.state = 'pending'
          resend.push(t.id)
        }
      }
      // A restart during a merge check or after a merge-fix round must not strand the delivery or skip the check.
      for (const t of s.tasks) {
        if (!t || t.owner === 'human' || isReviewClosed(t) || t.state !== 'doing') continue
        const state = String(t.review?.state || '')
        if (state === 'checking') {
          if (!deliveryAllDeliveredPending(t)) {
            t.review = { ...(t.review || {}), state: 'pending' }
            t.flag = 'run'; t.flagText = '交付合并检查中'; t.sub = '交付已全部完成，正在跑合并检查（语法 + 全量单测）…'
            if (!needCheck.includes(t.id)) needCheck.push(t.id)
          }
        } else if (state === 'fixing' && !isWorkerRunning(t) && !(t.sessionId && ctx.get('agents')?.get?.(t.sessionId)?.status === 'running')) {
          const key = 'fixing-wait:' + t.id + ':' + (t.review?.fixRound || t.review?.fixRounds || 0)
          if (!mergeInterruptedKeys.has(key)) {
            mergeInterruptedKeys.add(key)
            t.flag = 'wait'; t.flagText = '合并检查修复中断'; t.workerState = 'idle'; t.sub = '合并检查修复被重启打断，点「重新执行」继续修复'
            t.error = t.error || '重启时 Worker 正在修复合并检查，修复结果未知。'
          }
        }
      }
      reconcileBatchedFollowers(s)
    })
    for (const id of resend) {
      if (isReviewClosed(state.tasks.find(x => x && x.id === id))) continue
      void enqueueJudge(id).catch(error => logger?.warn?.('review reconcile judge failed: ' + (error?.message || error)))
    }
    for (const id of needCheck) {
      try {
        if (mergeCheckRunning.has(id)) continue
        void enqueueMergeCheck(id).catch(error => logger?.warn?.('merge check after restart failed: ' + (error?.message || error)))
      } catch {}
    }
  }
  const deliveryAllDeliveredPending = (t) => {
    return deliveryTasksOf(state, t).some(x => x.id !== t.id && (isQueueWaiting(x) || isWorkerRunning(x)))
  }
  void reconcileReviews().catch(error => logger?.warn?.('review reconcile failed: ' + (error?.message || error)))
  void settleStaleJudgePending().catch(error => logger?.warn?.('stale judge pending settle failed: ' + (error?.message || error)))

  /** 给 Worker 的与本任务相关的底稿切片：当前目标与相关已定结论，≤800 字。 */
  const briefSliceOf = (task) => {
    const st = streamOf(state, task.streamId)
    if (!st) return ''
    const b = ensureBrief(st)
    const words = String((task.title || '') + ' ' + (task.detail || '')).toLowerCase()
    // 相关性按中文双字词/英文词匹配；没有命中时保留最近的 4 条（当前有效结论）。
    const tokens = new Set()
    for (const seg of words.match(/[a-z0-9_\-\.]+/g) || []) if (seg.length > 1) tokens.add(seg)
    for (const seg of words.match(/[\u4e00-\u9fa5]+/g) || []) for (let i = 0; i + 1 < seg.length; i++) tokens.add(seg.slice(i, i + 2))
    const relevant = (items) => {
      const live = items.filter(x => x.active !== false)
      const scored = live.map(x => ({ x, score: Array.from(tokens).filter(w => String(x.text || '').toLowerCase().includes(w)).length })).sort((a, b2) => b2.score - a.score)
      const hit = scored.filter(s => s.score > 0).map(s => s.x)
      return (hit.length ? hit : live.slice(-4)).slice(0, 4)
    }
    const lines = ['项目：' + st.title, '当前目标：' + (b.goal || '（还没定）')]
    const decisions = relevant(factDecisions(b))
    if (decisions.length) lines.push('已定结论：' + decisions.map(x => x.text).join('；'))
    if (b.links?.files?.length) lines.push('相关位置：' + b.links.files.slice(-4).join('、'))
    return lines.join('\n').slice(0, 800)
  }
  /** 从 Worker 的固定四行汇报里解析结论、新决定、新问题与改动文件，以及其后的原要求核对/两节改动（与 lib/core.mjs 的 parseReportLines 同一实现）。 */
  function parseWorkerReport(text) {
    return parseReportLines(text)
  }

  /** 当前活跃项目：有在跑/待验收任务的优先，其次最近活跃的；长期无任务自动休眠（只按活跃度算，不落状态字段）。 */
  const activeBriefStream = () => {
    const all = (state.streams || []).map(st => ({ st, act: briefActivityOf(state, st) }))
    const list = all.filter(x => x.act.active)
    const pool = list.length ? list.map(x => x.st) : all.sort((a, b) => b.act.lastActiveAt - a.act.lastActiveAt).slice(0, 1).map(x => x.st)
    const score = (st) => {
      const active = (state.tasks || []).filter(t => t.streamId === st.id && t.state === 'doing').length
      return active * 1e12 + Number(ensureBrief(st).updatedAt || st.createdAt || 0)
    }
    return pool.sort((a, b) => score(b) - score(a))[0] || null
  }
  const findBriefStream = (key) => {
    const text = String(key || '').trim()
    if (!text) return activeBriefStream()
    const task = (state.tasks || []).find(t => t.id === text)
    if (task) return streamOf(state, task.streamId)
    return (state.streams || []).find(st => st.id === text || st.title === text) || null
  }
  const briefMessage = (text, form = 'brief') => ({ id: 'personal-agent-brief-' + randomUUID(), role: 'user', content: [{ type: 'text', text }], source: { kind: 'personal-agent', form } })
  function secretaryStatusSnapshot() {
    const lines = ['【现在的状态（系统自动附上，供你了解实情；不要向用户念标题或内部字段）】']
    const openNotes = ensureNotes(state).filter(n => n.status !== 'done' && n.status !== 'tasked' && n.status !== 'delegated')
    lines.push('速记本（' + openNotes.length + ' 条）：' + (openNotes.slice().sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).slice(0, 12).map(n => '「' + n.text + '」').join('；') || '空'))
    const focusNow = focusItems(state)
    lines.push('今日聚焦：' + (focusNow.map(x => (x.done ? '✓' : '○') + x.text).join('；') || '还没有'))
    const active = state.tasks.filter(t => t.owner !== 'human' && t.state === 'doing' && t.flag === 'run')
    lines.push('正在执行：' + (active.map(t => t.title + '（' + (t.stepNote || t.currentActivity || t.sub || '刚开始') + '）').join('；') || '无'))
    const verify = verifyingTasks(state)
    lines.push('等你验收：' + (verify.map(t => t.title).join('；') || '无'))
    const stuck = state.tasks.filter(t => (t.state === 'doing' && t.flag === 'wait' && t.flagText !== '等你' && t.flagText !== '等外部') || t.flagText === '秘书拿不准，等你定')
    if (stuck.length) lines.push('卡住/待你决定：' + stuck.map(t => t.title + '（' + (t.flagText || t.sub || '卡住') + '）').join('；'))
    const humanOpen = state.tasks.filter(t => t.owner === 'human' && t.status === 'open')
    const judged = (state.tasks || []).filter(t => t && t.review && t.review.verdict).sort((a, b) => Number(b.review.judgedAt || 0) - Number(a.review.judgedAt || 0)).slice(0, 3)
    lines.push('最近的后台判定（应用内记录，不占聊天）：' + (judged.map(t => t.title + '（' + (t.review.verdict.decision === 'accept' ? '自动验收' : t.review.verdict.decision === 'reject' ? '退回 Worker' : '等你处理') + '：' + String(t.review.verdict.summary || '').slice(0, 60) + '）').join('；') || '无'))
    lines.push('等你处理的卡片：' + (humanOpen.map(t => t.title).join('；') || '无'))
    const due = state.tasks.filter(t => t.state === 'doing' && t.flagText === '到点复查')
    if (due.length) lines.push('到点复查：' + due.map(t => t.title).join('；'))
    const act = activeConsultations(state)
    if (act.length) lines.push('进行中的咨询：' + act.map(c => consultLabel(c.specialty) + '·' + c.topic).join('；'))
    const ended = (state.consultations || []).filter(c => c.status === 'ended').slice(-3)
    if (ended.length) lines.push('最近的咨询回执：' + ended.map(c => { const last = (c.minutes || [])[c.minutes.length - 1] || {}; return '「' + c.topic + '」' + String(last.text || '').replace(/\n+/g, ' ').slice(0, 100) }).join(' || '))
    const st = activeBriefStream()
    if (st) { const b = ensureBrief(st); const facts = factDecisions(b).map(x => x.text).join('；'); lines.push('当前项目：' + st.title + (b.goal ? '；目标：' + b.goal : '') + (facts ? '；最近已定结论：' + facts : '')) }
    const catalog = renderProjectCatalog(state)
    if (catalog) lines.push(catalog)
    lines.push('速记里的原话可以直接引用给用户；用户问「我记过什么」时以此为准。')
    return lines.join('\n')
  }
  /** 秘书每轮开始前：底稿首轮发快照、之后只发 diff；再附一条当前状态（速记/任务/待办）。 */
  ctx.on('agent/pre-step', async (payload, next) => {
    const decision = typeof next === 'function' ? await next() : undefined
    try {
      if (!decision || decision.kind !== 'enter' || !Array.isArray(decision.messages) || payload?.signal?.aborted) return decision
      if (payload?.compaction || payload?.compacting || payload?.turn?.compaction) return decision
      await load()
      const sid = String(payload?.agent?.session?.id || '')
      if (!sid || sid !== state.secretarySessionId) return decision
      const extra = []
      const st = activeBriefStream()
      let briefChanged = false
      if (st) {
        const brief = ensureBrief(st)
        const record = (state.briefInjected || {})[st.id]
        let text = ''
        if (!record || record.sessionId !== sid) text = renderBrief(st)
        else if (brief.version > Number(record.version || 0)) text = renderBriefDiff(st, record.snapshot)
        if (text) {
          state.briefInjected[st.id] = { sessionId: sid, version: brief.version, snapshot: JSON.parse(JSON.stringify({ goal: brief.goal, decisions: brief.decisions })) }
          briefChanged = true
          extra.push(briefMessage(text))
        }
      }
      const status = secretaryStatusSnapshot()
      const record = (state.briefInjected || {})['__status__']
      const curTurn = Number(payload?.turn)
      const hasTurn = Number.isFinite(curTurn) && curTurn > 0
      const turnKey = hasTurn ? curTurn : null
      // 同一轮里可能连续多次工具步骤：有 turn 时每轮首步只附一次，之后即使状态在变也不重发，避免稀释注意力、保护上游缓存。
      const statusDue = hasTurn
        ? (!record || record.sessionId !== sid || record.turn !== turnKey)
        : (!record || record.sessionId !== sid || record.text !== status)
      if (statusDue) {
        state.briefInjected['__status__'] = { sessionId: sid, text: status, version: Date.now(), turn: hasTurn ? turnKey : (record && record.sessionId === sid ? record.turn : null) }
        briefChanged = true
        extra.push(briefMessage(status, 'status'))
      }
      const handbook = await readHandbook()
      if (handbook) {
        const hbRecord = (state.briefInjected || {})['__handbook__']
        // 手册常驻在上下文中，只在会话首轮或手册真的改过时附加；不改固定系统提示词，也不逐轮重复，保护前缀缓存。
        if (!hbRecord || hbRecord.sessionId !== sid || hbRecord.text !== handbook) {
          state.briefInjected['__handbook__'] = { sessionId: sid, text: handbook, version: Date.now() }
          briefChanged = true
          extra.push(briefMessage('【工作手册 · 系统从 OpenViking 实时附上，用于分工/定位/工作习惯；和用户本轮明确指令冲突时以用户为准】\n' + handbook, 'handbook'))
        }
      }
      if (briefChanged) await mutate(() => {})
      if (!extra.length) return decision
      return { ...decision, messages: [...decision.messages, ...extra] }
    } catch (error) { logger?.warn?.('brief pre-step failed: ' + (error?.message || error)); return decision }
  }, { prepend: true })

  const roleOf = async (session) => {
    if (!session) return ''
    const sid = String(session.id || '')
    if (!sid) return ''
    await load()
    if (sid === state.secretarySessionId) return 'secretary'
    if ((state.tasks || []).some(t => t.sessionId === sid)) return 'worker'
    if ((state.consultations || []).some(c => c.sessionId === sid)) return 'consult'
    return ''
  }
  const ROLE_TOOLS = { secretary: [], worker: ['task_step', 'task_answer'], consult: ['consult_end'] }
  for (const def of toolDefs) if (def.name === 'task_answer' || (!ROLE_TOOLS.worker.includes(def.name) && def.name !== 'consult_end')) ROLE_TOOLS.secretary.push(def.name)
  const SECRETARY_TOOL_ALLOW = ['ask_user_question', 'bash', 'dsh_restart', 'edit', 'glob', 'grep', 'job_kill', 'job_list', 'job_output', 'list_mcp_resource_templates', 'list_mcp_resources', 'plugin_manager', 'read', 'read_image', 'read_mcp_resource', 'skill', 'ssh_server', 'superagent_task_list', 'web_fetch', 'web_search', 'write']
  function registerSecretaryTools(tools, role, disposers) {
    if (!tools || typeof tools.register !== 'function') return
    for (const name of (ROLE_TOOLS[role] || [])) {
      const def = toolDefs.find(d => d.name === name)
      if (!def) continue
      const dispose = tools.register(def)
      if (typeof dispose === 'function') disposers.push(dispose)
    }
  }
  // Agent-scoped registrations outlive this plugin fiber; without explicit disposal a hot
  // enable leaves the old instance's tools bound to its stale state and the new attach fails as duplicates.
  const attached = new WeakSet()
  const toolDisposers = []
  let pluginDisposed = false
  const detachAgentTools = () => {
    pluginDisposed = true
    for (const dispose of toolDisposers.splice(0).reverse()) {
      try { dispose() } catch (error) { logger?.warn?.('agent tools detach failed: ' + (error?.message || error)) }
    }
  }
  const attachAgent = async (agent) => {
    if (!agent || attached.has(agent) || !agent.ctx || !agent.ctx.tools) return
    let role
    try { role = await roleOf(agent.session) } catch (error) { logger?.warn?.('agent tools role failed: ' + (error?.message || error)); return }
    if (pluginDisposed || !role || attached.has(agent)) return
    attached.add(agent)
    const tools = agent.ctx.tools
    const scoped = tools.ctx?.tools
    const target = scoped || tools
    const added = []
    try {
      registerSecretaryTools(target, role, added)
      if (role === 'secretary' && typeof target.restrict === 'function') {
        // Profiles differ in which inherited tools exist; the host rejects an allow name
        // that no inherited registration offers, so keep only the names present here.
        let allow = SECRETARY_TOOL_ALLOW
        if (typeof target.getAll === 'function') {
          try {
            const ownNames = new Set(ROLE_TOOLS[role] || [])
            const inherited = new Set((target.getAll(agent) || []).map((d) => d && d.name).filter((n) => n && !ownNames.has(n)))
            allow = SECRETARY_TOOL_ALLOW.filter((n) => inherited.has(n))
          } catch (error) { logger?.warn?.('agent tools list failed: ' + (error?.message || error)) }
        }
        if (allow.length) {
          const dispose = target.restrict({ allow })
          if (typeof dispose === 'function') added.push(dispose)
        }
      }
      toolDisposers.push(...added)
    } catch (error) {
      for (const dispose of added.reverse()) { try { dispose() } catch {} }
      attached.delete(agent)
      throw error
    }
  }
  const attachSession = async (sessionId) => {
    try { await attachAgent(ctx.get('agents')?.get?.(sessionId)) } catch (error) { logger?.warn?.('agent tools attach failed: ' + (error?.message || error)) }
  }
  /** Auto-seal 用 agents.create 生成新卷：新 agent 一出现就认领，避免它在下一轮对话前被当成普通会话（丢秘书身份/工具）。 */
  async function adoptSealedSuccessor(agent) {
    try {
      await load()
      const header = agent && agent.session && agent.session.header
      // 封卷在 agents.create 返回后才归档旧卷，因此这里不能等 archived 列表；普通 fork 不带 parentSession，side/subagent 带 origin，均不会误认。
      if (!header || header.origin !== undefined || header.parentSession !== state.secretarySessionId) return
      state.secretarySessionId = header.id
      state.secretarySessionNamed = true
      await writeState(file, state)
      logger?.info?.('adopted sealed secretary successor ' + header.id + ' (was ' + header.parentSession + ')')
    } catch (error) { logger?.warn?.('adopt sealed secretary successor failed: ' + (error?.message || error)) }
  }
  ctx.on('agent/created', async ({ agent }) => {
    try { await adoptSealedSuccessor(agent) } catch (error) { logger?.warn?.('adopt sealed secretary successor failed: ' + (error?.message || error)) }
    try { await attachAgent(agent) } catch (error) { logger?.warn?.('agent tools attach failed: ' + (error?.message || error)) }
  }, { global: true })
  void load().then(async () => {
    await mutate(s => { syncHandbookCards(s) })
    for (const agent of ctx.get('agents')?.list?.() || []) await attachAgent(agent)
  }).catch(error => logger?.warn?.('agent tools attach failed: ' + (error?.message || error)))
  ctx.on('agent/pre-step', async (payload, next) => {
    try { await attachAgent(payload?.agent) } catch (error) { logger?.warn?.('agent tools attach failed: ' + (error?.message || error)) }
    return next()
  }, { global: true, prepend: true })
  // ── 速记本与质检：独立于任务账；速记只有用户手动转聚焦/转任务才进入执行链路。
  function notesPublic(s) {
    const stats = noteStats(s)
    const list = (s.notes || []).slice().sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0)).map(n => ({ ...n, taskTitle: n.taskId ? String((s.tasks || []).find(t => t.id === n.taskId)?.title || '') : '' }))
    return { notes: list, stats }
  }
  function qaPublic(s) {
    const qa = s.qa || { reports: [], signals: [], lastCheckedAt: 0, lastError: '' }
    return { reports: qa.reports || [], signals: qa.signals || [], lastCheckedAt: qa.lastCheckedAt || 0, lastError: qa.lastError || '', disclaimer: QA_DISCLAIMER, handbook: qa.handbook || [] }
  }
  async function fetchSecretaryEventsSince(sinceMs) {
    const sid = state.secretarySessionId
    const sc = ctx.get('sessionController')
    if (!sid || !sc || typeof sc.events !== 'function') return []
    const collected = []
    let beforeSeq
    for (let pageNo = 0; pageNo < 8; pageNo++) {
      const req = { address: { kind: 'session', sessionId: sid }, maxMessages: 500 }
      if (beforeSeq !== undefined) req.beforeSeq = beforeSeq
      const page = await sc.events(req, AbortSignal.timeout(12000))
      const records = ((page && page.records) || []).map(x => (x && x.event) || x).filter(Boolean)
      if (!records.length) break
      collected.unshift(...records)
      const first = records[0]
      if (Number(first.time || 0) > 0 && Number(first.time) < sinceMs) break
      if (!page.hasMore || !Number.isFinite(Number(first.seq))) break
      beforeSeq = Number(first.seq)
      if (Number(first.seq) <= 0) break
    }
    const seen = new Set()
    return collected.filter(e => { if (!e || !e.type) return false; if (e.seq !== undefined) { if (seen.has(e.seq)) return false; seen.add(e.seq) } return true }).sort((a, b) => (Number(a.seq) || 0) - (Number(b.seq) || 0))
  }
  const noteDelegating = new Set()
  const noteSent = new Set()
  const NOTE_PENDING_LIMIT = 30
  const QA_SAMPLE_RUNNING = new Set()
  async function runQaBucket(key, options = {}) {
    await load()
    const range = qaBucketRange(key)
    if (!range) throw Object.assign(new Error('质检窗口格式不对'), { status: 400 })
    const qa = pruneQa(state, Date.now())
    const existing = qa.reports.find(r => r.key === key)
    if (existing && existing.state === 'done' && !options.force) return existing
    if (QA_SAMPLE_RUNNING.has(key)) return existing || null
    QA_SAMPLE_RUNNING.add(key)
    try {
      const events = await fetchSecretaryEventsSince(range.start)
      const sliced = sliceBucket(events, range.start, range.end)
      const effects = effectsDigest(state, range.start, range.end)
      effects.judgeSummaries = judgeSummaries(state, range.start, range.end)
      effects.idleSignals = qaIdleSignalLines(state, range.start, range.end)
      const idleFindings = qaIdleFindings(state, range.start, range.end, key)
      const det = detectSignals(sliced.turns, { tasks: state.tasks })
      if (!sliced.turns.length && !sliced.pending.length && !idleFindings.length && !options.force) return null
      const base = { key, label: qaBucketLabel(key), start: range.start, end: range.end, checkedAt: Date.now(), turnCount: sliced.turns.length, pendingTurns: sliced.pending.map(t => ({ turn: t.turn, startedAt: t.start })), calls: sliced.turns.reduce((n, t) => n + t.calls.length, 0), errors: sliced.turns.reduce((n, t) => n + t.errors.length, 0), durationMs: sliced.turns.reduce((n, t) => n + t.durationMs, 0), signals: det.signals.slice(0, 12), effects: effects.lines.slice(0, 8), source: 'secretary-session', mode: 'shadow' }
      let verdict = { verdict: 'ok', findings: [] }
      let judge = 'rules'
      let error = ''
      let judgeError = ''
      const qaStats = {}
      if (sliced.turns.length && !options.skipJudge) {
        try {
          const input = '请质检以下窗口。\n' + buildQaReviewInput(base, sliced.turns, det, effects)
          for (let attempt = 0; attempt < 2; attempt++) {
            let timer = null
            let text
            try {
              text = await Promise.race([
                callModel([{ role: 'user', text: attempt === 0 ? input : input + '\n\n上次回复不是合法 JSON。请只返回严格 JSON 对象，不要 Markdown、不要解释。' }], QA_REVIEW_SYSTEM, qaStats, { noTools: true, maxTokens: 1400 }),
                new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('质检模型超时')), 120000); timer.unref?.() })
              ])
            } finally { if (timer) clearTimeout(timer) }
            const { verdict: parsed, reason } = parseQaVerdictDetailed(text)
            if (parsed) { verdict = parsed; judge = 'model'; error = ''; judgeError = ''; break }
            judgeError = reason || '评审返回的不是合法 JSON'
            error = '评审解析失败（' + judgeError + '），本次只保留规则检查'
            logger?.warn?.('qa judge non-JSON output attempt=' + (attempt + 1) + ' chars=' + String(text || '').length + ' reason=' + judgeError + ' head=' + String(text || '').slice(0, 160).replace(/\s+/g, ' '))
          }
        } catch (e) { error = String(e?.message || e) }
      }
      const findings = []
      for (const f of verdict.findings) {
        if (f.kind === '工具故障') continue
        const cited = f.evidence || ''
        const turnsMatch = sliced.turns.filter(t => !f.turn || t.turn === f.turn)
        if (!turnsMatch.length) continue
        findings.push({ ...f, at: sliced.turns.find(t => t.turn === f.turn)?.start || range.start, windowKey: key })
      }
      const faultGroups = new Map()
      for (const e of sliced.turns.flatMap(t => t.errors.map(err => ({ ...err, turn: t.turn, at: err.at || t.start })))) {
        const gk = e.name + '|' + e.error
        const g = faultGroups.get(gk) || { turns: [], at: e.at, name: e.name, error: e.error }
        if (!g.turns.includes(e.turn)) g.turns.push(e.turn)
        faultGroups.set(gk, g)
      }
      for (const g of faultGroups.values()) findings.push({ level: 'high', kind: '工具故障', turn: g.turns[0], at: g.at, evidence: 'turn ' + g.turns.join('、') + '：工具 ' + g.name + ' 报错「' + g.error + '」', why: '这是运行环境或工具注册问题，不是秘书话术问题。', suggestion: '先查该工具是否已注册、挂载和可用，再考虑提示词。', windowKey: key })
      findings.push(...idleFindings)
      findings.sort((a, b) => (a.level === 'high' ? 0 : 1) - (b.level === 'high' ? 0 : 1))
      const level = findings.some(f => f.level === 'high') ? 'high' : findings.length ? 'soft' : 'ok'
      const judged = qaStats.model ? qaStats : await resolveInternalModelSettings()
      const modelLabel = judged.provider + '/' + judged.model + '（' + (judged.modelSource || judged.source || '') + (judged.effort || judged.reasoningEffort ? '/' + (judged.effort || judged.reasoningEffort) : '') + '）'
      const report = { ...base, state: 'done', verdict: level, judge, findings: findings.slice(0, 6), handbook: Array.isArray(verdict.handbook) ? verdict.handbook.slice(0, 3) : [], error, judgeError, model: modelLabel, modelProvider: judged.provider, modelName: judged.model, modelReasoningEffort: judged.effort || judged.reasoningEffort || '', modelSource: judged.modelSource || judged.source || '' }
      await mutate(s => {
        pruneQa(s, Date.now())
        s.qa.reports = (s.qa.reports || []).filter(r => r.key !== key).concat([report]).sort((a, b) => a.start - b.start).slice(-8)
        if (!Array.isArray(s.qa.handbook)) s.qa.handbook = []
        const known = new Set(s.qa.handbook.map(c => handbookCandidateKey(c.text)))
        for (const cand of report.handbook || []) {
          const dedupe = handbookCandidateKey(cand.text)
          if (known.has(dedupe)) continue
          known.add(dedupe)
          s.qa.handbook.push({ id: 'hc-' + randomUUID().slice(0, 8), section: cand.section, text: cand.text, evidence: cand.evidence || '', turn: cand.turn == null ? null : cand.turn, windowKey: key, state: 'pending', createdAt: Date.now() })
        }
        s.qa.handbook = s.qa.handbook.slice(-40)
        syncHandbookCards(s)
        if (idleFindings.length) addActionLedger(s, { key: 'qa-idle:' + key, title: '质检发现秘书复核空转：' + key, source: '值班质检', tier: 'inapp', reason: idleFindings.map(f => f.evidence).join('；').slice(0, 400), evidence: '依据：质检窗口 ' + key + ' 的确定性规则检查' })
        s.qa.lastCheckedAt = Date.now(); s.qa.lastError = ''
      })
      return report
    } catch (e) {
      const msg = String(e?.message || e)
      await mutate(s => { pruneQa(s, Date.now()); s.qa.lastCheckedAt = Date.now(); s.qa.lastError = msg }).catch(() => {})
      logger?.warn?.('qa bucket failed: ' + msg)
      throw e
    } finally { QA_SAMPLE_RUNNING.delete(key) }
  }
  async function runQaRecent(options = {}) {
    const now = Date.now()
    const curKey = qaBucketKey(now)
    await load()
    const candidates = []
    for (let i = 1; i <= 8; i++) candidates.push(qaBucketKey(now - i * QA_BUCKET_MS))
    candidates.sort((a, b) => Number(qaBucketRange(a).start) - Number(qaBucketRange(b).start))
    const done = []
    const qa = state.qa || { reports: [] }
    for (const key of candidates) {
      if ((qa.reports || []).some(r => r.key === key && r.state === 'done')) continue
      const r = await runQaBucket(key, options)
      if (r) done.push(r)
      if (!options.all && done.length >= 3) break
    }
    if (options.all) {
      try { const cur = await runQaBucket(curKey, options); if (cur && cur.state === 'done' && cur.turnCount > 0) done.push(cur); else if (cur && cur.pendingTurns && cur.pendingTurns.length) { const strip = JSON.parse(JSON.stringify(cur)); strip.state = 'live'; await mutate(s => { pruneQa(s); s.qa.reports = s.qa.reports.filter(r => r.key !== curKey).concat([strip]).sort((a, b) => a.start - b.start).slice(-8) }) } } catch (e) { logger?.warn?.('qa current bucket failed: ' + String(e?.message || e)) }
    }
    return done
  }
  // 每 2 分钟看一次：上一个半小时窗口到点后尽快评审；每次进程启动补一次最近遗漏的非空窗口。
  let qaBootCatchup = false
  let qaAutoRunning = false
  const qaTimerHandle = setInterval(() => { if (!loaded || qaAutoRunning) return; const now = Date.now(); const prevKey = qaBucketKey(now - QA_BUCKET_MS); const qa = state.qa || {}; const reports = qa.reports || []; const boot = !qaBootCatchup; qaBootCatchup = true; const due = boot || (now % QA_BUCKET_MS <= 4 * 60000 && !reports.some(r => r.key === prevKey)); if (!due) return; qaAutoRunning = true; void runQaRecent({}).catch(error => logger?.warn?.('qa background failed: ' + String(error?.message || error))).finally(() => { qaAutoRunning = false }) }, 60000)
  qaTimerHandle.unref?.()
  try { ctx.effect(() => () => clearInterval(qaTimerHandle), 'dsh-personal-agent: QA half-hour review') } catch {}
  async function ovWriteHandbook(content) {
    const res = await fetch(OV_BASE + '/api/v1/content/write', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ uri: HANDBOOK_URI, content, mode: 'replace', wait: true }), signal: AbortSignal.timeout(15000) })
    const body = await res.json().catch(() => null)
    if (!res.ok || !body || body.status === 'error') throw new Error((body && body.error && body.error.message) || ('OpenViking HTTP ' + res.status))
    return body
  }
  async function decideHandbookCandidate(id, decision, options = {}) {
    const qa = state.qa || {}
    const cand = (qa.handbook || []).find(c => c.id === id)
    if (!cand) throw Object.assign(new Error('这条手册候选不存在或已经处理过'), { status: 404 })
    if (decision !== 'dismiss' && decision !== 'accept') throw Object.assign(new Error('未知操作'), { status: 400 })
    if (cand.state !== 'pending') return { ok: true, handbook: state.qa.handbook, unchanged: true }
    if (decision === 'accept' && !options.skipHandbook) {
      const oldContent = await ovRead(HANDBOOK_URI)
      if (!oldContent) throw new Error('OpenViking 里还没有手册正文，暂时不能追加')
      const nextContent = appendHandbookCandidate(oldContent, cand.section, cand.text)
      if (!nextContent) throw new Error('手册里找不到「' + cand.section + '」小节，请先检查手册结构')
      if (nextContent !== oldContent) await ovWriteHandbook(nextContent)
      handbookMemo = { text: '', at: 0, ok: false }
    }
    cand.state = decision === 'accept' ? 'accepted' : 'dismissed'; cand.decidedAt = Date.now()
    await mutate(s => { syncHandbookCards(s) })
    return { ok: true, handbook: state.qa.handbook, unchanged: false }
  }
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
            case 'state': { await mutate(s => { syncHandbookCards(s) }); await ensureSecretarySession(); send(response, 200, { ok: true, state: stripState(state), secretarySessionId: state.secretarySessionId || '', pipeline: pipelineSnapshot() }); return }
            case 'pipeline': { await load(); send(response, 200, { ok: true, pipeline: pipelineSnapshot() }); return }
            case 'recheck': { await load(); await enqueueMergeCheck(String(body.id || '')); send(response, 200, { ok: true, pipeline: pipelineSnapshot() }); return }
            case 'ovMemories': { try { const r = await ovMemories(body); send(response, 200, { ok: true, ...r }); } catch (error) { send(response, 200, { ok: false, error: error?.message || String(error), items: [] }); } return }
            case 'ovSearch': { try { const r = await ovSearch(body); send(response, 200, { ok: true, ...r }); } catch (error) { send(response, 200, { ok: false, error: error?.message || String(error), items: [] }); } return }
            case 'ovRead': { try { const text = await ovRead(body.uri); send(response, 200, { ok: true, text }); } catch (error) { send(response, 200, { ok: false, error: error?.message || String(error), text: '' }); } return }
            case 'ovProfile': { try { const text = await ovProfile(); send(response, 200, { ok: true, text }); } catch (error) { send(response, 200, { ok: false, error: error?.message || String(error), text: '' }); } return }
            case 'ovSummary': { try { const summary = await ovSummary(); send(response, 200, { ok: true, summary }); } catch (error) { send(response, 200, { ok: false, error: error?.message || String(error), summary: null }); } return }
            case 'ovRecall': { try { const r = await ovRecall(body); send(response, 200, { ok: true, ...r }); } catch (error) { send(response, 200, { ok: false, error: error?.message || String(error), entries: [] }); } return }
            case 'modelOptions': { await load(); try { send(response, 200, { ok: true, ...(await modelOptions(body)) }); } catch (error) { send(response, 200, { ok: false, error: error?.message || String(error), target: 'worker', current: resolveWorkerModelSettings(), workerCurrent: resolveWorkerModelSettings(), providers: [], models: [], efforts: [], presets: [] }); } return }
            case 'workspace': { await load(); send(response, 200, { ok: true, workspace: resolveWorkspace() }); return }
            case 'briefGet': { await load(); const key = String(body.streamId || body.stream || body.taskId || body.projectId || '').trim(); if (!key && body.list) { send(response, 200, { ok: true, projects: (state.streams || []).map(st => ({ id: st.id, title: st.title, brief: ensureBrief(st), activity: briefActivityOf(state, st) })) }); return } const st = findBriefStream(key); if (!st) { send(response, 200, { ok: false, error: '没找到项目' }); return } send(response, 200, { ok: true, stream: { id: st.id, title: st.title }, brief: ensureBrief(st), activity: briefActivityOf(state, st) }); return }
            case 'briefSave': { try { await load(); const key = String(body.streamId || body.stream || body.taskId || body.projectId || '').trim(); const st0 = findBriefStream(key) || (body.newProject ? ensureStream(state, String(body.newProject)) : null); if (!st0) throw Object.assign(new Error('没找到项目'), { status: 400 }); await mutate(s => { const st = streamOf(s, st0.id); const patch = body.patch && typeof body.patch === 'object' ? body.patch : body; delete patch.stream; delete patch.projectId; delete patch.newProject; applyBriefPatch(s, st, patch, { updatedBy: 'user', source: '工作台设置' }) }); send(response, 200, { ok: true, brief: ensureBrief(st0), state: stripState(state) }); } catch (error) { send(response, error?.status || 500, { ok: false, error: error?.message || String(error), state: stripState(state) }); } return }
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
            case 'workerModelSave': { try { const r = await saveWorkerModel(body); send(response, 200, { ok: true, ...r, state: stripState(state) }); } catch (error) { send(response, error?.status === 400 ? 200 : (error?.status || 500), { ok: false, error: error?.message || String(error), state: stripState(state) }); } return }
            case 'decide': { await mutate(s => { const d = s.decisions.find(x => x.id === body.id); const before = d && d.status; resolveDecision(s, body.id, body.value); if (d) { const chosen = (d.options || []).find(o => o.value === body.value); d.answers = chosen ? [chosen.label] : []; if (before !== 'resolved') { const pst = (d.streamId && streamOf(s, d.streamId)) || activeBriefStream(); if (pst) { try { applyBriefPatch(s, pst, { decisions: [{ key: 'decision:' + d.id, text: ('用户决定：' + String(d.title || '').replace(/[？?]$/, '') + ' → ' + String(chosen ? chosen.label : body.value)).slice(0, 120), source: '用户决定:' + d.id, by: 'user' }] }, { updatedBy: 'user', source: '用户决定:' + d.id, autoCompact: true }) } catch {} } } } }); await resolvePendingAsks(); await enforceDecisions(); send(response, 200, { ok: true, state: stripState(state) }); return }
            case 'park': { await mutate(s => parkDecision(s, body.id)); send(response, 200, { ok: true, state: stripState(state) }); return }
            case 'copyStart': { const t = state.tasks.find(x => x.id === body.id); if (!t) { send(response, 200, { ok: false, error: '没找到任务' }); return } try { const record = await startCopyMergeWork(t); send(response, 200, { ok: !!record, copyMerge: record || null }); } catch (error) { send(response, 200, { ok: false, error: error?.message || String(error) }); } return }
            case 'copyObserve': { await load(); const t = state.tasks.find(x => x.id === body.id); if (!t) { send(response, 200, { ok: false, error: '没找到任务' }); return } try { const observation = await observeCopyMergeDelivery(t); send(response, 200, { ok: !!observation, observation }); } catch (error) { send(response, 200, { ok: false, error: error?.message || String(error) }); } return }
            case 'copyMerge': { await load(); const t = state.tasks.find(x => x.id === body.id); if (!t) { send(response, 200, { ok: false, error: '没找到任务' }); return } try { const answer = (state.tasks || []).find(x => x.owner === 'human' && x.kind === 'decision' && x.status === 'done' && x.answerValue && x.parentTaskId === t.id && String(x.sourceRef || '').startsWith('copy-merge:')); const choice = body.conflictChoice || answer?.answerValue || config.copyMergeConflictChoice; const result = await deliverCopyMergeWork(t, typeof choice === 'function' ? undefined : choice); send(response, 200, { ok: !!result?.ok, result }); } catch (error) { send(response, 200, { ok: false, error: error?.message || String(error) }); } return }
            case 'ingest': { let created = null; await mutate(s => { const t = makeTaskFromSource(String(body.source || 'mock'), { title: body.title, detail: body.detail, ref: body.ref, goal: body.goal, steps: body.steps }); if (Array.isArray(body.blockedBy)) t.blockedBy = body.blockedBy.map(String).filter(Boolean); t.id = 't' + Date.now() + Math.floor(Math.random() * 1000); const key = String(body.projectId || body.streamId || body.stream || '').trim(); if (key) { const st = streamOf(s, key) || (s.streams || []).find(x => x.title === key); if (st) t.streamId = st.id } ensureTaskShape(t); s.tasks.push(t); created = t }); if (created && body.mode !== 'todo') { created.state = 'doing'; created.flag = 'run'; created.flagText = '运行中'; created.sub = String(body.sub || '刚接入，开始执行'); try { await dispatchTask(created, '') } catch (error) { await mutate(s => { const t = s.tasks.find(x => x.id === created.id); if (t) { t.flag = 'wait'; t.flagText = '未启动'; t.error = String(error?.message || error).slice(0, 200) } }) } } send(response, 200, { ok: true, task: created, state: stripState(state) }); return }

            case 'humanAnswer': {
              const at = Date.now()
              let result = null
              await mutate(s => {
                const h = s.tasks.find(x => x.id === body.id && x.owner === 'human'); if (!h || h.status !== 'open') return
                const wantValue = String(body.value ?? '')
                if (h.kind === 'suggestion' && wantValue === 'later') {
                  // 「先放着」不是处理完：卡片收起为搁置、任务保留可恢复，不记反馈、不通知秘书。
                  const deferred = deferHumanTask(s, h.id, at)
                  if (deferred) result = { deferred: true, task: deferred }
                  return
                }
                const r = answerHumanTask(s, body.id, body.value, at); if (!r) return
                result = { parent: r.parent, answer: r.answer, task: h, cardId: h.source?.adapter === HANDBOOK_CARD_SOURCE ? String(h.source.ref || '') : '' }
                if (h.kind === 'suggestion' && h.source?.adapter !== HANDBOOK_CARD_SOURCE) {
                  const av = r.answer && r.answer.value
                  const fb = av === 'never' ? 'never' : av === 'reject' ? 'reject' : av === 'accept' ? 'accept' : 'other'
                  try { recordSuggestionFeedback(s, h, fb, at, { userExplicitNever: body.userExplicitNever === true }) } catch (error) { logger?.warn?.('suggestion feedback failed: ' + (error?.message || error)) }
                }
                if (h.decisionId) { const d = s.decisions.find(x => x.id === h.decisionId); if (d && !d.memAnswered) { const chosen = (d.options || []).find(o => o.value === (h.options || []).find(o2 => o2.value === body.value)?.value) || null; resolveDecision(s, d.id, chosen ? chosen.value : body.value); if (chosen) d.answers = [chosen.label] } }
                recordConversationDecisionFromAnswer(s, result)
              })
              if (result && result.deferred) { send(response, 200, { ok: true, state: stripState(state), answered: false, deferred: true }); return }
              if (result && result.cardId) {
                const decision = String((result.answer && result.answer.value) || '') === 'accept' ? 'accept' : 'dismiss'
                try { await decideHandbookCandidate(String(result.cardId).replace(HANDBOOK_CARD_ID_PREFIX, ''), decision); await mutate(s => { syncHandbookCards(s) }) } catch (error) { send(response, 200, { ok: false, error: error?.message || String(error), state: stripState(state) }); return }
                send(response, 200, { ok: true, state: stripState(state), answered: true, notified: false }); return
              }
              if (result) {
                await resolvePendingAsks()
                const answerValue = String((result.answer && result.answer.value) || '')
                const parentTask = result.parent
                const cardKind = String(result.task && result.task.kind || '')
                const reviewState = String(parentTask && parentTask.review && parentTask.review.state || '')
                const isReviewCard = cardKind === 'decision' && !!parentTask && parentTask.owner !== 'human' && (reviewState === 'advise' || reviewState === 'skipped')
                const isSuggestionAccept = cardKind === 'suggestion' && answerValue !== 'reject' && answerValue !== 'never' && answerValue !== 'later'
                if (isSuggestionAccept && result.task && result.task.streamId) { await mutate(st => { const pst = streamOf(st, result.task.streamId); if (!pst) return; try { applyBriefPatch(st, pst, { decisions: [{ key: 'suggestion:' + result.task.id, text: ('采纳建议：' + String(result.task.title || '').slice(0, 100)), source: '用户采纳建议:' + result.task.id, by: 'user' }] }, { updatedBy: 'user', source: '用户采纳建议:' + result.task.id, autoCompact: true }) } catch {} }) }
                if (isSuggestionAccept && result.task && !result.task.streamId) { await mutate(st => { const pst = activeBriefStream(); if (!pst) return; try { applyBriefPatch(st, pst, { decisions: [{ key: 'suggestion:' + result.task.id, text: ('采纳建议：' + String(result.task.title || '').slice(0, 100)), source: '用户采纳建议:' + result.task.id, by: 'user' }] }, { updatedBy: 'user', source: '用户采纳建议:' + result.task.id, autoCompact: true }) } catch {} }) }
                if (isReviewCard) {
                  // 这张卡问的是「任务怎么收尾」，按选项直接收尾，不能把决定当问题发回 Worker 重做。
                  if (answerValue === 'accept') {
                    let acceptedIds = []
                    let okTask = null
                    await mutate(st => { const cur = st.tasks.find(x => x.id === parentTask.id); if (cur && (cur.state === 'doing' || cur.state === 'done')) { const res = acceptTaskGroup(st, cur); okTask = cur; acceptedIds = res.accepted.map(x => x.id) } })
                    if (okTask) { for (const id of acceptedIds) scheduleRetrospective(id); try { await notifySecretaryOfAcceptance(acceptedIds) } catch (error) { logger?.warn?.('acceptance notice failed: ' + (error?.message || error)) } }
                  } else if (answerValue === 'rework') {
                    try { await followupWorker(parentTask, '用户看了你的交付「' + parentTask.title + '」后选择退回修改，请补齐后按固定四行重新汇报。', { skipEvent: true }) } catch (error) { await mutate(st => { const pt = st.tasks.find(x => x.id === parentTask.id); if (pt) { pt.flag = 'wait'; pt.flagText = '未启动'; pt.sub = '继续失败'; pt.error = '继续执行失败：' + (error?.message || String(error)).slice(0, 160) } }) }
                  }
                } else if (isSuggestionAccept) {
                  // 采纳建议卡：卡片已收起，交给人生搭子核对是否已落实，再决定派 Worker 或问用户；绝不直接派活。
                  let notice = { notified: false, reason: 'not-attempted' }
                  try { notice = await notifySecretaryOfSuggestionAccepted(result.task.id) } catch (error) { logger?.warn?.('suggestion notice failed: ' + (error?.message || error)); notice = { notified: false, reason: 'delivery-failed' } }
                  result.notice = notice
                } else if (parentTask && !isReviewClosed(parentTask) && result.answer && answerValue && answerValue !== 'later') {
                  try { await followupWorker(parentTask, '用户回答了你的问题「' + result.task.title + '」：' + result.answer.label + '。请按这个回答继续把任务做完。', { skipEvent: true }) } catch (error) { await mutate(st => { const pt = st.tasks.find(x => x.id === parentTask.id); if (pt) { pt.flag = 'wait'; pt.flagText = '未启动'; pt.sub = '继续失败'; pt.error = '继续执行失败：' + (error?.message || String(error)).slice(0, 160) } }) }
                }
              }
              send(response, 200, { ok: true, state: stripState(state), answered: !!result, notified: !!(result && result.notice && result.notice.notified), noticeReason: result && result.notice ? result.notice.reason || '' : '' }); return
            }
            case 'retroRun': { await load(); const outcome = await runRetrospective(body.id, !!body.force); send(response, 200, { ok: true, outcome, state: stripState(state) }); return }
            case 'retroBackfill': { const out = await runRetroBackfill({ ids: body.ids, limit: body.limit, intervalMs: body.intervalMs }); send(response, 200, { ...out, state: stripState(state) }); return }
            case 'suggestionFeedback': { await mutate(s => { const t = s.tasks.find(x => x.id === body.id && x.kind === 'suggestion'); if (t) recordSuggestionFeedback(s, t, body.feedback || 'other', Date.now(), { userExplicitNever: body.userExplicitNever === true }) }); send(response, 200, { ok: true, state: stripState(state) }); return }
            case 'suggestionFeedbackFix': { let fixed = null; await mutate(s => { fixed = repairSuggestionRejectRecords(s, Date.now(), { taskIds: Array.isArray(body.taskIds) ? body.taskIds : [] }) }); send(response, 200, { ok: true, ...fixed, state: stripState(state) }); return }
            case 'projectSedimentBackfill': { try { await load(); let out = null; await mutate(s => { const key = String(body.streamId || body.stream || body.projectId || '').trim(); const st = (key && (streamOf(s, key) || (s.streams || []).find(x => x.title === key))) || null; if (!st) throw Object.assign(new Error('没找到项目'), { status: 400 }); out = backfillProjectSediment(s, st, { attach: body.attach !== false, exclude: Array.isArray(body.exclude) ? body.exclude : [], keywords: Array.isArray(body.keywords) ? body.keywords : undefined }); if (Array.isArray(body.removeOpenQuestions) && body.removeOpenQuestions.length) { const drop = new Set(body.removeOpenQuestions.map(x => String(x).trim()).filter(Boolean)); const stale = ensureBrief(st).openQuestions.filter(q => drop.has(String(q.text || '').trim())); if (stale.length) { const before = ensureBrief(st).openQuestions.length; applyBriefPatch(s, st, { openQuestions: stale.map(q => ({ text: q.text, active: false })) }, { updatedBy: 'user', source: '清理已证伪的过时问题', autoCompact: true }); out.removedQuestions = before - ensureBrief(st).openQuestions.length } } }); send(response, 200, { ok: true, ...out, state: stripState(state) }); } catch (error) { send(response, error?.status || 500, { ok: false, error: error?.message || String(error), state: stripState(state) }); } return }
            case 'humanTaskDismiss': { let dismissed = false; await mutate(s => { const t = s.tasks.find(x => x.id === body.id && x.owner === 'human' && x.status === 'open'); if (!t) return; t.status = 'done'; t.state = 'done'; t.flag = 'done'; t.flagText = '已收起'; t.sub = '已收起（不发消息，不记建议反馈）'; t.dismissedAt = Date.now(); addTaskEvent(s, t.id, 'dismissed', { at: Date.now(), key: 'dismissed:' + Date.now() }); dismissed = true }); send(response, 200, { ok: true, dismissed, state: stripState(state) }); return }
            case 'humanTaskDefer': { let deferred = null; await mutate(s => { deferred = deferHumanTask(s, body.id, Date.now()) }); send(response, 200, { ok: true, deferred: !!deferred, state: stripState(state) }); return }
            case 'humanTaskRestore': { let restored = null; await mutate(s => { restored = restoreHumanTask(s, body.id, Date.now()) }); send(response, 200, { ok: true, restored: !!restored, state: stripState(state) }); return }
            case 'humanTaskRead': { await load(); const t = state.tasks.find(x => x.id === body.id); send(response, 200, { ok: true, task: t || null }); return }
            case 'revertLearning': { let entry = null; await mutate(s => { const log = Array.isArray(s.learningLog) ? s.learningLog : []; entry = log.find(x => x.applied && (x.name || '') === String(body.name || '')) || null; }); if (!entry) { send(response, 200, { ok: false, error: '没有找到可回退的自动学习记录' }); return } try { if (entry.before) { await writeLocalSkill(localSkillsDir(), entry.name, entry.before) } else { await deleteLocalSkill(localSkillsDir(), entry.name) } await mutate(s => { const e = (s.learningLog || []).find(x => x === entry || (x.applied && x.name === entry.name && x.at === entry.at)); if (e) { e.applied = false; e.revertedAt = Date.now() } const t = s.tasks.find(x => x.id === entry.taskId); if (t && Array.isArray(t.learning)) { t.learning = t.learning.map(l => (l.ref && l.ref === entry.ref) ? { ...l, reverted: true, applied: false } : l) } addTaskEvent(s, entry.taskId, 'learned', { at: Date.now(), reverted: true, name: entry.name, key: 'reverted:' + entry.name + ':' + Date.now() }) }); send(response, 200, { ok: true, state: stripState(state) }) } catch (error) { send(response, 200, { ok: false, error: error?.message || String(error), state: stripState(state) }) } return }
            case 'shelveTask': { let shelved = null; await mutate(s => { const t = s.tasks.find(x => x.id === body.id); if (t && t.state === 'doing' && t.flag === 'wait') { t.state = 'shelved'; t.flag = 'wait'; t.flagText = '已搁置'; t.sub = '先放一放，想管时再重新执行'; t.shelvedAt = Date.now(); t.finishedAt = Date.now(); addTaskEvent(s, t.id, 'closed', { at: Date.now(), reason: 'shelved', key: 'closed:shelved' }); shelved = t } }); if (shelved) { try { await ensureDeliveryScheduler(deliveryKeyOf(shelved)) } catch (error) { logger?.warn?.('delivery scheduler after shelve failed: ' + (error?.message || error)) } } send(response, 200, { ok: true, state: stripState(state) }); scheduleRetrospective(body.id); return }

            case 'streamSave': { let saved = null; try { await mutate(s => { const title = String(body.title || '').trim().slice(0, 40); let st = body.id ? streamOf(s, body.id) : null; if (!st && title) st = ensureStream(s, title); if (!st) return; if (title) st.title = title; const patch = {}; if (body.goal !== undefined) patch.goal = String(body.goal || '').slice(0, 200); st.updatedAt = Date.now(); if (Object.keys(patch).length) applyBriefPatch(s, st, patch, { updatedBy: 'user', source: '工作台设置' }); ensureBrief(st); saved = st }); send(response, 200, { ok: true, stream: saved, brief: saved ? ensureBrief(saved) : null, state: stripState(state) }); } catch (error) { send(response, 200, { ok: false, error: error?.message || String(error), state: stripState(state) }); } return }
            case 'streamStartNext': { let stTask = null; try { stTask = await startStreamNext(body.id) } catch (error) { logger?.warn?.('streamStartNext failed: ' + (error?.message || error)) } send(response, 200, { ok: true, taskId: stTask ? stTask.id : '', state: stripState(state) }); return }
            case 'taskSetStream': { await mutate(s => { const t = s.tasks.find(x => x.id === body.id); if (t) { const before = t.streamId || ''; let nextId = ''; if (body.streamId || body.projectId) { const st = streamOf(s, String(body.streamId || body.projectId)); if (st) nextId = st.id } if (nextId) t.streamId = nextId; else delete t.streamId; if (before !== nextId) { t.streamAssignedBy = body.by || 'user'; t.streamAssignedAt = Date.now(); addTaskEvent(s, t.id, 'stream-changed', { at: Date.now(), from: before || null, to: nextId || null, by: body.by || 'user', note: String(body.note || '').slice(0, 120) }); const st = nextId ? streamOf(s, nextId) : null; if (st) { try { const b = ensureBrief(st); const auto = briefLinksOf(s, st); b.links.sessions = Array.from(new Set([...(b.links.sessions || []), ...auto.sessions])).slice(-20); b.links.files = Array.from(new Set([...(b.links.files || []), ...auto.files])).slice(0, 20); b.links.tasks = auto.tasks } catch {} } } } }); send(response, 200, { ok: true, state: stripState(state) }); return }
            case 'setWait': { await mutate(s => { const t = s.tasks.find(x => x.id === body.id); if (t) { const at = Number(body.waitAt || 0); if (at && at > Date.now()) { t.waitFor = String(body.waitFor || '外部条件').slice(0, 80); t.waitAt = at; t.flag = 'wait'; t.flagText = '等外部'; t.sub = '在等：' + t.waitFor + '，到点再提醒我看要不要继续'; t.error = ''; t.currentActivity = '' } else { delete t.waitAt; delete t.waitFor; if (t.flagText === '等外部') { t.flag = 'run'; t.flagText = '运行中'; t.sub = '在跑' } } } }); send(response, 200, { ok: true, state: stripState(state) }); return }
            case 'waitContinue': { let target = null; await mutate(s => { const t = s.tasks.find(x => x.id === body.id); if (t) { delete t.waitAt; delete t.waitFor; t.flag = 'run'; t.flagText = '运行中'; t.sub = '按你的意思继续执行'; target = t } }); if (target) { try { await followupWorker(target, '等待的外部条件应该已经满足，请继续把这件事做完并汇报。') } catch (error) { await mutate(s => { const t = s.tasks.find(x => x.id === body.id); if (t) { t.flag = 'wait'; t.flagText = '未启动'; t.sub = '继续失败'; t.error = '继续执行失败：' + (error?.message || String(error)).slice(0, 160) } }) } } send(response, 200, { ok: true, state: stripState(state) }); return }
            case 'focusAdd': { let item = null; await mutate(s => { item = addFocusItem(s, body.text, { streamId: body.streamId || '' }) }); send(response, 200, { ok: true, added: !!item, state: stripState(state) }); return }
            case 'focusRemove': { await mutate(s => { removeFocusItem(s, body.text) }); send(response, 200, { ok: true, state: stripState(state) }); return }
            case 'focusDone': { await mutate(s => { completeFocusItem(s, body.text) }); send(response, 200, { ok: true, state: stripState(state) }); return }
            case 'openDecision': { await mutate(s => { const d = s.decisions.find(x => x.id === body.id); if (d && d.status !== 'gate') d.status = 'open' }); send(response, 200, { ok: true, state: stripState(state) }); return }
            case 'closeReviewedTask': { const out = await closeReviewedTask(String(body.id || ''), { evidence: String(body.evidence || '') }); send(response, 200, { ok: true, ...out, state: stripState(state) }); return }
            case 'settleStaleJudgePending': { const out = await settleStaleJudgePending({ limit: Number(body.limit) || 5 }); send(response, 200, { ok: true, ...out, state: stripState(state) }); return }
            case 'acceptTask': { let acceptedIds = []; let okTask = null; await mutate(s => { const t = s.tasks.find(x => x.id === body.id); if (t && (t.state === 'doing' || t.state === 'done')) { const res = acceptTaskGroup(s, t); okTask = t; acceptedIds = res.accepted.map(x => x.id) } }); let notice = null; if (okTask) { for (const id of acceptedIds) scheduleRetrospective(id); try { notice = await notifySecretaryOfAcceptance(acceptedIds) } catch (error) { logger?.warn?.('acceptance notice failed: ' + (error?.message || error)); notice = { notified: false } } } send(response, 200, { ok: true, acceptedIds, notified: !!(notice && notice.notified), noticeReason: notice && notice.reason || '', state: stripState(state) }); return }
            case 'taskEffective': { let updated = null; let reason = ''; await mutate(s => { const t = s.tasks.find(x => x.id === body.id); if (!t) { reason = 'not-found'; return } if (!isTaskAccepted(t)) { reason = 'not-accepted'; return } const res = markDeliveryEffective(s, t, { evidence: body.evidence, method: body.method || 'verified', by: 'secretary' }); if (!res.updated.length) { reason = res.reason || 'not-confirmed'; return } updated = res.updated[0] }); send(response, updated ? 200 : 400, updated ? { ok: true, acceptedIds: updated ? deliveryTasksOf(state, updated).filter(isTaskEffective).map(t => t.id) : [], state: stripState(state) } : { ok: false, error: reason === 'not-accepted' ? '任务还没验收，不能标记已生效' : reason === 'not-found' ? '没找到任务' : '需要先核对生产已加载新代码并附上依据', state: stripState(state) }); return }
            case 'rerunTask': { let target = null; await mutate(s => { const t = s.tasks.find(x => x.id === body.id); if (t) { rerunTask(t); resetStepProgress(t); resetDeliveryState(t); target = t } }); if (target) { try { await dispatchTask(target, '上一次的结果用户没有通过验收，请根据下面的反馈重做并说明改了什么。') } catch (error) { await mutate(s => { const t = s.tasks.find(x => x.id === body.id); if (t) { t.flag = 'wait'; t.flagText = '未启动'; t.sub = '派活失败'; t.detail = 'Worker 启动失败：' + (error?.message || String(error)).slice(0, 200); t.error = t.detail } }) } } send(response, 200, { ok: true, state: stripState(state) }); return }
            case 'startTask': { let started = null; await mutate(async s => { const t = s.tasks.find(x => x.id === body.id); if (t) { t.state = 'doing'; t.flag = 'run'; t.flagText = '运行中'; t.sub = '刚开始执行'; t.error = ''; t.currentActivity = ''; t.progress = []; t.retries = 0; resetStepProgress(t); resetAcceptance(t); resetDeliveryState(t); if (!t.detail) t.detail = '已开始执行。'; started = t } }); if (started) { try { await dispatchTask(started, '') } catch (error) { await mutate(s => { const t = s.tasks.find(x => x.id === body.id); if (t) { t.flag = 'wait'; t.flagText = '未启动'; t.sub = '派活失败'; t.detail = 'Worker 启动失败：' + (error?.message || String(error)).slice(0, 200); t.error = t.detail } }) } } send(response, 200, { ok: true, state: stripState(state) }); return }
            case 'reopenTask': { let target = null; await mutate(s => { const t = s.tasks.find(x => x.id === body.id); if (t) { t.state = 'doing'; t.flag = 'run'; t.flagText = '运行中'; t.sub = '重新打开中'; t.error = ''; t.currentActivity = ''; t.progress = []; t.retries = 0; resetStepProgress(t); resetAcceptance(t); resetDeliveryState(t); t.detail = t.detail || '已重新打开，继续执行。'; target = t } }); if (target) { try { await dispatchTask(target, '用户重新打开了这个任务，请继续完成。') } catch (error) { await mutate(s => { const t = s.tasks.find(x => x.id === body.id); if (t) { t.flag = 'wait'; t.flagText = '未启动'; t.sub = '派活失败'; t.detail = 'Worker 启动失败：' + (error?.message || String(error)).slice(0, 200); t.error = t.detail } }) } } send(response, 200, { ok: true, state: stripState(state) }); return }
            case 'approve': { await mutate(s => { const a = s.approvals.find(x => x.id === body.id); if (a) approveApproval(s, a) }); await executeApprovedApprovals(); send(response, 200, { ok: true, state: stripState(state) }); return }
            case 'reject': { await mutate(s => { const a = s.approvals.find(x => x.id === body.id); if (a) rejectApproval(s, a) }); send(response, 200, { ok: true, state: stripState(state) }); return }
            case 'reapply': { await mutate(s => { const a = s.approvals.find(x => x.id === body.id); if (a) { const exp = new Date(Date.now() + 24 * 3600 * 1000); exp.setHours(18, 0, 0, 0); a.expiresAt = exp.toISOString(); a.expires = '明天 18:00' } }); send(response, 200, { ok: true, state: stripState(state) }); return }
            case 'undoHandled': { await mutate(s => { s.handled = s.handled.filter(h => h.id !== body.id) }); send(response, 200, { ok: true, state: stripState(state) }); return }
            case 'saveMemory': { send(response, 410, { ok: false, error: '记忆已统一交给 OpenViking，本插件不再写本地记忆' }); return }
            case 'addMemory': { send(response, 410, { ok: false, error: '记忆已统一交给 OpenViking，本插件不再写本地记忆' }); return }
            case 'deleteMemory': { send(response, 410, { ok: false, error: '记忆已统一交给 OpenViking，本插件不再写本地记忆；如需删除请到 OpenViking 里删' }); return }
            case 'memoryConfirm': { send(response, 410, { ok: false, error: '记忆已统一交给 OpenViking，本插件不再写本地记忆' }); return }
            case 'taskDecision': { let decision = null; await mutate(s => { decision = addConversationDecision(s, String(body.id || ''), { text: String(body.text || '').trim().slice(0, 1600), quote: String(body.quote || '').trim().slice(0, 1600), source: String(body.source || '用户明确口径'), key: String(body.key || ''), at: Number(body.at) || Date.now(), by: 'user' }) }); send(response, 200, { ok: !!decision, decision, state: stripState(state) }); return }
            case 'taskFeedback': {
              const text = String(body.text || '').trim()
              await load()
              const target = (state.tasks || []).find(x => x.id === body.id)
              if (!text) { send(response, 200, { ok: false, error: '反馈内容不能为空', state: stripState(state) }); return }
              if (!target || target.owner === 'human' || !(awaitingAcceptance(target) || pendingSecretaryReview(target))) { send(response, 200, { ok: false, error: '只有等你验收或等秘书复核的任务才能反馈给 Worker', state: stripState(state) }); return }
              try { await followupWorker(target, '这一轮没有通过验收或发现缺口，反馈如下：' + text + '。请按反馈修改，完成后重新按固定四行汇报。') } catch (error) { await mutate(s => { const t = s.tasks.find(x => x.id === body.id); if (t) { t.flag = 'wait'; t.flagText = '未启动'; t.sub = '反馈发送失败'; t.detail = '反馈没能送达 Worker：' + (error?.message || String(error)).slice(0, 160); t.error = t.detail } }) }
              send(response, 200, { ok: true, state: stripState(state) }); return
            }
            case 'settings': { await mutate(async s => { const g = s.gateSettings; const gateBounds = { quietStart: [0, 23, '安静时段开始必须是 0–23 的整数'], quietEnd: [0, 23, '安静时段结束必须是 0–23 的整数'], cooldownMin: [0, 1440, '两次提醒至少间隔必须是 0–1440 的整数'], dailyLimit: [0, 100, '一天最多主动弹必须是 0–100 的整数'] }; for (const k of Object.keys(gateBounds)) { if (body[k] === undefined) continue; const n = Number(body[k]); const [min, max, message] = gateBounds[k]; if (!Number.isInteger(n) || n < min || n > max) throw Object.assign(new Error(message), { status: 400 }); g[k] = n } processReminders(s); if (body.workspace !== undefined) { const w = String(body.workspace || '').trim(); if (w.startsWith('/')) { try { await fs.mkdir(w, { recursive: true }); s.workspace = w } catch (error) { throw Object.assign(new Error('工作区目录无法创建：' + (error?.message || error)), { status: 400 }) } } else throw Object.assign(new Error('工作区必须是绝对路径'), { status: 400 }) } }); send(response, 200, { ok: true, state: stripState(state) }); return }
            case 'consultEnd': { try { const r = await finishConsultation(String(body.id || ''), { byUser: true }); send(response, 200, { ok: true, ...r, state: stripState(state) }); } catch (error) { send(response, error?.status || 500, { ok: false, error: error?.message || String(error), state: stripState(state) }); } return }
            case 'consultNoticeRetry': { const delivered = await flushConsultationNotices({ reason: 'manual-retry' }); send(response, 200, { ok: true, delivered, state: stripState(state) }); return }
            case 'suggestionNoticeRetry': { const delivered = await flushSuggestionNotices(); send(response, 200, { ok: true, delivered, state: stripState(state) }); return }
            case 'reviewReject': { let rejected = null; await mutate(s => {
              const t = s.tasks.find(x => x.id === body.id)
              if (!t || t.acceptedBy !== 'secretary') return
              rejected = recordReviewRejection(s, t, body.reason || '你要求这类任务以后先问你')
              t.state = 'doing'; t.flag = 'done'; t.flagText = '待验收'; t.sub = '你驳回了秘书的收尾，等你验收'
              delete t.acceptedAt; delete t.acceptedBy; delete t.doneAt; delete t.effectiveAt; delete t.effectiveMethod; delete t.effectiveEvidence; delete t.effectiveNote; delete t.effectiveBy; delete t.acceptNotifiedAt; delete t.acceptNoticeKey; delete t.acceptNote
              t.review = { ...(t.review || {}), state: 'advise', rejectedBy: 'user', reason: String(body.reason || '你要求这类任务以后先问你').slice(0, 300) }
              addTaskEvent(s, t.id, 'review-rejected', { at: Date.now(), key: 'review-rejected:' + String(t.review?.id || t.id) })
              addActionLedger(s, { key: 'review-reject:' + t.id, title: '你驳回了秘书的收尾：' + t.title, source: '你的验收', tier: 'inapp', reason: '你要求同类任务以后先问你，这次回到待验收。', evidence: '依据：复核 ' + String(t.review?.id || t.id) })
            }); send(response, 200, { ok: true, rejected, state: stripState(state) }); return }
            case 'reviewRejectUndo': { let undone = false; await mutate(s => { undone = undoReviewRejection(s, String(body.id || '')) }); send(response, 200, { ok: true, undone, state: stripState(state) }); return }
            case 'consultStart': { try { const r = await startConsultation({ specialty: body.specialty, topic: body.topic, resumeId: body.resumeId }); send(response, 200, { ok: true, ...r, state: stripState(state) }); } catch (error) { send(response, error?.status || 500, { ok: false, error: error?.message || String(error), state: stripState(state) }); } return }
            case 'consultList': { send(response, 200, { ok: true, items: await listConsultations(), state: stripState(state) }); return }
            case 'doneTasks': { await load(); const groups = doneTasksByDay(state); const rowOf = (x) => doneTaskRow(x.task, x.doneAt, state); send(response, 200, { ok: true, today: groups.today.map(rowOf), earlier: groups.earlier.map(rowOf), days: groups.days.map(d => ({ date: d.date, label: d.label, weekday: d.weekday, count: d.count, rows: d.rows.map(rowOf) })) }); return }
            case 'doneArtifact': {
              await load()
              const t = (state.tasks || []).find(x => x && x.id === body.id)
              const rawPath = doneArtifactPath(body.path)
              const path = rawPath ? resolve(rawPath) : ''
              const roots = t && doneTaskAdmissible(state, t) ? doneArtifactsOf(t).map(a => resolve(a.path)) : []
              if (!path || !roots.some(root => path === root || path.startsWith(root + '/'))) { send(response, 200, { ok: false, error: '这份产物暂时打不开' }); return }
              try {
                const st = await fs.stat(path)
                if (st.isDirectory()) {
                  const items = (await fs.readdir(path, { withFileTypes: true })).slice(0, 40).map(x => ({ name: x.name, path: path + '/' + x.name, isFile: x.isFile() }))
                  send(response, 200, { ok: true, title: '产物位置', items }); return
                }
                if (!/\.(md|txt|html|json|yml|yaml|log|cjs|mjs|js)$/i.test(path)) { send(response, 200, { ok: false, error: '这份产物暂时打不开' }); return }
                send(response, 200, { ok: true, title: String(body.label || '看交付说明'), text: (await fs.readFile(path, 'utf8')).slice(0, 12000) })
              } catch (error) { send(response, 200, { ok: false, error: '这份产物暂时打不开' }) }
              return
            }
            case 'notesList': { await load(); send(response, 200, { ok: true, ...notesPublic(state), state: stripState(state) }); return }
            case 'noteAdd': { const at = Date.now(); let r = null; try { await mutate(s => { r = addNote(s, { text: body.text, source: 'user' }, at) }); } catch (error) { send(response, error?.status || 400, { ok: false, error: error?.message || String(error) }); return } if (!r) { send(response, 200, { ok: false, error: '写点什么再记下', ...notesPublic(state), state: stripState(state) }); return } send(response, 200, { ok: true, duplicate: !!r.duplicate, note: r.note, ...notesPublic(state), state: stripState(state) }); return }
            case 'noteDone': { let r = null; await mutate(s => { r = completeNote(s, String(body.id || ''), Date.now()) }); if (!r) { send(response, 200, { ok: false, error: '没找到这条速记', ...notesPublic(state), state: stripState(state) }); return } send(response, 200, { ok: true, ...notesPublic(state), state: stripState(state) }); return }
            case 'noteRestore': { let r = null; await mutate(s => { r = restoreNote(s, String(body.id || ''), Date.now()) }); if (!r) { send(response, 200, { ok: false, error: '没找到这条速记', ...notesPublic(state), state: stripState(state) }); return } send(response, 200, { ok: true, ...notesPublic(state), state: stripState(state) }); return }
            case 'noteRemove': { let removed = false; await mutate(s => { removed = removeNote(s, String(body.id || '')) }); if (!removed) { send(response, 200, { ok: false, error: '没找到这条速记', ...notesPublic(state), state: stripState(state) }); return } send(response, 200, { ok: true, ...notesPublic(state), state: stripState(state) }); return }
            case 'noteEdit': { const id0 = String(body.id || ''); const cleaned = cleanNoteText(body.text); if (!findNote(state, id0)) { await load(); if (!findNote(state, id0)) { send(response, 200, { ok: false, error: '没找到这条速记', ...notesPublic(state), state: stripState(state) }); return } } if (!cleaned) { send(response, 200, { ok: false, error: '写点什么再保存', ...notesPublic(state), state: stripState(state) }); return } let r = null; await mutate(s => { r = updateNote(s, id0, { text: body.text }, Date.now()) }); if (!r) { send(response, 200, { ok: false, error: '没找到这条速记', ...notesPublic(state), state: stripState(state) }); return } send(response, 200, { ok: true, note: r, ...notesPublic(state), state: stripState(state) }); return }
            case 'noteToFocus': { let r = null; await mutate(s => { r = promoteNoteToFocus(s, String(body.id || ''), Date.now()) }); if (!r || !r.ok) { send(response, 200, { ok: false, error: (r && r.error) || '没找到这条速记', ...notesPublic(state), state: stripState(state) }); return } send(response, 200, { ok: true, note: findNote(state, String(body.id || '')), ...notesPublic(state), state: stripState(state) }); return }
            case 'noteDelegate': { await load(); const id0 = String(body.id || ''); const n0 = findNote(state, id0); const fail = (error) => send(response, 200, { ok: false, error, ...notesPublic(state), state: stripState(state) }); if (!n0) { fail('没找到这条速记'); return } if (n0.status === 'done' || n0.status === 'tasked') { fail('这条已经划掉或转成任务了'); return } if (noteDelegating.has(id0) || noteSent.has(id0)) { fail('这条已经发给搭子了，等它回你'); return } noteDelegating.add(id0); try { await chatSend('【速记本 · 请你去办】' + n0.text + '\n（这条是我从速记本一键交给你的，请判断并推进；需要我拍板时再问我。）'); noteSent.add(id0); await mutate(s => { removeNote(s, id0) }); send(response, 200, { ok: true, removed: id0, ...notesPublic(state), state: stripState(state) }) } catch (error) { fail('没送到人生搭子：' + String(error?.message || error)) } finally { noteDelegating.delete(id0) } return }
            case 'noteToTask': { let r = null; await mutate(s => {
              const note = findNote(s, String(body.id || ''))
              if (!note || note.status === 'done') return
              if (note.taskId) return
              const title = cleanNoteText(note.text).split('\n')[0].slice(0, 80) || '速记转来的任务'
              const at = Date.now()
              const t = makeTaskFromSource('note', { title, detail: note.text, ref: note.id, at })
              ensureTaskShape(t)
              s.tasks.push(t)
              linkNoteToTask(s, note.id, t.id, at)
              r = t
            }); if (!r) { send(response, 200, { ok: false, error: '这条速记不存在、已划掉或已经转过任务了', ...notesPublic(state), state: stripState(state) }); return } send(response, 200, { ok: true, task: r, ...notesPublic(state), state: stripState(state) }); return }
            case 'qaReport': { await mutate(s => { syncHandbookCards(s) }); const qa = qaPublic(state); const active = qa.reports.filter(r => r.state === 'done').slice().sort((a, b) => b.start - a.start); const weekly = active.slice(-14).flatMap(r => r.findings || []).map(f => ({ kind: f.kind, level: f.level, evidence: f.evidence, why: f.why, suggestion: f.suggestion, at: f.at, windowKey: f.windowKey })); send(response, 200, { ok: true, ...qa, windows: active, latest: active[0] || null, findings: weekly.slice(-12) }) ; return }
            case 'qaSample': { const key = String(body.key || ''); const out = await runQaBucket(key, { force: !!body.force, forceJudge: !!body.force }); await mutate(s => { syncHandbookCards(s) }); send(response, 200, { ok: true, report: out, ...qaPublic(state), state: stripState(state) }); return }
            case 'qaRun': { const out = await runQaRecent({ all: !!body.all, force: !!body.force, forceJudge: !!body.force }); await mutate(s => { syncHandbookCards(s) }); send(response, 200, { ok: true, created: out.length, reports: out, ...qaPublic(state), state: stripState(state) }); return }
            case 'qaReportAck': { await mutate(s => { const k = String(body.key || ''); for (const r of (s.qa.reports || [])) if (r.key === k) r.ackAt = Date.now(); const id = String(body.findingKey || ''); for (const r of (s.qa.reports || [])) for (const f of (r.findings || [])) if (id && (f.windowKey + '|' + f.kind + '|' + f.turn) === id) f.feedback = body.feedback === 'false_positive' ? 'false_positive' : 'useful' }) ; send(response, 200, { ok: true, ...qaPublic(state), state: stripState(state) }); return }
            case 'handbookDecide': { await load(); const out = await decideHandbookCandidate(String(body.id || ''), String(body.decision || '')); send(response, 200, { ok: true, ...qaPublic(state), ...out, state: stripState(state) }); return }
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

  // restart-button resumes sessions after app readiness (startDelayMs). Poll during the
  // recovery wait, and keep watching for a late report / pending auto-continue until it expires.
  const judgePendingTimer = setInterval(() => {
    if (!loaded) return
    for (const t of (state.tasks || [])) {
      if (!t || isReviewClosed(t) || !t.review || t.review.judgePending !== true || t.review.verdict) continue
      if (Number(t.review.judgeAttempts || 0) > REVIEW_JUDGE_MAX_RETRY) continue
      const key = 'pa-review-' + t.id + '-' + (t.finishedAt || 0)
      if (reviewJudgeRetryTimers.has(key) || reviewNotifying.has(key)) continue
      void enqueueJudge(t.id).catch(error => logger?.warn?.('judge pending poll failed: ' + (error?.message || error)))
    }
  }, 60000)
  judgePendingTimer.unref?.()
  try { ctx.effect(() => () => clearInterval(judgePendingTimer), 'dsh-personal-agent: judge pending poll') } catch {}
  let retroCatchupDone = false
  const retroCatchupTimer = setInterval(() => {
    if (!loaded || retroCatchupDone) return
    retroCatchupDone = true
    void runRetroBackfill({ limit: 2, intervalMs: 1000 }).catch(error => logger?.warn?.('retro catchup failed: ' + (error?.message || error)))
      .finally(() => clearInterval(retroCatchupTimer))
  }, 60000)
  retroCatchupTimer.unref?.()
  try { ctx.effect(() => () => clearInterval(retroCatchupTimer), 'dsh-personal-agent: silent retro catchup') } catch {}
  const recoveryTimer = setInterval(() => {
    if (!loaded) { void load().catch(error => logger?.warn?.('load state failed: ' + (error?.message || error))); return }
    if ((state.consultations || []).some(c => c.status === 'ended' && c.notifiedAt == null)) void flushConsultationNotices({ reason: 'restart-recovery' }).catch(error => logger?.warn?.('consult notice retry failed: ' + (error?.message || error)))
    if ((state.tasks || []).some(t => t && t.kind === 'suggestion' && t.status === 'done' && t.suggestionNoticePending === true && !t.suggestionNoticeKey)) void flushSuggestionNotices().catch(error => logger?.warn?.('suggestion notice retry failed: ' + (error?.message || error)))
    const now = Date.now()
    const lateWatch = now - bootAt < RECOVERY_LATE_WATCH_MS
    void reconcileRunningTasks().catch(error => logger?.warn?.('restart reconcile failed: ' + (error?.message || error)))
      .then(outcome => { if (!lateWatch && outcome && outcome.pending && outcome.pending.length === 0 && outcome.resend.length === 0) clearInterval(recoveryTimer) })
  }, 2000)
  recoveryTimer.unref?.()
  try { ctx.effect(() => () => clearInterval(recoveryTimer), 'dsh-personal-agent: restart recovery poll') } catch {}
  try { ctx.effect(() => () => reminderTracker.stop(), 'dsh-personal-agent: secretary turn reminder') } catch {}
  try { ctx.effect(() => () => { detachAgentTools() }, 'dsh-personal-agent: agent tools') } catch {}
}
