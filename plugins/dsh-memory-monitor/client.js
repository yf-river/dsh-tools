/**
 * DSH memory monitor, browser half.
 *
 * Adds one page under Settings that shows the Host's current heap and RSS, the
 * service cgroup totals, child-process RSS, and a short rolling history. The
 * page polls the Host route and can request an immediate sample.
 */
window.__ModuleLoader__.load({
  id: '@yf-river/dsh-memory-monitor',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useRef, useState } = React
    const primitives = require('@deepseek-ai/dsh-client-ui-primitives')

    const NS = 'memory-monitor'
    const ROUTE = '/plugin/memory-monitor'
    const POLL_MS = 5000

    const zh = {
      'page.title': '内存监控',
      'page.description': '查看 Host 进程的堆内存、常驻内存及子进程占用，帮助判断是否需要重启或调整堆上限。',
      'action.refresh': '立即采样',
      'action.testNotify': '发送测试通知',
      'notify.on': '已开启告警通知',
      'notify.off': '告警通知未开启',
      'notify.sent': '测试通知已发送',
      'notify.failed': '测试通知发送失败',
      'notify.disabled': '告警通知未开启，请先在配置中启用',
      'state.ok': '正常',
      'state.warn': '偏高',
      'state.critical': '临界',
      'metrics.heap': '堆内存',
      'metrics.rss': 'Host 常驻内存',
      'metrics.cgroup': '服务总内存',
      'metrics.children': '子进程内存',
      'metrics.childrenCount': '个子进程',
      'metrics.heapLimit': '堆上限',
      'metrics.uptime': '运行时间',
      'metrics.sampledAt': '最近采样',
      'metrics.delta': '较上次',
      'history.title': '最近采样',
      'history.empty': '还没有采样数据',
      'history.time': '时间',
      'history.heap': '堆',
      'history.rss': '常驻',
      'history.cgroup': '服务总内存',
      'history.children': '子进程',
      'error.load': '读取监控数据失败',
      'error.unauthorized': '当前页面未通过认证，无法读取监控数据。',
      'tip.polling': '每 5 秒自动刷新一次。',
    }
    const en = {
      'page.title': 'Memory monitor',
      'page.description': 'Shows the Host heap, resident memory, and child-process usage so you can judge whether a restart or a larger heap is needed.',
      'action.refresh': 'Sample now',
      'action.testNotify': 'Send test alert',
      'notify.on': 'Alerts enabled',
      'notify.off': 'Alerts disabled',
      'notify.sent': 'Test alert sent',
      'notify.failed': 'Test alert failed',
      'notify.disabled': 'Alerts are disabled in configuration',
      'state.ok': 'OK',
      'state.warn': 'High',
      'state.critical': 'Critical',
      'metrics.heap': 'Heap',
      'metrics.rss': 'Host resident memory',
      'metrics.cgroup': 'Service total',
      'metrics.children': 'Child processes',
      'metrics.childrenCount': 'child processes',
      'metrics.heapLimit': 'Heap limit',
      'metrics.uptime': 'Uptime',
      'metrics.sampledAt': 'Last sample',
      'metrics.delta': 'Since last',
      'history.title': 'Recent samples',
      'history.empty': 'No samples yet',
      'history.time': 'Time',
      'history.heap': 'Heap',
      'history.rss': 'RSS',
      'history.cgroup': 'Service total',
      'history.children': 'Children',
      'error.load': 'Could not load monitoring data',
      'error.unauthorized': 'This page is not authenticated, so it cannot read monitoring data.',
      'tip.polling': 'Refreshes automatically every 5 seconds.',
    }

    const CSS = `
.mem-page{display:flex;flex-direction:column;gap:16px;max-width:760px}
.mem-head{display:flex;flex-direction:column;gap:6px}
.mem-title{font-size:15px;line-height:22px;color:var(--dsw-alias-label-primary);font-weight:600}
.mem-desc{font-size:13px;line-height:20px;color:var(--dsw-alias-label-secondary)}
.mem-card{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 14px;border:.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-layer-1)}
.mem-actions{display:flex;gap:8px;flex-wrap:wrap}
.mem-status{display:flex;align-items:center;gap:8px;font-size:13px;line-height:20px;color:var(--dsw-alias-label-secondary);min-width:0}
.mem-dot{flex:none;width:8px;height:8px;border-radius:50%;background:var(--dsw-alias-state-success-primary)}
.mem-dot[data-status='warn']{background:var(--dsw-alias-state-warn-primary)}
.mem-dot[data-status='critical']{background:var(--dsw-alias-state-error-primary)}
.mem-meta{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}
.mem-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(180px,100%),1fr));gap:10px}
.mem-metric{display:flex;flex-direction:column;gap:4px;padding:12px 14px;border:.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-layer-1);min-width:0}
.mem-label{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}
.mem-value{font-size:16px;line-height:24px;color:var(--dsw-alias-label-primary);font-weight:600;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.mem-sub{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.mem-section{display:flex;flex-direction:column;gap:8px}
.mem-section-title{font-size:13px;line-height:20px;color:var(--dsw-alias-label-primary);font-weight:600}
.mem-table{width:100%;border-collapse:collapse;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.mem-table th,.mem-table td{padding:6px 8px;text-align:right;border-bottom:.5px solid var(--dsw-alias-border-l2);white-space:nowrap}
.mem-table th:first-child,.mem-table td:first-child{text-align:left}
.mem-table th{color:var(--dsw-alias-label-tertiary);font-weight:500}
.mem-table-wrap{overflow-x:auto;border:.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-layer-1)}
.mem-error{font-size:12px;line-height:18px;color:var(--dsw-alias-state-error-primary)}
.mem-tip{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}
`

    function formatBytes(bytes) {
      if (typeof bytes !== 'number' || !Number.isFinite(bytes)) return '—'
      const mib = bytes / (1024 * 1024)
      if (mib >= 1024) return `${(mib / 1024).toFixed(2)} GiB`
      return `${mib.toFixed(1)} MiB`
    }

    function formatDuration(seconds) {
      if (typeof seconds !== 'number' || !Number.isFinite(seconds)) return '—'
      const totalMinutes = Math.floor(seconds / 60)
      const hours = Math.floor(totalMinutes / 60)
      const minutes = totalMinutes % 60
      if (hours > 0) return `${String(hours)}h ${String(minutes)}m`
      return `${String(minutes)}m`
    }

    function formatTime(timestamp) {
      if (typeof timestamp !== 'number') return '—'
      const date = new Date(timestamp)
      const pad = value => String(value).padStart(2, '0')
      return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
    }

    function formatRatio(sample) {
      if (sample === null || typeof sample !== 'object') return '—'
      if (typeof sample.heapUsedBytes !== 'number' || sample.heapLimitBytes <= 0) return '—'
      return `${(sample.heapUsedBytes / sample.heapLimitBytes * 100).toFixed(1)}%`
    }

    function formatDelta(bytes) {
      if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes === 0) return '—'
      const sign = bytes > 0 ? '+' : '-'
      return `${sign}${formatBytes(Math.abs(bytes))}`
    }

    /**
     * The settings page.
     * @param props - the bound translator.
     * @returns the page.
     */
    function MemoryMonitorPage({ t }) {
      const [snapshot, setSnapshot] = useState(null)
      const [error, setError] = useState(null)
      const [busy, setBusy] = useState(false)
      const [notifyBusy, setNotifyBusy] = useState(false)
      const [notifyNote, setNotifyNote] = useState(null)
      const mounted = useRef(true)

      useEffect(() => () => {
        mounted.current = false
      }, [])

      const load = (method) => {
        if (method === 'POST') setBusy(true)
        fetch(method === 'POST' ? `${ROUTE}/sample` : ROUTE, { method, cache: 'no-store', credentials: 'same-origin' })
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
            if (method === 'POST') setSnapshot({ ok: true, latest: body.latest, config: snapshot?.config ?? null, history: body.history ?? [] })
            else setSnapshot(body)
          })
          .catch(() => {
            if (mounted.current) setError(t('error.load'))
          })
          .finally(() => {
            if (mounted.current) setBusy(false)
          })
      }

      useEffect(() => {
        load('GET')
        const timer = window.setInterval(() => load('GET'), POLL_MS)
        return () => {
          window.clearInterval(timer)
        }
      }, [])

      const testNotify = () => {
        setNotifyBusy(true)
        setNotifyNote(null)
        fetch(`${ROUTE}/notify-test`, { method: 'POST', cache: 'no-store', credentials: 'same-origin' })
          .then(async (response) => {
            if (!mounted.current) return
            if (response.status === 409) {
              setNotifyNote(t('notify.disabled'))
              return
            }
            if (!response.ok) {
              setNotifyNote(t('notify.failed'))
              return
            }
            const body = await response.json()
            setNotifyNote(body.ok ? t('notify.sent') : t('notify.failed'))
          })
          .catch(() => {
            if (mounted.current) setNotifyNote(t('notify.failed'))
          })
          .finally(() => {
            if (mounted.current) setNotifyBusy(false)
          })
      }

      const latest = snapshot?.latest ?? null
      const history = Array.isArray(snapshot?.history) ? [...snapshot.history].reverse().slice(0, 20) : []
      const status = latest === null ? 'ok' : latest.status ?? 'ok'
      const statusText = status === 'critical' ? t('state.critical') : status === 'warn' ? t('state.warn') : t('state.ok')

      const metric = (label, value, sub) => h(
        'div',
        { className: 'mem-metric' },
        h('div', { className: 'mem-label' }, label),
        h('div', { className: 'mem-value' }, value),
        sub === undefined || sub === null ? null : h('div', { className: 'mem-sub' }, sub),
      )

      return h(
        'div',
        { className: 'mem-page' },
        h(
          'div',
          { className: 'mem-head' },
          h('div', { className: 'mem-title' }, t('page.title')),
          h('div', { className: 'mem-desc' }, t('page.description')),
        ),
        h(
          'div',
          { className: 'mem-card' },
          h(
            'div',
            { className: 'mem-status' },
            h('i', { className: 'mem-dot', 'data-status': status }),
            h('span', null, statusText),
            latest === null ? null : h('span', { className: 'mem-meta' }, `${t('metrics.sampledAt')} ${formatTime(latest.timestamp)}`),
          ),
          h(
            'div',
            { className: 'mem-actions' },
            h(primitives.Button, {
              onClick: () => load('POST'),
              disabled: busy,
            }, t('action.refresh')),
            h(primitives.Button, {
              onClick: testNotify,
              disabled: notifyBusy || snapshot?.notify?.enabled !== true,
            }, t('action.testNotify')),
          ),
        ),
        h(
          'div',
          { className: 'mem-sub' },
          snapshot?.notify?.enabled === true
            ? `${t('notify.on')}（${snapshot.notify.channel === 'wecom' ? '企业微信' : snapshot.notify.channel}）`
            : t('notify.off'),
          notifyNote === null ? null : ` · ${notifyNote}`,
        ),
        error === null ? null : h('div', { className: 'mem-error' }, error),
        latest === null
          ? h('div', { className: 'mem-tip' }, t('history.empty'))
          : h(
              React.Fragment,
              null,
              h(
                'div',
                { className: 'mem-grid' },
                metric(t('metrics.heap'), formatBytes(latest.heapUsedBytes), `${formatBytes(latest.heapLimitBytes)} · ${formatRatio(latest)}`),
                metric(t('metrics.rss'), formatBytes(latest.rssBytes), formatDelta(latest.deltaRssBytes)),
                metric(t('metrics.cgroup'), formatBytes(latest.cgroupCurrentBytes), latest.cgroupPeakBytes === undefined ? null : formatBytes(latest.cgroupPeakBytes)),
                metric(t('metrics.children'), formatBytes(latest.childrenRssBytes), latest.childrenCount === undefined ? null : `${String(latest.childrenCount)} ${t('metrics.childrenCount')}`),
                metric(t('metrics.uptime'), formatDuration(latest.uptimeSeconds), `PID ${String(latest.pid ?? '—')}`),
              ),
              h(
                'div',
                { className: 'mem-section' },
                h('div', { className: 'mem-section-title' }, t('history.title')),
                h(
                  'div',
                  { className: 'mem-table-wrap' },
                  h(
                    'table',
                    { className: 'mem-table' },
                    h(
                      'thead',
                      null,
                      h(
                        'tr',
                        null,
                        h('th', null, t('history.time')),
                        h('th', null, t('history.heap')),
                        h('th', null, t('history.rss')),
                        h('th', null, t('history.cgroup')),
                        h('th', null, t('history.children')),
                      ),
                    ),
                    h(
                      'tbody',
                      null,
                      history.map((entry, index) => h(
                        'tr',
                        { key: `${String(entry.timestamp)}-${String(index)}` },
                        h('td', null, formatTime(entry.timestamp)),
                        h('td', null, formatBytes(entry.heapUsedBytes)),
                        h('td', null, formatBytes(entry.rssBytes)),
                        h('td', null, formatBytes(entry.cgroupCurrentBytes)),
                        h('td', null, formatBytes(entry.childrenRssBytes)),
                      )),
                    ),
                  ),
                ),
              ),
            ),
        h('div', { className: 'mem-tip' }, t('tip.polling')),
      )
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'memory-monitor: dictionaries')
        ctx.effect(() => {
          if (typeof document === 'undefined') return undefined
          const id = '@yf-river/dsh-memory-monitor/page.css'
          if (document.querySelector(`style[data-plugin-css=${JSON.stringify(id)}]`) !== null) return undefined
          const tag = document.createElement('style')
          tag.dataset.plugin = '@yf-river/dsh-memory-monitor'
          tag.dataset.pluginCss = id
          tag.textContent = CSS
          document.head.appendChild(tag)
          return () => {
            tag.remove()
          }
        }, 'memory-monitor: stylesheet')
        ctx.slots.inject('settings.section', () => {
          const t = ctx.locale.bind(NS)
          return ctx.slots.register({
            name: 'settings.section',
            id: 'memory-monitor',
            order: 91,
            locale: NS,
            label: () => t('page.title'),
            inject: () => ({ t }),
          }, MemoryMonitorPage)
        })
      },
    }
  },
})
