/**
 * DSH profile preset guard, browser half.
 *
 * Adds one page under Settings that shows the latest check result for the
 * profile's saved agent presets against the shipped templates, with a manual
 * "check now" button and a "send test email" button.
 */
window.__ModuleLoader__.load({
  id: '@yf-river/dsh-profile-guard',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useRef, useState } = React
    const primitives = require('@deepseek-ai/dsh-client-ui-primitives')

    const NS = 'profile-guard'
    const ROUTE = '/plugin/profile-guard'

    const zh = {
      'page.title': 'Profile 配置体检',
      'page.description': '把 profile 中保存的 agent preset 与当前 DSH 内置模板逐项比对，发现缺失或改名的插件行并通过邮件告警。',
      'action.check': '立即检查',
      'action.testNotify': '发送测试邮件',
      'state.ok': '未发现配置漂移',
      'state.problem': '发现配置漂移',
      'state.idle': '尚未检查',
      'metrics.checked': '已检查 preset',
      'metrics.problems': '发现问题的 preset',
      'metrics.lastRun': '最近检查',
      'metrics.profile': 'Profile 目录',
      'metrics.template': '模板目录',
      'notify.on': '邮件告警已开启',
      'notify.off': '邮件告警未开启',
      'notify.sent': '测试邮件已发送',
      'notify.failed': '测试邮件发送失败',
      'notify.disabled': '邮件告警未开启，请先在配置中启用',
      'problems.title': '发现的问题',
      'problems.empty': '当前没有发现问题。',
      'problem.missing': '缺失行',
      'problem.renamed': '包名不一致',
      'problem.configDrift': '配置项缺失',
      'problem.extra': '多余行',
      'error.load': '读取体检结果失败',
      'error.unauthorized': '当前页面未通过认证，无法读取体检结果。',
      'tip.mail': '发现问题时按通道发送邮件；同一问题集合默认每天提醒一次。',
    }
    const en = {
      'page.title': 'Profile preset guard',
      'page.description': 'Compares saved agent presets in the profile with the installed DSH templates and emails alerts when plugin rows go missing or are renamed.',
      'action.check': 'Check now',
      'action.testNotify': 'Send test email',
      'state.ok': 'No drift found',
      'state.problem': 'Drift found',
      'state.idle': 'Not checked yet',
      'metrics.checked': 'Presets checked',
      'metrics.problems': 'Presets with problems',
      'metrics.lastRun': 'Last check',
      'metrics.profile': 'Profile directory',
      'metrics.template': 'Template directory',
      'notify.on': 'Email alerts enabled',
      'notify.off': 'Email alerts disabled',
      'notify.sent': 'Test email sent',
      'notify.failed': 'Test email failed',
      'notify.disabled': 'Email alerts are disabled in configuration',
      'problems.title': 'Problems found',
      'problems.empty': 'No problems are currently found.',
      'problem.missing': 'Missing rows',
      'problem.renamed': 'Renamed packages',
      'problem.configDrift': 'Missing config keys',
      'problem.extra': 'Extra rows',
      'error.load': 'Could not load guard result',
      'error.unauthorized': 'This page is not authenticated, so it cannot read the guard result.',
      'tip.mail': 'Email alerts are sent when drift is found; the same problem set repeats at most once per day by default.',
    }

    const CSS = `
.pg-page{display:flex;flex-direction:column;gap:16px;max-width:760px}
.pg-head{display:flex;flex-direction:column;gap:6px}
.pg-title{font-size:15px;line-height:22px;color:var(--dsw-alias-label-primary);font-weight:600}
.pg-desc{font-size:13px;line-height:20px;color:var(--dsw-alias-label-secondary)}
.pg-card{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 14px;border:.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-layer-1)}
.pg-actions{display:flex;gap:8px;flex-wrap:wrap}
.pg-status{display:flex;align-items:center;gap:8px;font-size:13px;line-height:20px;color:var(--dsw-alias-label-secondary);min-width:0}
.pg-dot{flex:none;width:8px;height:8px;border-radius:50%;background:var(--dsw-alias-state-success-primary)}
.pg-dot[data-status='problem']{background:var(--dsw-alias-state-error-primary)}
.pg-meta{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}
.pg-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(180px,100%),1fr));gap:10px}
.pg-metric{display:flex;flex-direction:column;gap:4px;padding:12px 14px;border:.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-layer-1);min-width:0}
.pg-label{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}
.pg-value{font-size:16px;line-height:24px;color:var(--dsw-alias-label-primary);font-weight:600;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.pg-sub{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.pg-section{display:flex;flex-direction:column;gap:8px}
.pg-section-title{font-size:13px;line-height:20px;color:var(--dsw-alias-label-primary);font-weight:600}
.pg-problem{padding:10px 14px;border:.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-layer-1);display:flex;flex-direction:column;gap:4px}
.pg-problem-name{font-size:13px;line-height:20px;color:var(--dsw-alias-label-primary);font-weight:600}
.pg-problem-line{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.pg-empty{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}
.pg-error{font-size:12px;line-height:18px;color:var(--dsw-alias-state-error-primary)}
.pg-tip{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}
`

    function formatTime(timestamp) {
      if (typeof timestamp !== 'number') return '—'
      const date = new Date(timestamp)
      const pad = value => String(value).padStart(2, '0')
      return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
    }

    function ProfileGuardPage({ t }) {
      const [snapshot, setSnapshot] = useState(null)
      const [error, setError] = useState(null)
      const [busy, setBusy] = useState(false)
      const [notifyBusy, setNotifyBusy] = useState(false)
      const [notifyNote, setNotifyNote] = useState(null)
      const mounted = useRef(true)

      useEffect(() => () => { mounted.current = false }, [])

      const load = (method) => {
        if (method === 'POST') setBusy(true)
        fetch(method === 'POST' ? `${ROUTE}/check` : ROUTE, { method, cache: 'no-store', credentials: 'same-origin' })
          .then(async (response) => {
            if (response.status === 401 || response.status === 403) {
              if (mounted.current) setError(t('error.unauthorized'))
              return
            }
            if (!response.ok) {
              if (mounted.current) setError(t('error.load'))
              return
            }
            const body = await response.json()
            if (!mounted.current) return
            setError(null)
            if (method === 'POST') {
              setSnapshot(prev => ({ ...(prev ?? {}), config: prev?.config ?? body.config ?? null, report: body.report ?? null, lastRunAt: body.lastRunAt ?? null, lastNotify: body.notify ?? null }))
            } else {
              setSnapshot(body)
            }
          })
          .catch(() => { if (mounted.current) setError(t('error.load')) })
          .finally(() => { if (mounted.current) setBusy(false) })
      }

      useEffect(() => {
        load('GET')
        const timer = window.setInterval(() => load('GET'), 10000)
        return () => window.clearInterval(timer)
      }, [])

      const testNotify = () => {
        setNotifyBusy(true)
        setNotifyNote(null)
        fetch(`${ROUTE}/notify-test`, { method: 'POST', cache: 'no-store', credentials: 'same-origin' })
          .then(async (response) => {
            if (!mounted.current) return
            if (response.status === 409) { setNotifyNote(t('notify.disabled')); return }
            if (!response.ok) { setNotifyNote(t('notify.failed')); return }
            const body = await response.json()
            setNotifyNote(body.ok ? t('notify.sent') : t('notify.failed'))
          })
          .catch(() => { if (mounted.current) setNotifyNote(t('notify.failed')) })
          .finally(() => { if (mounted.current) setNotifyBusy(false) })
      }

      const report = snapshot?.report ?? null
      const problems = Array.isArray(report?.problems) ? report.problems : []
      const status = report === null ? 'idle' : problems.length > 0 ? 'problem' : 'ok'
      const statusText = status === 'problem' ? t('state.problem') : status === 'ok' ? t('state.ok') : t('state.idle')
      const notify = snapshot?.config?.notify ?? null

      const metric = (label, value, sub) => h(
        'div', { className: 'pg-metric' },
        h('div', { className: 'pg-label' }, label),
        h('div', { className: 'pg-value' }, value),
        sub === undefined || sub === null ? null : h('div', { className: 'pg-sub' }, sub),
      )

      const problemLines = (problem) => {
        const lines = []
        if (Array.isArray(problem.missing) && problem.missing.length > 0) lines.push([t('problem.missing'), problem.missing.join('、')])
        if (Array.isArray(problem.renamed) && problem.renamed.length > 0) lines.push([t('problem.renamed'), problem.renamed.join('；')])
        if (Array.isArray(problem.configDrift) && problem.configDrift.length > 0) lines.push([t('problem.configDrift'), problem.configDrift.join('；')])
        if (Array.isArray(problem.extra) && problem.extra.length > 0) lines.push([t('problem.extra'), problem.extra.join('、')])
        return lines
      }

      return h(
        'div', { className: 'pg-page' },
        h('div', { className: 'pg-head' },
          h('div', { className: 'pg-title' }, t('page.title')),
          h('div', { className: 'pg-desc' }, t('page.description')),
        ),
        h('div', { className: 'pg-card' },
          h('div', { className: 'pg-status' },
            h('i', { className: 'pg-dot', 'data-status': status }),
            h('span', null, statusText),
            snapshot?.lastRunAt === null || snapshot?.lastRunAt === undefined ? null : h('span', { className: 'pg-meta' }, `${t('metrics.lastRun')} ${formatTime(snapshot.lastRunAt)}`),
          ),
          h('div', { className: 'pg-actions' },
            h(primitives.Button, { onClick: () => load('POST'), disabled: busy }, t('action.check')),
            h(primitives.Button, { onClick: testNotify, disabled: notifyBusy || notify?.enabled !== true }, t('action.testNotify')),
          ),
        ),
        h('div', { className: 'pg-sub' },
          notify?.enabled === true
            ? `${t('notify.on')}（${notify.channel === 'wecom-mail' ? 'WeCom 邮件' : notify.channel} → ${Array.isArray(notify.target) ? notify.target.join(', ') : notify.target}）`
            : t('notify.off'),
          notifyNote === null ? null : ` · ${notifyNote}`,
        ),
        error === null ? null : h('div', { className: 'pg-error' }, error),
        h('div', { className: 'pg-grid' },
          metric(t('metrics.checked'), String(report?.checked ?? '—'), snapshot?.config?.profileDir ?? null),
          metric(t('metrics.problems'), String(problems.length), snapshot?.lastNotify?.kind ? `${snapshot.lastNotify.kind} · ${snapshot.lastNotify.ok ? 'ok' : 'failed'}` : null),
          metric(t('metrics.template'), snapshot?.config?.templateDir === null || snapshot?.config?.templateDir === undefined ? '—' : '已找到', null),
        ),
        h('div', { className: 'pg-section' },
          h('div', { className: 'pg-section-title' }, t('problems.title')),
          problems.length === 0
            ? h('div', { className: 'pg-empty' }, t('problems.empty'))
            : problems.map(problem => h(
                'div', { key: problem.preset, className: 'pg-problem' },
                h('div', { className: 'pg-problem-name' }, problem.preset),
                ...problemLines(problem).map(([label, value], index) => h('div', { key: index, className: 'pg-problem-line' }, `${label}：${value}`)),
              )),
        ),
        h('div', { className: 'pg-tip' }, t('tip.mail')),
      )
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'profile-guard: dictionaries')
        ctx.effect(() => {
          if (typeof document === 'undefined') return undefined
          const id = '@yf-river/dsh-profile-guard/page.css'
          if (document.querySelector(`style[data-plugin-css=${JSON.stringify(id)}]`) !== null) return undefined
          const tag = document.createElement('style')
          tag.dataset.plugin = '@yf-river/dsh-profile-guard'
          tag.dataset.pluginCss = id
          tag.textContent = CSS
          document.head.appendChild(tag)
          return () => { tag.remove() }
        }, 'profile-guard: stylesheet')
        ctx.slots.inject('settings.section', () => {
          const t = ctx.locale.bind(NS)
          return ctx.slots.register({
            name: 'settings.section',
            id: 'profile-guard',
            order: 92,
            locale: NS,
            label: () => t('page.title'),
            inject: () => ({ t }),
          }, ProfileGuardPage)
        })
      },
    }
  },
})
