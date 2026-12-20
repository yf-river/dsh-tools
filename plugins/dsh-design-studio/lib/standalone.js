/**
 * 独立标签页：在同一个 DSH 地址下提供设计台整页。
 *
 *   GET /dsh-design-studio/app?session=<sessionId>
 *
 * 页面自己只做三件事：带上 DSH 主题变量、按当前 clientModules 图加载官方客户端
 * bundle、挂载 PreviewTab。加载器是主页面 __ModuleLoader__ 的最小只读副本，只负责
 * 注册表、分块依赖和 React 的 provides 映射，不碰 DSH 主壳的其他服务。
 */

const APP_PATH = '/dsh-design-studio/app'
const CLIENT_ID = 'dsh-design-studio'
const REACT_ID = '@deepseek-ai/dsh-client-ui-react'

const COPY = {
  zh: {
    title: '设计工作台',
    loading: '正在打开设计台…',
    missingTitle: '缺少会话参数',
    missingText: '这个页面需要 ?session= 参数才能打开会话的设计台。请回到 DSH 的多桌面窗格，点窗格标题栏的「在新标签页打开设计台」；也可以手动把地址补成 /dsh-design-studio/app?session=<会话 ID>。',
    back: '返回 DSH',
    badMethodTitle: '请求方式不对',
    badMethodText: '这个地址只支持 GET 和 HEAD。',
    noGraphTitle: '当前 DSH 版本不支持独立页面',
    noGraphText: '独立页面需要 DSH 的客户端模块图。请回到 DSH 页面，从右侧栏的设计台继续使用。',
    noEntryTitle: '设计台客户端还没准备好',
    noEntryText: '当前运行环境里没有找到设计台的客户端模块。请确认插件已启用，然后回到 DSH 页面刷新一下。',
    bootFailed: '设计台没能打开',
    bootHint: '请刷新重试；仍打不开就回到 DSH 页面，从右侧栏的设计台继续用。',
    moduleFailed: '加载设计台代码失败',
  },
  en: {
    title: 'Design Studio',
    loading: 'Opening Design Studio…',
    missingTitle: 'Missing session',
    missingText: 'This page needs a ?session= parameter to open the Design Studio for a conversation. Go back to DSH, open the multi-desktop pane, and choose "Open Design Studio in a new tab"; or type /dsh-design-studio/app?session=<session id> into the address bar.',
    back: 'Back to DSH',
    badMethodTitle: 'Method not allowed',
    badMethodText: 'This address only accepts GET and HEAD.',
    noGraphTitle: 'This DSH version does not support the standalone page',
    noGraphText: 'The standalone page needs the DSH client module graph. Go back to DSH and keep using Design Studio from the right sidebar.',
    noEntryTitle: 'Design Studio is not ready',
    noEntryText: 'The Design Studio client bundle is missing from this environment. Check that the plugin is enabled, then refresh DSH.',
    bootFailed: 'Design Studio failed to open',
    bootHint: 'Refresh and try again; if it still fails, return to DSH and use Design Studio from the right sidebar.',
    moduleFailed: 'Failed to load Design Studio code',
  },
}

const PAGE_CSS = `
:root{color-scheme:light;--dsw-font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Hiragino Sans GB','Microsoft YaHei','Helvetica Neue',Helvetica,Arial,sans-serif;--dsw-radius-sm:8px;--dsw-radius-md:12px;--dsw-alias-bg-base:rgb(255,255,255);--dsw-alias-bg-layer-1:rgb(255,255,255);--dsw-alias-bg-layer-2:rgb(255,255,255);--dsw-alias-border-l1:rgba(0,0,0,.04);--dsw-alias-border-l3:rgba(0,0,0,.12);--dsw-alias-border-l4:rgba(0,0,0,.16);--dsw-alias-border-primary:rgba(0,0,0,.12);--dsw-alias-separator-primary:rgba(0,0,0,.12);--dsw-alias-interactive-bg-hover:rgba(38,49,72,.06);--dsw-alias-label-primary:rgb(15,17,21);--dsw-alias-label-secondary:rgb(97,102,107);--dsw-alias-label-tertiary:rgb(129,133,140);--dsw-alias-text-secondary:rgb(97,102,107);--dsw-alias-accent-primary:rgb(65,118,230);--dsw-alias-state-business-primary:rgb(65,118,230);--dsw-alias-state-business-tertiary:rgb(228,237,253);--dsw-alias-state-error-primary:rgb(236,19,19);--dsw-alias-state-warning-primary:#c77a00;--dsw-specific-input-major:rgb(255,255,255);--dsw-specific-menu:rgba(252,253,254,.7);--dsw-elevation-stroke-color:rgba(0,0,0,.16);--dsw-elevation-prominent:0 0 0 .5px var(--dsw-elevation-stroke-color),0 3px 8px 0 rgba(0,0,0,.04),0 0 20px 0 rgba(0,0,0,.05)}
html,body{height:100%;margin:0}
body{font-family:var(--dsw-font-family);font-size:14px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);-webkit-font-smoothing:antialiased;overflow:hidden;color-scheme:light;--dsw-alias-bg-layer1:var(--dsw-alias-bg-layer-1);--dsw-alias-bg-layer2:var(--dsw-alias-bg-layer-2)}
body[data-ds-dark-theme]{color-scheme:dark;--dsw-alias-bg-base:rgb(21,21,23);--dsw-alias-bg-layer-1:rgb(35,35,36);--dsw-alias-bg-layer-2:rgb(44,44,46);--dsw-alias-border-l1:rgba(255,255,255,.06);--dsw-alias-border-l3:rgba(255,255,255,.16);--dsw-alias-border-l4:rgba(255,255,255,.2);--dsw-alias-border-primary:rgba(255,255,255,.16);--dsw-alias-separator-primary:rgba(255,255,255,.16);--dsw-alias-interactive-bg-hover:rgba(255,255,255,.08);--dsw-alias-label-primary:rgb(249,250,251);--dsw-alias-label-secondary:rgb(207,211,214);--dsw-alias-label-tertiary:rgb(173,178,184);--dsw-alias-text-secondary:rgb(207,211,214);--dsw-alias-accent-primary:rgb(122,170,255);--dsw-alias-state-business-primary:rgb(122,170,255);--dsw-alias-state-business-tertiary:rgb(52,65,91);--dsw-alias-state-error-primary:rgb(242,90,90);--dsw-alias-state-warning-primary:#f0a23a;--dsw-specific-input-major:rgb(44,44,46);--dsw-specific-menu:rgba(48,49,54,.64);--dsw-elevation-stroke-color:rgba(255,255,255,.2);--dsw-elevation-prominent:0 0 0 .5px var(--dsw-elevation-stroke-color),0 3px 8px 0 rgba(0,0,0,.2),0 0 20px 0 rgba(0,0,0,.25)}
#root{display:flex;flex-direction:column;height:100%;min-height:0}
.dsa-boot{margin:auto;display:flex;flex-direction:column;align-items:center;gap:10px;padding:24px;color:var(--dsw-alias-label-secondary);font-size:13px;text-align:center}
.dsa-fatal,.dsa-page{box-sizing:border-box;max-width:600px;margin:auto;padding:32px 24px;text-align:center;color:var(--dsw-alias-label-primary);font-size:14px;line-height:1.7}
.dsa-fatal b,.dsa-page b{display:block;margin-bottom:8px;font-size:16px}
.dsa-page p{margin:0 0 14px;color:var(--dsw-alias-label-secondary)}
.dsa-page a{display:inline-flex;align-items:center;height:30px;padding:0 14px;border:1px solid var(--dsw-alias-border-l3);border-radius:8px;color:var(--dsw-alias-label-primary);text-decoration:none;background:var(--dsw-alias-bg-layer-1)}
.dsa-page a:hover{background:var(--dsw-alias-interactive-bg-hover)}
.dsa-page code{font-family:'SF Mono','JetBrains Mono',Consolas,Menlo,monospace;font-size:12px;padding:1px 5px;border-radius:5px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.dsa-reason{margin:14px 0 0;padding:10px 12px;border-radius:8px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font:12px/1.6 'SF Mono','JetBrains Mono',Consolas,Menlo,monospace;white-space:pre-wrap;word-break:break-word;text-align:left}
`

const THEME_SCRIPT = `(function(){var mq=typeof window.matchMedia==='function'?window.matchMedia('(prefers-color-scheme: dark)'):null;function apply(dark){document.documentElement.dataset.dsThemeSource='system';document.documentElement.style.colorScheme=dark?'dark':'light';document.body.toggleAttribute('data-ds-dark-theme',!!dark)}apply(mq?mq.matches:false);if(mq){var onChange=function(e){apply(e.matches)};if(typeof mq.addEventListener==='function')mq.addEventListener('change',onChange);else if(typeof mq.addListener==='function')mq.addListener(onChange)}})()`

const BOOT_SCRIPT = `(function(){
'use strict'
var boot=JSON.parse(document.getElementById('ds-standalone-boot').textContent)
var rootEl=document.getElementById('root')
var LANG=boot.lang==='en'?'en':'zh'
var TEXT=LANG==='en'?{moduleFailed:'Failed to load Design Studio code',failed:'Design Studio failed to open',hint:'Refresh and try again; if it still fails, return to DSH and use Design Studio from the right sidebar.',sent:'Sent to chat',sendFailed:'Could not send to chat'}:{moduleFailed:'加载设计台代码失败',failed:'设计台没能打开',hint:'请刷新重试；仍打不开就回到 DSH 页面，从右侧栏的设计台继续用。',sent:'已发送到对话',sendFailed:'没能发到对话'}
var standaloneDraft=[]
function makeInputActions(){return{
  insertText:function(text){if(typeof text!=='string'||!text)return false;standaloneDraft.push(text);return true},
  submit:function(){var text=standaloneDraft.join('\\n\\n').trim();if(!text)return Promise.resolve(false);var requestId=(globalThis.crypto&&typeof globalThis.crypto.randomUUID==='function')?globalThis.crypto.randomUUID():'r'+Date.now()+Math.random().toString(36).slice(2);var tz='';try{var zone=Intl.DateTimeFormat().resolvedOptions().timeZone||'';if(zone&&zone!=='Etc/Unknown'){new Intl.DateTimeFormat('en',{timeZone:zone});tz=zone}}catch(e){}var payload={session:boot.session,text:text,requestId:requestId};if(tz)payload.clientTimeZone=tz;return fetch('/dsh-design-studio/api/ask',{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}).then(function(r){return r.json().catch(function(){return{}}).then(function(d){if(!r.ok)throw new Error(d&&typeof d.error==='string'?d.error:('HTTP '+r.status));standaloneDraft=[];return true})},function(){throw new Error(TEXT.sendFailed)})}
}}
var entries=new Map()
for(var i=0;i<boot.entries.length;i++)entries.set(boot.entries[i].id,boot.entries[i])
var factories=new Map()
var provided=new Map()
var cache=new Map()
var pendingUrls=new Map()
var pendingKeys=new Map()
var materializing=new Set()
var PROVIDER_HINTS={'react':'@deepseek-ai/dsh-client-ui-react','react/jsx-runtime':'@deepseek-ai/dsh-client-ui-react','react-dom':'@deepseek-ai/dsh-client-ui-react','react-dom/client':'@deepseek-ai/dsh-client-ui-react','@tanstack/react-virtual':'@deepseek-ai/dsh-client-ui-react'}
function recordKey(reg){return reg.chunk?reg.id+'/'+reg.chunk:reg.id}
window.__ModuleLoader__={mode:'live',load:function(reg){if(!reg||typeof reg.id!=='string'||typeof reg.factory!=='function')return;var key=recordKey(reg);if(factories.has(key))return;factories.set(key,reg);if(reg.provides&&typeof reg.provides==='object'){Object.keys(reg.provides).forEach(function(spec){provided.set(spec,{ownerId:reg.id,factory:reg.provides[spec]})})}}}
function absoluteUrl(url){if(/^[a-z][a-z0-9+.-]*:/i.test(url)||url.charAt(0)==='/')return url;return '/'+url}
function chunkUrl(ownerId,fileName){var row=entries.get(ownerId);if(!row)throw new Error('找不到模块 '+ownerId);var url=absoluteUrl(row.url);var start=url.indexOf('/??');if(start<0)throw new Error('模块地址不支持取分块：'+row.url);return url.slice(0,start)+'/'+ownerId+'/'+fileName+'?rev='+encodeURIComponent(row.rev)}
function loadScript(url){var absolute=new URL(url,location.href).href;var existing=pendingUrls.get(absolute);if(existing)return existing;var p=new Promise(function(resolve,reject){var el=document.createElement('script');el.src=absolute;el.async=false;el.setAttribute('data-dsh-standalone','');el.addEventListener('load',function(){el.remove();resolve()},{once:true});el.addEventListener('error',function(){el.remove();reject(new Error(TEXT.moduleFailed+'：'+absolute))},{once:true});document.head.appendChild(el)});pendingUrls.set(absolute,p);return p}
function ensureChunk(ownerId,fileName,seen){var key=ownerId+'/'+fileName;if(cache.has(key))return Promise.resolve(cache.get(key));if(!factories.has(key)){var row=entries.get(ownerId);if(!row)return Promise.reject(new Error('找不到模块 '+ownerId));return loadScript(chunkUrl(ownerId,fileName)).then(function(){if(!factories.has(key))throw new Error('模块分块没有注册：'+key);return ensureModule(key,seen)})}return ensureModule(key,seen)}
function ensureModule(key,seen){if(cache.has(key))return Promise.resolve(cache.get(key));var pending=pendingKeys.get(key);if(pending)return pending;var row=entries.get(key);var loading;if(row){loading=loadScript(absoluteUrl(row.url)).then(function(){var reg=factories.get(key);if(!reg)throw new Error('模块没有注册：'+key);return reg})}else{loading=Promise.resolve(factories.get(key))}var promise=loading.then(function(reg){if(!reg)throw new Error('找不到模块：'+key);var deps=Array.isArray(reg.deps)?reg.deps:[];var chain=Promise.resolve();deps.forEach(function(dep){chain=chain.then(function(){if(dep.slice(0,2)==='./')return ensureChunk(reg.id,dep.slice(2),seen);return ensureExternal(dep,seen)})});return chain}).then(function(){return materialize(key)});pendingKeys.set(key,promise);promise.then(function(){pendingKeys.delete(key)},function(){pendingKeys.delete(key)});return promise}
function ensureExternal(spec,seen){if(provided.has(spec)){var p=provided.get(spec);return ensureModule(p.ownerId,seen).then(function(){return materializeProvided(spec)})}var hint=PROVIDER_HINTS[spec];if(hint)return ensureModule(hint,seen).then(function(){return ensureExternal(spec,seen)});if(entries.has(spec)||factories.has(spec))return ensureModule(spec,seen);return Promise.reject(new Error('缺少依赖模块：'+spec))}
function makeRequire(ownerId){function req(spec){if(typeof spec!=='string')throw new Error('无效的模块名');if(spec.slice(0,2)==='./'){var key=ownerId+'/'+spec.slice(2);if(factories.has(key))return materialize(key);throw new Error('分块还没有加载：'+key)}if(provided.has(spec))return materializeProvided(spec);if(factories.has(spec))return materialize(spec);throw new Error('缺少模块：'+spec)}req.asset=function(ref){return ref};return req}
function materialize(key){if(cache.has(key))return cache.get(key);var reg=factories.get(key);if(!reg)throw new Error('模块还没有注册：'+key);if(materializing.has(key))throw new Error('模块循环依赖：'+key);materializing.add(key);try{var exports=reg.factory(makeRequire(reg.id));cache.set(key,exports);return exports}finally{materializing.delete(key)}}
function materializeProvided(spec){var cacheKey='provided:'+spec;if(cache.has(cacheKey))return cache.get(cacheKey);var p=provided.get(spec);if(!p)throw new Error('缺少模块：'+spec);var exports=p.factory(makeRequire(p.ownerId));cache.set(cacheKey,exports);return exports}
function fatal(err){console.error('[dsh-design-studio] standalone boot failed:',err);rootEl.textContent='';var box=document.createElement('div');box.className='dsa-fatal';var title=document.createElement('b');title.textContent=TEXT.failed;var detail=document.createElement('div');detail.textContent=TEXT.hint;var reason=document.createElement('pre');reason.className='dsa-reason';reason.textContent=err&&err.message?err.message:String(err);box.appendChild(title);box.appendChild(detail);box.appendChild(reason);rootEl.appendChild(box)}
function main(){return ensureModule('@deepseek-ai/dsh-client-ui-react').then(function(){return ensureModule('dsh-design-studio')}).then(function(studio){var standalone=studio&&studio.standalone;if(!standalone||typeof standalone.PreviewTab!=='function')throw new Error('设计台客户端没有提供独立页面入口');standalone.ensureStyle();var dict=LANG==='en'?standalone.EN:standalone.ZH;var t=standalone.makeT({locale:{bind:function(){return function(key){return dict[key]||''}}}});var React=materializeProvided('react');var ReactDOM=materializeProvided('react-dom/client');rootEl.textContent='';ReactDOM.createRoot(rootEl).render(React.createElement(standalone.PreviewTab,{sid:boot.session,sessionId:boot.session,t:t,inputActions:makeInputActions()}))})}
main().catch(fatal)
})()`

function escapeHtml(value) {
  return String(value).replace(/[&<>"\']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]))
}

/** Boot JSON cannot contain a literal ending tag inside an inline script element. */
function jsonForScript(value) {
  return JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')
}

/**
 * If a design studio was opened for a sealed (archived) session volume, its
 * conversation has moved on to the live successor that names it as parent.
 * Resolve the URL session to that successor so the page keeps sending into the
 * same conversation instead of writing to an archived log that cannot run.
 * @param {object} ctx - plugin context, used to read sessionQuery/sessions.
 * @param {string} session - session id from the page URL.
 * @returns {Promise<string>} live session id, or the input when no successor.
 */
async function liveSessionOf(ctx, session) {
  try {
    const q = ctx && typeof ctx.get === 'function' ? ctx.get('sessionQuery') : null
    if (!q || typeof q.listSessions !== 'function') return session
    const rows = await q.listSessions()
    const byId = new Map((rows || []).filter(r => r && r.header).map(r => [r.header.id, r]))
    const self = byId.get(session)
    if (!self) return session
    const reg = ctx && typeof ctx.get === 'function' ? ctx.get('workspaceRegistry') : null
    const archived = new Set((reg && Array.isArray(reg.archivedSessionIds)) ? reg.archivedSessionIds : [])
    const retired = archived.has(session) || !self.live
    if (!retired) return session
    const seen = new Set([session])
    let cursor = session
    let live = null
    for (let i = 0; i < 8; i++) {
      let next = null
      for (const row of rows || []) {
        const h = row && row.header
        if (!h || h.origin === 'subagent') continue
        if (h.parentSession !== cursor) continue
        if (row.live && !archived.has(h.id)) { live = h.id; break }
        if (!next) next = h.id
      }
      if (live || !next || seen.has(next)) break
      seen.add(next)
      cursor = next
    }
    return live || session
  } catch (e) {
    return session
  }
}

function langOf(req) {
  const header = String(req?.headers?.['accept-language'] || '').toLowerCase()
  if (header === '') return 'zh'
  return header.includes('zh') ? 'zh' : 'en'
}

function pageHtml(lang, title, body, tail = '') {
  const copy = COPY[lang] || COPY.en
  const htmlLang = lang === 'zh' ? 'zh-CN' : 'en'
  return '<!doctype html><html lang="' + htmlLang + '"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" href="data:,"><title>' + escapeHtml(title || copy.title) + '</title><style>' + PAGE_CSS + '</style></head><body><script>' + THEME_SCRIPT + '</script><div id="root">' + body + '</div>' + tail + '</body></html>'
}

function errorPage(lang, title, text, withBack = true) {
  const copy = COPY[lang] || COPY.en
  return pageHtml(lang, copy.title, '<div class="dsa-page"><b>' + escapeHtml(title) + '</b><p>' + escapeHtml(text) + '</p>' + (withBack ? '<a href="/">' + escapeHtml(copy.back) + '</a>' : '') + '</div>')
}

function loadingPage(lang) {
  const copy = COPY[lang] || COPY.en
  return '<div class="dsa-boot">' + escapeHtml(copy.loading) + '</div>'
}

function graphEntries(graph) {
  if (!graph || !Array.isArray(graph.entries)) return null
  const entries = []
  for (const row of graph.entries) {
    if (!row || typeof row.id !== 'string' || typeof row.url !== 'string' || typeof row.rev !== 'string') continue
    entries.push({ id: row.id, url: row.url, rev: row.rev })
  }
  return entries
}

/**
 * Build the standalone page HTML from the current client module graph.
 * @param options - graph, session id, and language.
 * @returns complete HTML document, or null when the graph cannot boot the page.
 */
export function buildStandalonePage({ graph, session, lang = 'zh' }) {
  const copy = COPY[lang] || COPY.en
  const entries = graphEntries(graph)
  if (!entries) return null
  if (!entries.some((row) => row.id === CLIENT_ID)) return null
  if (!entries.some((row) => row.id === REACT_ID)) return null
  const boot = { session: String(session), lang: lang === 'en' ? 'en' : 'zh', entries }
  const tail = '<script id="ds-standalone-boot" type="application/json">' + jsonForScript(boot) + '</script><script>' + BOOT_SCRIPT + '</script>'
  return pageHtml(lang, copy.title, loadingPage(lang), tail)
}

function sendHtml(req, res, code, html, extra = {}) {
  const headers = {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    Vary: 'Accept-Language',
    ...extra,
  }
  res.writeHead(code, headers)
  if (req.method === 'HEAD') res.end()
  else res.end(html)
}

function readGraph(ctx, log) {
  let service = null
  try { service = ctx && typeof ctx.get === 'function' ? ctx.get('clientModules') : ctx?.clientModules } catch (e) { log(e) }
  if (!service || typeof service.graph !== 'function') return null
  try { return service.graph() } catch (e) { log(e); return null }
}

/**
 * Create the standalone page handler.
 * @param options - plugin context, admission check, and logger.
 * @returns an async HTTP handler for the exact `/dsh-design-studio/app` route.
 */
export function createStandaloneHandler({ ctx, admit, log }) {
  const warn = (e) => { try { if (typeof log === 'function') log(e) } catch { /* logging must not break the response */ } }
  return async function handleStandalone(req, res) {
    const lang = langOf(req)
    const copy = COPY[lang]
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendHtml(req, res, 405, errorPage(lang, copy.badMethodTitle, copy.badMethodText), { Allow: 'GET, HEAD' })
      return
    }
    if (!admit(req, res)) return
    let session = ''
    try { session = new URL(req.url, 'http://dsh.invalid').searchParams.get('session') || '' } catch (e) { warn(e) }
    if (!session) {
      sendHtml(req, res, 400, errorPage(lang, copy.missingTitle, copy.missingText))
      return
    }
    session = await liveSessionOf(ctx, session)
    const graph = readGraph(ctx, warn)
    if (!graph || !graphEntries(graph)) {
      sendHtml(req, res, 503, errorPage(lang, copy.noGraphTitle, copy.noGraphText))
      return
    }
    const entries = graphEntries(graph)
    if (!entries.some((row) => row.id === CLIENT_ID) || !entries.some((row) => row.id === REACT_ID)) {
      sendHtml(req, res, 503, errorPage(lang, copy.noEntryTitle, copy.noEntryText))
      return
    }
    const html = buildStandalonePage({ graph, session, lang })
    if (!html) {
      sendHtml(req, res, 503, errorPage(lang, copy.noEntryTitle, copy.noEntryText))
      return
    }
    sendHtml(req, res, 200, html)
  }
}

export { APP_PATH, liveSessionOf }
