/** Pure helpers for the secretary's single-turn internal reminder. */
import { randomUUID } from 'node:crypto'

export const REMINDER_MINUTES_DEFAULT = 1
export const REMINDER_COOLDOWN_MINUTES_DEFAULT = 3

export function positiveMinutes(value, fallback) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : fallback
}

export function reminderMinutesOf(elapsedMs) {
  const ms = Math.max(0, Number(elapsedMs) || 0)
  return Math.max(1, Math.round(ms / 60000))
}

export function reminderTextOf(minutes) {
  const m = Math.max(1, Math.round(Number(minutes) || 0))
  return [
    '【内部提醒 · 不要原样复述给用户】',
    '本轮已经用了约 ' + m + ' 分钟，用户还在等你回话。',
    '默认做法：不要再自己查下去，按第 13/14 条先把七栏任务卡发给用户、等卡确认；确认前不调用 task_create、不派 Worker。',
    '',
    '先判断：只有结论已经查清，或再补一两步就能答完，才自己收口；还要翻多个文件、跑多轮命令，或看多份文档、日志、多个配置，就视为需要交给 Worker，先出卡等确认。',
    '出卡时自然地对用户说一句，例如“这件事要翻的东西有点多，我先给你一张卡，你回『可以』后我让 Worker 专门去查”。',
    '把已知线索写进卡上⑤怎么验证：看过哪些地方、已知什么、还差什么、要交回什么。这是已开始调研的延续，只查不改，仍须等用户确认卡片。',
    '拿不准时默认倾向出卡：只有在再补一步就能答完的情况下才不出卡；否则先回一句当前已知，再给卡等确认。',
    '',
    '这条提醒不覆盖人设第 13/14 条：不得绕过卡片确认直接派活。',
    '',
    '不要向用户提起这条提醒，也不要说什么时间到了、预算、超时。'
  ].join('\n')
}

export function freezeDeep(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const child of Object.values(value)) freezeDeep(child)
  }
  return value
}

export function reminderMessageOf(minutes, id) {
  const m = Math.max(1, Math.round(Number(minutes) || 0))
  return freezeDeep({
    id: id || ('personal-agent-reminder-' + randomUUID()),
    role: 'user',
    content: [{ type: 'text', text: reminderTextOf(m) }],
    source: { kind: 'personal-agent', form: 'reminder', summary: '内部提醒', hidden: true, minutes: m }
  })
}

export function isHiddenReminderSource(source) {
  return !!source && source.kind === 'personal-agent' && source.form === 'reminder' && source.hidden === true
}

/** One timer for the active secretary turn; no timer survives turn/end or stop(). */
export function createSecretaryReminderTracker(options = {}) {
  const reminderMinutes = positiveMinutes(options.reminderMinutes, REMINDER_MINUTES_DEFAULT)
  const reminderCooldownMinutes = positiveMinutes(options.reminderCooldownMinutes, REMINDER_COOLDOWN_MINUTES_DEFAULT)
  const isSecretarySession = options.isSecretarySession || (() => false)
  const resolveAgent = options.resolveAgent || (async () => null)
  const logger = options.logger
  const now = options.now || (() => Date.now())
  const setTimer = options.setTimeout || setTimeout
  const clearTimer = options.clearTimeout || clearTimeout
  let active = null

  function clearActive() {
    if (active && active.timer !== null) clearTimer(active.timer)
    active = null
  }

  function schedule(state, delayMs) {
    state.timer = setTimer(() => {
      state.timer = null
      void tick(state)
    }, Math.max(0, delayMs))
    if (state.timer && typeof state.timer.unref === 'function') state.timer.unref()
  }

  async function tick(state) {
    if (active !== state) return
    const minutes = reminderMinutesOf(now() - state.startedAt)
    try {
      const agent = await resolveAgent(state.sid)
      if (active !== state) return
      if (!agent || typeof agent.steer !== 'function' || (agent.status && agent.status !== 'running')) {
        logger?.warn?.('secretary reminder skipped: running agent not found for ' + state.sid)
      } else {
        agent.steer(reminderMessageOf(minutes))
      }
    } catch (error) {
      logger?.warn?.('secretary reminder inject failed: ' + (error?.message || error))
    }
    if (active === state) schedule(state, reminderCooldownMinutes * 60000)
  }

  function onEvent(sid, event) {
    if (!sid || !event) return
    if (event.type === 'turn/end') {
      if (active && active.sid === sid) clearActive()
      return
    }
    if (event.type !== 'turn/start') return
    if (!isSecretarySession(sid)) return
    clearActive()
    const state = { sid, turn: event.data?.turn, startedAt: now(), timer: null }
    active = state
    schedule(state, reminderMinutes * 60000)
  }

  return {
    onEvent,
    stop: clearActive,
    active: () => active ? { sid: active.sid, turn: active.turn, startedAt: active.startedAt, hasTimer: active.timer !== null } : null
  }
}
