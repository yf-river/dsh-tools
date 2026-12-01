/**
 * Session seal, browser half.
 *
 * Adds one Session action — seal the current volume — and the small progress
 * surface it needs while the Host rebuilds the log.
 *
 * The Client does not compute anything: it names the Session, shows which stage
 * the Host is on, then opens the new volume. Everything durable (the smaller
 * log, the volume chain, the pin, the archive) is the Host half's work.
 */
window.__ModuleLoader__.load({
  id: '@yf-river/dsh-session-seal',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useRef, useState } = React
    const store = require('@deepseek-ai/dsh-client-store')

    /** Locale namespace for this plugin's own copy. */
    const NS = 'session-seal'
    /** Host route that performs a seal. */
    const ROUTE = '/plugin/session-seal'
    /** Stages the progress surface names, in the order the Host reaches them. */
    const STAGES = ['read', 'fold', 'build', 'move', 'retire']
    /** How long one stage is assumed to take before the surface advances on its own. */
    const STAGE_MS = 1600

    const zh = {
      'menu.seal': '封卷（另起一卷）',
      'menu.sealHint': '把当前会话切成新的一卷，历史保持不变',
      'progress.title': '正在封卷',
      'progress.stage.read': '读取历史日志',
      'progress.stage.fold': '折叠出可见历史',
      'progress.stage.build': '建立新的一卷',
      'progress.stage.move': '迁移置顶与位置',
      'progress.stage.retire': '归档上一卷',
      'progress.note': '会话很长时这一步需要几秒，请不要关闭页面。',
      'error.title': '这一卷没有封成',
      'error.BUSY': '这个会话正在运行，等它停下来再封卷。',
      'error.NO_COMPACTION': '这一卷还没有压缩过，暂时没有可折叠的历史。等这一卷积累到自动压缩之后再封。',
      'error.NO_CHECKPOINT': '找不到压缩检查点，暂时不能封卷。',
      'error.NOTHING_TO_SEAL': '压缩之后还没跑完一轮，没有可封存的内容。',
      'error.NOT_FOUND': '找不到这个会话的日志。',
      'error.failed': '封卷失败，请重试。',
      'error.dismiss': '知道了',
    }
    const en = {
      'menu.seal': 'Seal this volume',
      'menu.sealHint': 'Start a fresh volume; the visible history is kept',
      'progress.title': 'Sealing',
      'progress.stage.read': 'Reading the log',
      'progress.stage.fold': 'Folding the visible history',
      'progress.stage.build': 'Building the new volume',
      'progress.stage.move': 'Moving the pin and position',
      'progress.stage.retire': 'Archiving the previous volume',
      'progress.note': 'A long Session takes a few seconds; keep this page open.',
      'error.title': 'Not sealed',
      'error.BUSY': 'This Session is running a turn. Seal it once the turn finishes.',
      'error.NO_COMPACTION': 'This volume has not been compacted yet, so there is no folded history to cut. Seal it once this volume reaches an automatic compaction.',
      'error.NO_CHECKPOINT': 'The compaction checkpoint is missing, so this Session cannot be sealed right now.',
      'error.NOTHING_TO_SEAL': 'No turn has finished since the last compaction, so there is nothing to seal.',
      'error.NOT_FOUND': 'The log for this Session is not stored.',
      'error.failed': 'Sealing failed. Try again.',
      'error.dismiss': 'Dismiss',
    }

    /** Stylesheet, theme tokens only. */
    const CSS = `
.ss-overlay{position:fixed;inset:0;display:flex;align-items:center;justify-content:center;background:color-mix(in srgb,#000 32%,transparent);z-index:70}
.ss-dialog{width:min(440px,calc(100vw - 40px));box-sizing:border-box;padding:18px;border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-overlay);border:.5px solid var(--dsw-alias-border-l2);box-shadow:0 16px 40px color-mix(in srgb,#000 32%,transparent)}
.ss-title{display:flex;align-items:center;gap:8px;font-size:14px;line-height:22px;font-weight:600;color:var(--dsw-alias-label-primary);margin-bottom:4px}
.ss-spinner{flex:none;width:12px;height:12px;box-sizing:border-box;border-radius:50%;border:1.5px solid var(--dsw-alias-border-l3);border-top-color:var(--dsw-alias-brand-primary);animation:ss-spin .8s linear infinite}
@keyframes ss-spin{to{transform:rotate(360deg)}}
.ss-steps{display:flex;flex-direction:column;gap:6px;margin:12px 0 10px}
.ss-step{display:flex;align-items:center;gap:8px;font-size:13px;line-height:20px;color:var(--dsw-alias-label-tertiary);transition:color 120ms var(--ds-ease-in-out,ease)}
.ss-step[data-state='active']{color:var(--dsw-alias-label-primary)}
.ss-step[data-state='done']{color:var(--dsw-alias-label-secondary)}
.ss-mark{flex:none;width:14px;text-align:center;font-variant-numeric:tabular-nums}
.ss-note{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary);margin-bottom:14px}
.ss-body{font-size:13px;line-height:20px;color:var(--dsw-alias-label-secondary);margin:4px 0 14px}
.ss-actions{display:flex;justify-content:flex-end;gap:8px}
.ss-button{display:inline-flex;align-items:center;justify-content:center;height:30px;padding:0 14px;border:none;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-brand-primary);color:#fff;font:inherit;font-size:13px;cursor:pointer;transition:opacity 120ms var(--ds-ease-in-out,ease)}
.ss-button:hover{opacity:.88}
.ss-button[data-variant='ghost']{background:transparent;color:var(--dsw-alias-label-secondary);border:.5px solid var(--dsw-alias-border-l2)}
.ss-error{font-size:13px;line-height:20px;color:var(--dsw-alias-state-error-primary);margin:4px 0 14px}
@media (prefers-reduced-motion:reduce){.ss-spinner{animation:none}.ss-step{transition:none}}
`

    /**
     * The floating progress/result surface.
     *
     * One component owns both because they are one gesture: the result replaces
     * the progress in place, and dismissing either clears the same record.
     * @param props - the in-flight seal record, its actions, and the translator.
     * @returns the overlay, or nothing while no seal is in flight.
     */
    function SealOverlay({ useRequest, settle, t }) {
      const request = useRequest((pending) => pending)
      const [stage, setStage] = useState(0)
      const requestId = request === null ? null : request.id

      // The Host answers in one request, so stage progress is elapsed-time based:
      // the surface must not sit on "reading" for the whole seal on a big log.
      useEffect(() => {
        if (requestId === null || request === null || request.phase !== 'running') return undefined
        setStage(0)
        const timer = window.setInterval(() => {
          setStage((current) => (current < STAGES.length - 1 ? current + 1 : current))
        }, STAGE_MS)
        return () => { window.clearInterval(timer) }
      }, [requestId, request === null ? null : request.phase])

      // Escape dismisses a finished surface but never cancels an in-flight seal:
      // the Host has already committed durable writes by the time it answers.
      useEffect(() => {
        if (request === null || request.phase === 'running') return undefined
        const onKey = (event) => {
          if (event.key === 'Escape') settle(null)
        }
        window.addEventListener('keydown', onKey)
        return () => { window.removeEventListener('keydown', onKey) }
      }, [request === null ? null : request.phase])

      if (request === null) return null
      if (request.phase === 'running') {
        return h('div', { className: 'ss-overlay' },
          h('div', { className: 'ss-dialog', role: 'dialog', 'aria-live': 'polite' },
            h('div', { className: 'ss-title' },
              h('span', { className: 'ss-spinner', 'aria-hidden': 'true' }),
              t('progress.title'),
            ),
            h('div', { className: 'ss-steps' }, STAGES.map((id, index) => h('div', {
              key: id,
              className: 'ss-step',
              'data-state': index < stage ? 'done' : index === stage ? 'active' : 'pending',
            },
            h('span', { className: 'ss-mark', 'aria-hidden': 'true' }, index < stage ? '✓' : '·'),
            t(`progress.stage.${id}`)))),
            h('div', { className: 'ss-note' }, t('progress.note')),
          ))
      }
      if (request.phase === 'error') {
        return h('div', { className: 'ss-overlay', onClick: (event) => {
          if (event.target === event.currentTarget) settle(null)
        } },
        h('div', { className: 'ss-dialog', role: 'alertdialog' },
          h('div', { className: 'ss-title' }, t('error.title')),
          h('div', { className: 'ss-error' }, request.message ?? t('error.failed')),
          h('div', { className: 'ss-actions' },
            h('button', {
              type: 'button',
              className: 'ss-button',
              onClick: () => settle(null),
            }, t('error.dismiss'))),
        ))
      }
      return null
    }

    /**
     * Mount the menu entry, the progress surface, and the post-seal navigation.
     * @param ctx - the Client root context.
     */
    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'session-seal: dictionaries')
      const t = ctx.locale.bind(NS)
      ctx.effect(() => {
        const element = document.createElement('style')
        element.dataset.plugin = NS
        element.textContent = CSS
        document.head.appendChild(element)
        return () => { element.remove() }
      }, 'session-seal: stylesheet')

      const openSession = (sessionId) => { ctx.get('uiWorkspace')?.openSession(sessionId) }
      const handle = store.createSnapshotStore(null)
      let sequence = 0
      const setRequest = (value) => { handle.set(value) }

      /**
       * Seal one Session, then open the new volume.
       *
       * Navigation runs here rather than in the response handler so the user's
       * click decides it: the result surface offers "open" and "stay".
       * @param sessionId - the Session to seal.
       * @param refresh - reloads the Session list after the Host's writes.
       */
      const seal = (sessionId, refresh) => {
        const id = ++sequence
        setRequest({ id, sessionId, phase: 'running' })
        void fetch(ROUTE, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({ sessionId }),
        })
          .then(async (response) => {
            const body = await response.json().catch(() => null)
            if (handle.getSnapshot()?.id !== id) return
            if (!response.ok) {
              const code = typeof body?.error === 'string' ? body.error : 'failed'
              setRequest({ id, sessionId, phase: 'error', message: t(`error.${code}`) })
              return
            }
            /* No result surface: sealing is one gesture and it ends in the new
               volume. The record is cleared so the overlay disappears, and the
               list is re-read so the sidebar already shows the new row. */
            setRequest(null)
            void Promise.resolve(refresh()).catch(() => {})
            if (typeof body?.newSessionId === 'string') openSession(body.newSessionId)
          })
          .catch(() => {
            if (handle.getSnapshot()?.id !== id) return
            setRequest({ id, sessionId, phase: 'error', message: t('error.failed') })
          })
        return id
      }

      ctx.slots.inject('shell.overlay', () => ctx.slots.register({
        name: 'shell.overlay',
        id: 'session-seal',
        locale: NS,
        inject: () => ({ hooks: { request: handle }, settle: setRequest, t }),
      }, SealOverlay))

      const sessions = ctx.get('sessions')
      const workspaces = ctx.get('workspaces')
      ctx.effect(() => ctx.contextMenus.register({
        id: 'session.seal',
        target: 'session',
        order: 350,
        observe: () => [workspaces.list],
        resolve: (target) => {
          // A sealed-away volume cannot be sealed again, and a running turn owns
          // the log; both would be refused by the Host, so neither is offered.
          if (workspaces.list.getSnapshot().archivedSessionIds.includes(target.sessionId)) return []
          const summary = sessions.list.getSnapshot().byId[target.sessionId]
          if (summary?.running === true) return []
          return [{
            id: 'seal',
            label: t('menu.seal'),
            icon: { key: 'workspace.archive' },
            run: () => {
              seal(target.sessionId, () => sessions.refresh())
            },
          }]
        },
      }), 'session-seal: menu action')

    }

    return {
      inject: ['contextMenus', 'slots', 'locale', 'sessions', 'workspaces'],
      apply,
    }
  },
})
