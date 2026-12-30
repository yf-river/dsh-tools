/**
 * dsh-shopping-search browser half: a bottom-right floating live preview and
 * a login QR viewer for pages waiting to be scanned. No focus stealing, no looped animations.
 */
window.__ModuleLoader__.load({
  id: '@yf-river/dsh-shopping-search',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useRef, useState } = React
    const NS = 'dsh-shopping-search'
    const FRAME_URL = '/plugin/dsh-shopping-search/live/frame'
    const STATUS_URL = '/plugin/dsh-shopping-search/live/status'
    const RELEASE_URL = '/plugin/dsh-shopping-search/live/login/release'
    const ENABLE_URL = '/plugin/dsh-shopping-search/enable'

    const zh = {
      idleLabel: '购物助手',
      idleTitle: '购物助手',
      idleBody: '当前没有正在操作的页面',
      idleHint: '发起比价、调研或登录时，会在这里实时显示后台浏览器页面。',
      idleWithLogins: '以下登录页正在等待扫码：',
      badgeLabel: '购物助手，{count} 个登录页等待扫码',
      live: '正在操作',
      waiting: '等待扫码',
      expand: '展开实时预览',
      collapse: '收回',
      previewUnavailable: '预览暂不可用',
      opening: '正在打开页面…',
      connecting: '连接中…',
      readonly: '只读预览 · 操作仍在后台浏览器进行',
      loginHint: '可用手机扫描放大的二维码；扫码完成后点「已扫码」或告诉我。',
      scanned: '已扫码',
      fit: '适应窗口',
      zoomIn: '放大',
      zoomOut: '缩小',
      zoomToggle: '点击画面切换 1× / 2.5×',
      tabGone: '登录页已关闭',
      remove: '移除',
      releaseFailed: '暂时无法收起，请稍后重试',
      releaseNoTab: '该登录页已不在等待列表中',
      loginLogin: '登录中…',
      loginLive: '购物助手 · 登录页',
      toolCompare: '比价',
      toolResearch: '调研',
      toolLogin: '登录',
      platformNames: { taobao: '淘宝', xianyu: '闲鱼', pinduoduo: '拼多多', smzdm: '什么值得买', zhuanzhuan: '转转', bilibili: 'B站', xiaohongshu: '小红书', zhihu: '知乎' },
    }
    const en = {
      idleLabel: 'Shopping assistant',
      idleTitle: 'Shopping assistant',
      idleBody: 'No page is being operated right now',
      idleHint: 'While comparing, researching or logging in, the background browser page appears here live.',
      idleWithLogins: 'These login pages are waiting to be scanned:',
      badgeLabel: 'Shopping assistant, {count} login pages waiting for scan',
      live: 'Live',
      waiting: 'Waiting for scan',
      expand: 'Expand live preview',
      collapse: 'Collapse',
      previewUnavailable: 'Preview unavailable',
      opening: 'Opening page…',
      connecting: 'Connecting…',
      readonly: 'Read-only preview · work continues in the background browser',
      loginHint: 'Scan the enlarged QR code with your phone, then press Scanned or tell me.',
      scanned: 'Scanned',
      fit: 'Fit',
      zoomIn: 'Zoom in',
      zoomOut: 'Zoom out',
      zoomToggle: 'Click the picture to toggle 1× / 2.5×',
      tabGone: 'Login page closed',
      remove: 'Remove',
      releaseFailed: 'Could not dismiss right now, please try again later',
      releaseNoTab: 'This login page is no longer in the waiting list',
      loginLogin: 'Logging in…',
      loginLive: 'Shopping assistant · login',
      toolCompare: 'Compare',
      toolResearch: 'Research',
      toolLogin: 'Login',
      platformNames: { taobao: 'Taobao', xianyu: 'Xianyu', pinduoduo: 'Pinduoduo', smzdm: 'SMZDM', zhuanzhuan: 'Zhuanzhuan', bilibili: 'Bilibili', xiaohongshu: 'Xiaohongshu', zhihu: 'Zhihu' },
    }

    const CSS = [
      '.dshsc-hud{position:fixed;right:16px;bottom:16px;z-index:60;box-sizing:border-box;font-family:var(--dsw-font-sans,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif);color:var(--dsw-alias-label-primary,#1f2328);pointer-events:auto}',
      '.dshsc-hud *{box-sizing:border-box}',
      '.dshsc-fab{position:relative;appearance:none;border:.5px solid var(--dsw-alias-border-l2,#d0d7de);background:var(--dsw-alias-bg-overlay,#fff);color:var(--dsw-alias-label-primary,#1f2328);width:44px;height:44px;border-radius:50%;display:flex;align-items:center;justify-content:center;cursor:pointer;box-shadow:0 6px 18px rgba(0,0,0,.16);padding:0}',
      '.dshsc-fab:hover{box-shadow:0 8px 22px rgba(0,0,0,.2)}',
      '.dshsc-fab:focus-visible,.dshsc-thumb:focus-visible,.dshsc-btn:focus-visible,.dshsc-tab:focus-visible,.dshsc-stage:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#3b82f6);outline-offset:2px}',
      '.dshsc-fab-dot{width:9px;height:9px;border-radius:50%;background:var(--dsw-alias-label-tertiary,#8c959f)}',
      '.dshsc-badge{position:absolute;top:-5px;right:-5px;min-width:18px;height:18px;padding:0 5px;border-radius:999px;background:#d92d20;color:#fff;font-size:11px;line-height:18px;font-weight:600;text-align:center}',
      '.dshsc-idle-panel{position:absolute;right:0;bottom:56px;width:min(320px,calc(100vw - 24px));padding:12px 14px;border-radius:var(--dsw-radius-lg,12px);background:var(--dsw-alias-bg-overlay,#fff);border:.5px solid var(--dsw-alias-border-l2,#d0d7de);box-shadow:0 10px 30px rgba(0,0,0,.18)}',
      '.dshsc-idle-title{font-size:13px;font-weight:600;line-height:20px;margin-bottom:4px}',
      '.dshsc-idle-body{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary,#57606a)}',
      '.dshsc-idle-hint{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary,#8c959f);margin-top:4px}',
      '.dshsc-tabs{display:flex;flex-direction:column;gap:6px;margin:8px 0 10px}',
      '.dshsc-tab{appearance:none;display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;height:34px;padding:0 10px;border:.5px solid var(--dsw-alias-border-l2,#d0d7de);border-radius:8px;background:var(--dsw-alias-bg-layer-1,transparent);color:var(--dsw-alias-label-primary,#1f2328);font:inherit;font-size:13px;cursor:pointer;text-align:left}',
      '.dshsc-tab:hover{background:var(--dsw-alias-bg-layer-2,#f3f4f6)}',
      '.dshsc-tab-dot{flex:none;width:8px;height:8px;border-radius:50%;background:#f79009}',
      '.dshsc-thumb{appearance:none;display:block;position:relative;width:200px;max-width:calc(100vw - 32px);height:130px;padding:0;border:.5px solid var(--dsw-alias-border-l2,#d0d7de);border-radius:12px;overflow:hidden;background:var(--dsw-alias-bg-layer-2,#f6f8fa);box-shadow:0 8px 24px rgba(0,0,0,.22);cursor:pointer;text-align:left}',
      '.dshsc-thumb-img{position:absolute;inset:0;width:100%;height:100%;object-fit:contain}',
      '.dshsc-thumb-placeholder{display:flex;align-items:center;justify-content:center;width:100%;height:100%;font-size:12px;color:var(--dsw-alias-label-tertiary,#8c959f);padding:8px;text-align:center}',
      '.dshsc-thumb-bar{position:absolute;left:0;right:0;bottom:0;display:flex;align-items:center;gap:6px;padding:4px 8px;background:rgba(0,0,0,.62);color:#fff;font-size:11px;line-height:16px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.dshsc-live-dot{flex:none;width:7px;height:7px;border-radius:50%;background:#ff5f57}',
      '.dshsc-thumb-host{overflow:hidden;text-overflow:ellipsis}',
      '.dshsc-panel{position:absolute;right:0;bottom:0;width:min(760px,calc(100vw - 24px));max-height:calc(100vh - 32px);display:flex;flex-direction:column;border-radius:var(--dsw-radius-lg,12px);overflow:hidden;background:var(--dsw-alias-bg-overlay,#fff);border:.5px solid var(--dsw-alias-border-l2,#d0d7de);box-shadow:0 16px 44px rgba(0,0,0,.28)}',
      '.dshsc-head{display:flex;align-items:flex-start;gap:10px;padding:10px 12px;border-bottom:.5px solid var(--dsw-alias-border-l1,#eaeef2);min-width:0}',
      '.dshsc-head-text{flex:1;min-width:0}',
      '.dshsc-head-title{display:flex;align-items:center;gap:8px;font-size:13px;font-weight:600;line-height:20px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.dshsc-head-sub{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary,#57606a);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:2px}',
      '.dshsc-live-pill{flex:none;display:inline-flex;align-items:center;gap:5px;padding:1px 7px;border-radius:999px;font-size:11px;line-height:16px;font-weight:600;color:#b42318;background:rgba(254,205,211,.45)}',
      '.dshsc-live-pill .dshsc-live-dot{width:6px;height:6px;background:#d92d20}',
      '.dshsc-wait-pill{flex:none;display:inline-flex;align-items:center;gap:5px;padding:1px 7px;border-radius:999px;font-size:11px;line-height:16px;font-weight:600;color:#b54708;background:rgba(254,240,199,.6)}',
      '.dshsc-wait-pill .dshsc-live-dot{width:6px;height:6px;background:#f79009}',
      '.dshsc-btn{appearance:none;flex:none;display:inline-flex;align-items:center;justify-content:center;height:28px;padding:0 10px;border:.5px solid var(--dsw-alias-border-l2,#d0d7de);border-radius:8px;background:var(--dsw-alias-bg-layer-1,transparent);color:var(--dsw-alias-label-primary,#1f2328);font:inherit;font-size:12px;cursor:pointer;white-space:nowrap}',
      '.dshsc-btn:hover{background:var(--dsw-alias-bg-layer-2,#f3f4f6)}',
      '.dshsc-btn-primary{background:#d92d20;border-color:#d92d20;color:#fff}',
      '.dshsc-btn-primary:hover{background:#b42318}',
      '.dshsc-stage{position:relative;width:100%;aspect-ratio:1440 / 1000;max-height:calc(100vh - 150px);background:var(--dsw-alias-bg-layer-2,#0f1115);overflow:hidden;user-select:none}',
      '.dshsc-stage.tall{aspect-ratio:auto;height:min(62vh,620px)}',
      '.dshsc-stage img{display:block;width:100%;height:100%;object-fit:contain;pointer-events:none}',
      '.dshsc-stage-zoomable{cursor:zoom-in}',
      '.dshsc-stage-zoomed{cursor:grab;overflow:auto}',
      '.dshsc-stage-zoomed img{width:auto;height:auto;max-width:none;object-fit:fill}',
      '.dshsc-stage-overlay{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:13px;color:#fff;text-shadow:0 1px 2px rgba(0,0,0,.6);padding:12px;text-align:center}',
      '.dshsc-toolbar{display:flex;align-items:center;gap:6px;padding:8px 12px;border-top:.5px solid var(--dsw-alias-border-l1,#eaeef2);flex-wrap:wrap}',
      '.dshsc-zoom-label{font-size:12px;color:var(--dsw-alias-label-secondary,#57606a);margin-right:auto;white-space:nowrap}',
      '.dshsc-foot{display:flex;align-items:center;gap:8px;padding:8px 12px;font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary,#8c959f);border-top:.5px solid var(--dsw-alias-border-l1,#eaeef2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.dshsc-err{color:#b42318;white-space:normal}',
      '.dshsc-warn{color:#b54708}',
      '@media (max-width:480px){.dshsc-hud{right:12px;bottom:12px}.dshsc-thumb{width:160px;height:108px}.dshsc-panel{width:calc(100vw - 24px)}}',
    ].join('')

    function actionTitle(t, tool, query) {
      if (!tool) return ''
      const name = tool === 'compare' ? t('toolCompare') : tool === 'research' ? t('toolResearch') : tool === 'login' ? t('toolLogin') : tool
      let subject = String(query ?? '')
      if (tool === 'login') subject = t('platformNames')[query] || subject
      return subject ? `${name} · ${subject}` : name
    }

    function fmt(t, key, count) {
      const raw = t(key)
      return typeof raw === 'string' ? raw.replace(/\{count\}/g, String(count)) : String(count)
    }

    function sameLoginTabs(a, b) {
      if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
      return a.every((item, index) => item.platform === b[index].platform && item.label === b[index].label && item.title === b[index].title)
    }

    function ShoppingLivePreview({ t, ctx }) {
      const [frame, setFrame] = useState(null)
      const [running, setRunning] = useState(false)
      const [loginTabs, setLoginTabs] = useState([])
      const [expanded, setExpanded] = useState(false)
      const [idleOpen, setIdleOpen] = useState(false)
      const [loginPlatform, setLoginPlatform] = useState(null)
      const [loginFrame, setLoginFrame] = useState(null)
      const [loginError, setLoginError] = useState('')
      const [releaseBusy, setReleaseBusy] = useState(false)
      const [releaseError, setReleaseError] = useState('')
      const [zoom, setZoom] = useState(1)
      const hudRef = useRef(null)
      const stageRef = useRef(null)
      const dragRef = useRef(null)
      const loginPlatformRef = useRef(null)
      loginPlatformRef.current = loginPlatform
      const runningRef = useRef(false)
      runningRef.current = running

      const enableShopping = () => {
        const id = Object.values(ctx.sessions.list.getSnapshot().byId).find((row) => (row.retainedBy.mainView ?? 0) > 0)?.id
        if (!id) return
        fetch(ENABLE_URL, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionId: id }) }).catch(() => {})
      }

      // Poll lightweight status; never touches CDP. Pause while tab hidden.
      useEffect(() => {
        let cancelled = false
        let timer = null
        let controller = null
        const tick = async () => {
          if (cancelled) return
          if (typeof document !== 'undefined' && document.visibilityState === 'hidden') { timer = setTimeout(tick, 2000); return }
          controller?.abort()
          controller = new AbortController()
          try {
            const response = await fetch(STATUS_URL, { credentials: 'same-origin', signal: controller.signal, cache: 'no-store' })
            if (response.ok) {
              const data = await response.json()
              if (!cancelled && data && data.ok) {
                setRunning(data.running === true)
                setLoginTabs((previous) => sameLoginTabs(previous, data.loginTabs) ? previous : (Array.isArray(data.loginTabs) ? data.loginTabs : []))
              }
            }
          } catch (error) { if (!cancelled && error?.name !== 'AbortError') { /* keep previous state */ } }
          if (!cancelled) timer = setTimeout(tick, 2000)
        }
        tick()
        const onVisibility = () => { if (!cancelled && document.visibilityState === 'visible') { clearTimeout(timer); tick() } }
        document.addEventListener('visibilitychange', onVisibility)
        return () => { cancelled = true; clearTimeout(timer); controller?.abort(); document.removeEventListener('visibilitychange', onVisibility) }
      }, [])

      // Current task frame while a task runs and no login viewer is open.
      useEffect(() => {
        if (!running || loginPlatform) { if (!running) setFrame(null); return undefined }
        let cancelled = false
        let timer = null
        let controller = null
        const tick = async () => {
          if (cancelled) return
          if (typeof document !== 'undefined' && document.visibilityState === 'hidden') { timer = setTimeout(tick, 800); return }
          controller?.abort()
          controller = new AbortController()
          try {
            const response = await fetch(FRAME_URL, { credentials: 'same-origin', signal: controller.signal, cache: 'no-store' })
            if (response.ok) {
              const data = await response.json()
              if (!cancelled && data && typeof data === 'object') {
                setFrame((previous) => {
                  if (data.running === true) {
                    if (data.ok && data.imageBase64) return { ...data, stale: false }
                    return previous && previous.imageBase64 ? { ...previous, stale: true } : { ...data, stale: false }
                  }
                  return data
                })
              }
            } else if (!cancelled) {
              setFrame((previous) => previous && previous.imageBase64 ? { ...previous, stale: true } : previous)
            }
          } catch (error) { if (!cancelled && error?.name !== 'AbortError') setFrame((previous) => previous && previous.imageBase64 ? { ...previous, stale: true } : previous) }
          if (!cancelled) timer = setTimeout(tick, 800)
        }
        tick()
        return () => { cancelled = true; clearTimeout(timer); controller?.abort() }
      }, [running, loginPlatform])

      // Login page frame while the QR viewer is open.
      useEffect(() => {
        if (!loginPlatform) { setLoginFrame(null); setLoginError(''); return undefined }
        let cancelled = false
        let timer = null
        let controller = null
        const tick = async () => {
          if (cancelled) return
          if (typeof document !== 'undefined' && document.visibilityState === 'hidden') { timer = setTimeout(tick, 1200); return }
          controller?.abort()
          controller = new AbortController()
          try {
            const response = await fetch(`${FRAME_URL}?platform=${encodeURIComponent(loginPlatform)}`, { credentials: 'same-origin', signal: controller.signal, cache: 'no-store' })
            let data = null
            try { data = await response.json() } catch (error) { if (!(error instanceof SyntaxError)) throw error }
            if (cancelled) return
            if (response.ok && data?.ok && data.imageBase64) { setLoginFrame(data); setLoginError('') }
            else if (data?.error === 'LOGIN_TAB_GONE') { setLoginError('LOGIN_TAB_GONE') }
            else if (data?.error === 'NO_LOGIN_TAB') { setLoginError('NO_LOGIN_TAB') }
            else { setLoginError(data?.error || t('previewUnavailable')) }
          } catch (error) { if (!cancelled && error?.name !== 'AbortError') setLoginError(t('previewUnavailable')) }
          if (!cancelled) timer = setTimeout(tick, 1200)
        }
        tick()
        const onVisibility = () => { if (!cancelled && document.visibilityState === 'visible') { clearTimeout(timer); tick() } }
        document.addEventListener('visibilitychange', onVisibility)
        return () => { cancelled = true; clearTimeout(timer); controller?.abort(); document.removeEventListener('visibilitychange', onVisibility) }
      }, [loginPlatform])

      // If the selected login platform disappears from the list, close its viewer.
      useEffect(() => {
        if (loginPlatform && !loginTabs.some((tab) => tab.platform === loginPlatform)) {
          setLoginPlatform(null)
          setExpanded(false)
        }
      }, [loginTabs, loginPlatform])

      // Esc closes whatever surface is open; never moves focus or opens anything.
      useEffect(() => {
        if (!expanded && !idleOpen) return undefined
        const onKey = (event) => {
          if (event.key !== 'Escape') return
          if (idleOpen) { setIdleOpen(false); return }
          if (expanded) { setExpanded(false); setLoginPlatform(null) }
        }
        document.addEventListener('keydown', onKey)
        return () => document.removeEventListener('keydown', onKey)
      }, [expanded, idleOpen])

      // Click outside the idle popover closes it.
      useEffect(() => {
        if (!idleOpen) return undefined
        const onDown = (event) => { if (hudRef.current && !hudRef.current.contains(event.target)) setIdleOpen(false) }
        document.addEventListener('pointerdown', onDown, true)
        return () => document.removeEventListener('pointerdown', onDown, true)
      }, [idleOpen])

      const openLoginViewer = (platform) => {
        setLoginError('')
        setLoginFrame(null)
        setZoom(1)
        setReleaseError('')
        setLoginPlatform(platform)
        setExpanded(true)
        setIdleOpen(false)
      }

      const closeSurface = () => { setExpanded(false); setLoginPlatform(null); setZoom(1) }

      const releaseLogin = async (platform) => {
        setReleaseBusy(true)
        setReleaseError('')
        try {
          const response = await fetch(RELEASE_URL, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ platform }) })
          let data = null
          try { data = await response.json() } catch (error) { if (!(error instanceof SyntaxError)) throw error }
          if (response.ok && data?.ok) {
            setLoginTabs(Array.isArray(data.loginTabs) ? data.loginTabs : [])
            setLoginPlatform(null)
            setExpanded(false)
            setZoom(1)
          } else if (data?.error === 'NO_LOGIN_TAB') {
            setReleaseError(t('releaseNoTab'))
          } else {
            setReleaseError(t('releaseFailed'))
          }
        } catch (error) {
          if (error?.name !== 'AbortError') setReleaseError(t('releaseFailed'))
        } finally { setReleaseBusy(false) }
      }

      const changeZoom = (next) => {
        const clamped = Math.max(1, Math.min(3, Math.round(next * 2) / 2))
        setZoom(clamped)
      }

      const toggleZoom = () => { setZoom(zoom === 1 ? 2.5 : 1) }

      const onStagePointerDown = (event) => {
        dragRef.current = { x: event.clientX, y: event.clientY, left: event.currentTarget.scrollLeft, top: event.currentTarget.scrollTop, moved: false }
        event.currentTarget.setPointerCapture?.(event.pointerId)
      }
      const onStagePointerMove = (event) => {
        const drag = dragRef.current
        if (!drag) return
        if (!drag.moved && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) > 4) drag.moved = true
        if (zoom <= 1 || !drag.moved) return
        const stage = stageRef.current
        if (!stage) return
        stage.scrollLeft = drag.left - (event.clientX - drag.x)
        stage.scrollTop = drag.top - (event.clientY - drag.y)
      }
      const onStagePointerUp = () => {
        const drag = dragRef.current
        dragRef.current = null
        if (drag && !drag.moved) toggleZoom()
      }

      const loginCount = loginTabs.length
      const title = actionTitle(t, frame?.tool, frame?.query)
      const pageTitle = frame?.page?.title || ''
      const pageHost = frame?.page?.host || ''
      const image = running && frame && frame.ok !== false && frame.imageBase64 ? `data:${frame.mimeType || 'image/jpeg'};base64,${frame.imageBase64}` : ''
      const loginImage = loginFrame?.imageBase64 ? `data:${loginFrame.mimeType || 'image/jpeg'};base64,${loginFrame.imageBase64}` : ''
      const selectedLogin = loginPlatform ? loginTabs.find((tab) => tab.platform === loginPlatform) : null
      const tabLabel = (tab) => t('platformNames')[tab.platform] || tab.label || tab.platform

      // Floating button with optional badge when idle.
      if (!running && !expanded) {
        return h('div', { className: 'dshsc-hud', ref: hudRef },
          idleOpen ? h('div', { className: 'dshsc-idle-panel', role: 'dialog', 'aria-label': t('idleTitle') },
            loginCount > 0 ? h('div', { className: 'dshsc-idle-body' }, t('idleWithLogins')) : null,
            loginCount > 0 ? h('div', { className: 'dshsc-tabs' }, loginTabs.map((tab) => h('button', { key: tab.platform, type: 'button', className: 'dshsc-tab', onClick: () => openLoginViewer(tab.platform) },
              h('span', null, tabLabel(tab)),
              h('span', { className: 'dshsc-tab-dot', 'aria-hidden': 'true' }),
            ))) : null,
            loginCount > 0 ? h('div', { className: 'dshsc-idle-hint' }, t('idleHint')) : h('div', { className: 'dshsc-idle-title' }, t('idleBody')),
            loginCount === 0 ? h('div', { className: 'dshsc-idle-hint' }, t('idleHint')) : null,
          ) : null,
          h('button', {
            type: 'button', className: 'dshsc-fab',
            'aria-label': loginCount > 0 ? fmt(t, 'badgeLabel', loginCount) : t('idleLabel'),
            'aria-expanded': idleOpen ? 'true' : 'false', title: t('idleTitle'),
            onClick: () => { enableShopping(); setIdleOpen((open) => !open) },
          }, h('span', { className: 'dshsc-fab-dot', 'aria-hidden': 'true' }),
             loginCount > 0 ? h('span', { className: 'dshsc-badge' }, String(loginCount)) : null),
        )
      }

      if (!expanded) {
        // Running task, collapsed thumbnail.
        return h('div', { className: 'dshsc-hud', ref: hudRef },
          h('button', {
            type: 'button', className: 'dshsc-thumb',
            'aria-label': `${t('expand')}：${title}`, 'aria-expanded': 'false', title: t('expand'),
            onClick: () => setExpanded(true),
          },
            image ? h('img', { className: 'dshsc-thumb-img', src: image, alt: pageTitle || title, draggable: false }) : h('span', { className: 'dshsc-thumb-placeholder' }, frame?.stale ? t('connecting') : (frame?.error || t('opening'))),
            h('span', { className: 'dshsc-thumb-bar' },
              h('span', { className: 'dshsc-live-dot', 'aria-hidden': 'true' }),
              h('span', null, t('live')),
              pageHost ? h('span', { className: 'dshsc-thumb-host' }, `· ${pageHost}`) : null,
            ),
          ),
        )
      }

      // Expanded task panel.
      if (!loginPlatform) {
        return h('div', { className: 'dshsc-hud', ref: hudRef },
          h('div', { className: 'dshsc-panel', role: 'dialog', 'aria-label': title || t('live') },
            h('div', { className: 'dshsc-head' },
              h('div', { className: 'dshsc-head-text' },
                h('div', { className: 'dshsc-head-title' },
                  h('span', null, title || t('live')),
                  h('span', { className: 'dshsc-live-pill' }, h('span', { className: 'dshsc-live-dot', 'aria-hidden': 'true' }), t('live')),
                ),
                h('div', { className: 'dshsc-head-sub', title: pageTitle || pageHost || t('opening') }, [pageTitle, pageHost && pageTitle ? ` · ${pageHost}` : pageHost].filter(Boolean).join(' ')),
              ),
              h('button', { type: 'button', className: 'dshsc-btn', onClick: closeSurface }, t('collapse')),
            ),
            loginCount > 0 ? h('div', { className: 'dshsc-toolbar' },
              h('span', { className: 'dshsc-zoom-label' }, t('waiting') + '：'),
              loginTabs.map((tab) => h('button', { key: tab.platform, type: 'button', className: 'dshsc-btn', onClick: () => openLoginViewer(tab.platform) }, tabLabel(tab))),
            ) : null,
            h('div', { className: 'dshsc-stage' },
              image ? h('img', { src: image, alt: pageTitle || title, draggable: false }) : null,
              !image || frame?.stale ? h('div', { className: 'dshsc-stage-overlay' }, frame?.stale ? t('connecting') : (frame?.error || t('opening'))) : null,
            ),
            h('div', { className: 'dshsc-foot' }, t('readonly')),
          ),
        )
      }

      // Login viewer.
      const gone = loginError === 'LOGIN_TAB_GONE' || loginError === 'NO_LOGIN_TAB'
      const zoomed = zoom > 1
      return h('div', { className: 'dshsc-hud', ref: hudRef },
        h('div', { className: 'dshsc-panel', role: 'dialog', 'aria-label': `${t('waiting')}：${selectedLogin ? tabLabel(selectedLogin) : ''}` },
          h('div', { className: 'dshsc-head' },
            h('div', { className: 'dshsc-head-text' },
              h('div', { className: 'dshsc-head-title' },
                h('span', null, selectedLogin ? tabLabel(selectedLogin) : ''),
                h('span', { className: 'dshsc-wait-pill' }, h('span', { className: 'dshsc-live-dot', 'aria-hidden': 'true' }), t('waiting')),
              ),
              h('div', { className: 'dshsc-head-sub', title: loginFrame?.page?.title || selectedLogin?.title || '' }, [loginFrame?.page?.title || selectedLogin?.title || '', loginFrame?.page?.host || ''].filter(Boolean).join(' · ')),
            ),
            h('button', { type: 'button', className: 'dshsc-btn', onClick: closeSurface }, t('collapse')),
          ),
          h('div', {
            className: `dshsc-stage tall${zoomed ? ' dshsc-stage-zoomed' : ' dshsc-stage-zoomable'}`,
            ref: stageRef,
            role: 'button', tabIndex: 0, 'aria-label': t('zoomToggle'),
            onKeyDown: (event) => { if ((event.key === 'Enter' || event.key === ' ') && !zoomed) { event.preventDefault(); toggleZoom() } },
            onPointerDown: onStagePointerDown, onPointerMove: onStagePointerMove, onPointerUp: onStagePointerUp, onPointerCancel: onStagePointerUp,
          },
            loginImage ? h('img', {
              src: loginImage, alt: loginFrame?.label || selectedLogin?.label || '', draggable: false,
              style: zoomed ? { width: `${Math.round(zoom * 100)}%`, height: 'auto', maxWidth: 'none' } : undefined,
            }) : null,
            !loginImage || gone || loginError ? h('div', { className: 'dshsc-stage-overlay' }, gone ? t('tabGone') : (loginError || t('opening'))) : null,
          ),
          h('div', { className: 'dshsc-toolbar' },
            h('span', { className: 'dshsc-zoom-label' }, `${Math.round(zoom * 100)}%`),
            h('button', { type: 'button', className: 'dshsc-btn', onClick: () => changeZoom(1), disabled: zoom === 1 }, t('fit')),
            h('button', { type: 'button', className: 'dshsc-btn', onClick: () => changeZoom(zoom - 0.5), disabled: zoom <= 1 }, '−'),
            h('button', { type: 'button', className: 'dshsc-btn', onClick: () => changeZoom(zoom + 0.5), disabled: zoom >= 3 }, '+'),
            h('button', { type: 'button', className: 'dshsc-btn dshsc-btn-primary', disabled: releaseBusy || gone, onClick: () => releaseLogin(loginPlatform) }, releaseBusy ? t('loginLogin') : t('scanned')),
          ),
          releaseError ? h('div', { className: 'dshsc-foot dshsc-err' }, releaseError) : null,
          gone ? h('div', { className: 'dshsc-toolbar' }, h('button', { type: 'button', className: 'dshsc-btn', disabled: releaseBusy, onClick: () => releaseLogin(loginPlatform) }, t('remove'))) : null,
          loginError && !gone ? h('div', { className: 'dshsc-foot dshsc-warn' }, loginError) : null,
          h('div', { className: 'dshsc-foot' }, t('loginHint')),
        ),
      )
    }

    return {
      inject: ['slots', 'locale', 'sessions'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-shopping-search: dictionaries')
        const t = ctx.locale.bind(NS)
        ctx.effect(() => {
          const element = document.createElement('style')
          element.dataset.plugin = NS
          element.textContent = CSS
          document.head.appendChild(element)
          return () => { element.remove() }
        }, 'dsh-shopping-search: stylesheet')
        ctx.slots.inject('shell.overlay', () => ctx.slots.register({ name: 'shell.overlay', id: 'dsh-shopping-search-live-preview', locale: NS, inject: () => ({ t, ctx }) }, ShoppingLivePreview))
      },
    }
  },
})