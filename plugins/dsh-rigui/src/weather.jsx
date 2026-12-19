// 顶部大卡片的天空：接真实天气（Open-Meteo，免 key），像 iOS 天气小组件那样一直在动
// - 晴天有太阳光晕、夜里有星星和月亮、多云有慢慢飘的云、下雨下雪有粒子、雷雨会闪
// - 日出日落前后天边带一点暖色
import React, { useEffect, useRef, useState } from 'react'

const CACHE = 'dsh-rigui:weather', CITY = 'dsh-rigui:city'
const ls = { get: (k) => { try { return JSON.parse(localStorage.getItem(k)) } catch (e) { return null } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)) } catch (e) {} } }

// WMO 天气代码 → 类型
export function kindOf(code) {
  if (code === 0 || code === 1) return 'clear'
  if (code === 2) return 'partly'
  if (code === 3) return 'cloudy'
  if (code === 45 || code === 48) return 'fog'
  if (code >= 51 && code <= 57) return 'drizzle'
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return 'rain'
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow'
  if (code >= 95) return 'thunder'
  return 'cloudy'
}
export const LABEL = { clear: '晴', partly: '多云', cloudy: '阴', fog: '雾', drizzle: '小雨', rain: '雨', snow: '雪', thunder: '雷雨' }

async function api(endpoint, payload) {
  const r = await fetch('api/rigui', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ endpoint, payload }) })
  const j = await r.json(); if (!j.ok) throw new Error(j.error || 'failed'); return j.result
}
const OM = 'https://api.open-meteo.com/v1/forecast?current=temperature_2m,apparent_temperature,weather_code,is_day,relative_humidity_2m,wind_speed_10m&hourly=temperature_2m,weather_code&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset&timezone=auto&forecast_days=7'
async function fetchForecast(lat, lon) {
  try { const d = await api('weather', { lat, lon }); if (d && d.daily && d.daily.time && d.daily.time.length >= 7) return d } catch (e) {}
  const r = await fetch(`${OM}&latitude=${lat}&longitude=${lon}`); return r.json()      // 主机没重启（还是旧接口、只给两天）时，直接请求
}
async function geocode(name) {
  try { return await api('geo', { name }) } catch (e) {}
  const r = await fetch('https://geocoding-api.open-meteo.com/v1/search?count=1&language=zh&name=' + encodeURIComponent(name)); return r.json()
}

export function useWeather() {
  const [city, setCityState] = useState(() => ls.get(CITY))       // {name, lat, lon}
  const [w, setW] = useState(() => { const c = ls.get(CACHE); return c && c.city && city && c.city === city.name ? c : null })
  const [err, setErr] = useState('')
  const load = async (c, force) => {
    if (!c) return
    const cached = ls.get(CACHE)
    if (!force && cached && cached.days && cached.days.length >= 7 && cached.city === c.name && Date.now() - cached.at < 30 * 60000) { setW(cached); return }
    try {
      const d = await fetchForecast(c.lat, c.lon)
      const cur = d.current, nowIso = cur.time
      const i0 = Math.max(0, d.hourly.time.findIndex((t) => t >= nowIso.slice(0, 13)))
      const out = {
        city: c.name, at: Date.now(), temp: Math.round(cur.temperature_2m), feels: Math.round(cur.apparent_temperature), code: cur.weather_code, isDay: !!cur.is_day,
        hum: cur.relative_humidity_2m, wind: cur.wind_speed_10m, hi: Math.round(d.daily.temperature_2m_max[0]), lo: Math.round(d.daily.temperature_2m_min[0]),
        sunrise: d.daily.sunrise[0], sunset: d.daily.sunset[0],
        days: (d.daily.time || []).map((t, k) => ({ date: t, code: d.daily.weather_code ? d.daily.weather_code[k] : cur.weather_code, hi: Math.round(d.daily.temperature_2m_max[k]), lo: Math.round(d.daily.temperature_2m_min[k]), pop: d.daily.precipitation_probability_max ? d.daily.precipitation_probability_max[k] : null })),
        hourly: d.hourly.time.slice(i0 + 1, i0 + 6).map((t, k) => ({ h: +t.slice(11, 13), temp: Math.round(d.hourly.temperature_2m[i0 + 1 + k]), code: d.hourly.weather_code[i0 + 1 + k] })),
        rainSoon: d.hourly.weather_code.slice(i0, i0 + 6).some((x) => kindOf(x) === 'rain' || kindOf(x) === 'thunder' || kindOf(x) === 'drizzle'),
        // 今天到现在下了几个小时的雪：积雪按这个预先铺好
        snowHrs: d.hourly.weather_code.slice(Math.max(0, d.hourly.time.findIndex((t) => t.slice(0, 10) === nowIso.slice(0, 10))), i0 + 1).filter((x) => kindOf(x) === 'snow').length,
      }
      ls.set(CACHE, out); setW(out); setErr('')
    } catch (e) { setErr('天气没取到') }
  }
  useEffect(() => { load(city); const iv = setInterval(() => load(city), 30 * 60000); return () => clearInterval(iv) }, [city && city.name])
  const setCity = async (name) => {
    name = String(name || '').trim(); if (!name) return
    try {
      const g = await geocode(name), r = g.results && g.results[0]
      if (!r) { setErr('没找到「' + name + '」'); return }
      const c = { name: r.name, lat: r.latitude, lon: r.longitude }
      ls.set(CITY, c); setCityState(c); load(c, true)
    } catch (e) { setErr('天气没取到') }
  }
  return { w, city, setCity, err }
}

const ICON = {
  clear: (n) => n ? <path d="M15 4a7 7 0 1 0 5 12A8 8 0 0 1 15 4z" fill="currentColor" /> : <><circle cx="12" cy="12" r="4.5" fill="currentColor" />{[0, 45, 90, 135, 180, 225, 270, 315].map((d) => <line key={d} x1="12" y1="2.5" x2="12" y2="5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" transform={`rotate(${d} 12 12)`} />)}</>,
  cloud: () => <path d="M7 18h10a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.2 11 3.5 3.5 0 0 0 7 18z" fill="currentColor" />,
}
export function WIcon({ code, night, size = 18 }) {
  const k = kindOf(code)
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className={'lf-wi k-' + k}>
      {k === 'clear' ? ICON.clear(night) : k === 'partly' ? <><g opacity=".9" transform="translate(-3 -3) scale(.8)">{ICON.clear(night)}</g><g transform="translate(3 3) scale(.85)">{ICON.cloud()}</g></> : <>{ICON.cloud()}
        {(k === 'rain' || k === 'drizzle' || k === 'thunder') && [8, 12, 16].map((x) => <line key={x} x1={x} y1="20" x2={x - 1} y2="23" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />)}
        {k === 'snow' && [8, 12, 16].map((x) => <circle key={x} cx={x} cy="21.5" r="1.2" fill="currentColor" />)}</>}
    </svg>
  )
}

// 右上角：气温、天气、最高最低
export function WeatherBadge({ weather, onFlip }) {
  const { w, city, setCity, err } = weather
  const [edit, setEdit] = useState(false)
  if (!city || edit) {
    return (
      <div className="lf-wbadge">
        <form onSubmit={(e) => { e.preventDefault(); setCity(e.currentTarget.city.value); setEdit(false) }}>
          <input name="city" className="lf-wb-input" autoFocus={edit} defaultValue={city ? city.name : ''} placeholder="输入城市看天气" aria-label="城市" onBlur={(e) => { if (e.target.value.trim()) { setCity(e.target.value); setEdit(false) } else setEdit(false) }} />
        </form>
        {err && <div className="lf-wb-sub">{err}</div>}
      </div>
    )
  }
  if (!w) return <div className="lf-wbadge"><div className="lf-wb-sub">{err || '正在看天…'}</div></div>
  const k = kindOf(w.code)
  return (
    <div className="lf-wbadge compact" title={LABEL[k] + ' · 点一下看 7 天'}>
      <button type="button" className="lf-wb-hit lf-wb-city" onClick={onFlip}>{w.city}</button>
      <button type="button" className="lf-wb-hit lf-wb-temp" onClick={onFlip}>{w.temp}°</button>
      <button type="button" className="lf-wb-hit lf-wb-sub" onClick={onFlip}>最高 {w.hi}°  最低 {w.lo}°</button>
    </div>
  )
}

// 主卡片换成天气：不转卡片。天空不动，前面的内容退到雾里，温度数字从右上角飞到左边变大，7 天一列列浮上来
let wxClose = null
export function toggleWx(card, force) {
  if (!card) return
  const on = force != null ? force : !card.classList.contains('wx-on')
  if (on === card.classList.contains('wx-on')) return
  const small = card.querySelector('.lf-wbadge .lf-wb-temp'), big = card.querySelector('.lf-wxback .lf-wk-temp')
  const fly = (from, to, el, back) => {
    if (!from || !to || !el || !el.animate) return
    el.getAnimations && el.getAnimations().forEach((x) => x.cancel())
    const a = from.getBoundingClientRect(), b = to.getBoundingClientRect(); if (!a.width || !b.width) return
    const s = a.height / b.height, dy = a.top - b.top
    const fromT = `translate(${a.left - b.left}px, ${dy}px) scale(${s})`
    el.animate(back ? [{ transform: 'none', opacity: 1 }, { transform: fromT, opacity: 0 }] : [{ transform: fromT, opacity: 0.6 }, { transform: 'none', opacity: 1 }],
      { duration: back ? 420 : 720, easing: back ? 'cubic-bezier(.4,0,.6,1)' : 'cubic-bezier(.2,.9,.25,1.05)', fill: back ? 'forwards' : 'backwards' })
  }
  if (on) {
    card.classList.add('wx-on')
    if (big) { big.style.transformOrigin = '0 0'; fly(small, big, big, false) }
    if (wxClose) wxClose()
    const k = (e) => { if (e.target.closest && e.target.closest('.lf-wk-edit')) return; toggleWx(card, false) }
    const esc = (e) => { if (e.key === 'Escape') toggleWx(card, false) }
    const t = setTimeout(() => document.addEventListener('click', k), 0)
    window.addEventListener('keydown', esc)
    wxClose = () => { clearTimeout(t); document.removeEventListener('click', k); window.removeEventListener('keydown', esc); wxClose = null }
  } else {
    if (wxClose) wxClose()
    if (big) fly(small, big, big, true)
    card.classList.remove('wx-on')
  }
}

const WD = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
// 主卡片背面：7 天预报。卡片很宽，所以一天一列（iOS 大号天气小组件的横排版），温度条竖着画在本周最低~最高之间
export function WeekWeather({ weather }) {
  const { w, setCity } = weather
  const [edit, setEdit] = useState(false)
  if (!w || !w.days) return <div className="lf-wk"><div className="lf-wk-empty">{weather.err || '正在看天…'}</div></div>
  const days = w.days.slice(0, 7)
  const mn = Math.min(...days.map((d) => d.lo)), mx = Math.max(...days.map((d) => d.hi)), span = Math.max(1, mx - mn)
  const col = (t) => (t <= 5 ? '#7FC8FF' : t <= 15 ? '#8EE3C8' : t <= 24 ? '#FFD36B' : t <= 30 ? '#FFA94D' : '#FF7A59')
  const k0 = kindOf(w.code)
  return (
    <div className="lf-wk">
      <div className="lf-wk-head">
        <div className="lf-wk-now">
          {edit
            ? <form className="lf-wk-edit" onSubmit={(e) => { e.preventDefault(); setCity(e.currentTarget.city.value); setEdit(false) }} onClick={(e) => e.stopPropagation()}>
                <input name="city" className="lf-wb-input" autoFocus defaultValue={w.city} placeholder="输入城市" aria-label="城市" onBlur={() => setEdit(false)} />
              </form>
            : <button type="button" className="lf-wk-city lf-wk-edit" onClick={(e) => { e.stopPropagation(); setEdit(true) }} title="换城市">{w.city}<span>换城市</span></button>}
          <div className="lf-wk-temp">{w.temp}°</div>
          <div className="lf-wk-sub"><WIcon code={w.code} night={!w.isDay} size={16} />{LABEL[k0]} · 体感 {w.feels}° · 湿度 {w.hum}%</div>
        </div>
        <span className="lf-wk-title">未来 7 天 · 点任意处翻回</span>
      </div>
      <ul className="lf-wk-cols">
        {days.map((d, i) => {
          const dt = new Date(d.date + 'T12:00:00')
          const a = ((d.lo - mn) / span) * 100, b = ((d.hi - mn) / span) * 100
          return (
            <li key={d.date} className={i === 0 ? 'today' : ''} style={{ '--i': i }}>
              <span className="lf-wk-day">{i === 0 ? '今天' : WD[dt.getDay()]}</span>
              <span className="lf-wk-ic"><WIcon code={d.code} size={26} /></span>
              <em className="lf-wk-pop">{d.pop >= 30 ? d.pop + '%' : ''}</em>
              <b className="lf-wk-hi">{d.hi}°</b>
              <span className="lf-wk-bar">
                <i style={{ bottom: a + '%', height: Math.max(6, b - a) + '%', background: `linear-gradient(0deg,${col(d.lo)},${col(d.hi)})` }} />
                {i === 0 && w.temp != null && <b style={{ bottom: Math.min(100, Math.max(0, ((w.temp - mn) / span) * 100)) + '%' }} />}
              </span>
              <span className="lf-wk-lo">{d.lo}°</span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

export const WEATHER_CSS = `
@keyframes lf-aurora{from{transform:translate(0,0) scale(1)}to{transform:translate(8%,6%) scale(1.15)}}
.lf-hero-sky{position:relative;z-index:1}
.lf-hero-sky h1,.lf-hero-sky p,.lf-hero-sky .lf-vision{text-shadow:0 1px 12px rgba(0,0,0,.18)}
/* 左栏只有一个“东西”：输入框。其余全是字，不做框，不跟它抢 */
.lf-root .lf-glassy .lf-input{height:62px;border-radius:999px;padding:0 66px 0 26px;font-size:17px;color:#fff;caret-color:#fff;
  background:rgba(255,255,255,.2)!important;-webkit-backdrop-filter:blur(24px) saturate(1.15);backdrop-filter:blur(24px) saturate(1.15);
  box-shadow:0 18px 40px -18px rgba(0,0,0,.38),0 2px 6px -2px rgba(0,0,0,.12)!important;transition:background .25s,box-shadow .25s}
.lf-glassy .lf-sayform{border-radius:999px}
.lf-glassy .lf-sayform::before{content:'';position:absolute;inset:0;border-radius:inherit;padding:1px;pointer-events:none;background:linear-gradient(180deg,rgba(255,255,255,var(--edge-t,.6)),rgba(255,255,255,.08) 45%,rgba(255,255,255,.05) 70%,rgba(255,255,255,var(--edge-b,.2)));-webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);-webkit-mask-composite:xor;mask:linear-gradient(#000 0 0) content-box exclude,linear-gradient(#000 0 0);transition:opacity .25s;z-index:1}
.lf-glassy .lf-input::placeholder{color:rgba(255,255,255,.78)}
.lf-root .lf-glassy .lf-input:hover{background:rgba(255,255,255,.24)!important}
.lf-root .lf-glassy .lf-input:focus{background:rgba(255,255,255,.27)!important;box-shadow:0 0 0 6px rgba(255,255,255,.08),0 20px 44px -18px rgba(0,0,0,.42)!important}
.lf-glassy .lf-sayform:focus-within{--edge-t:.85;--edge-b:.3}
.lf-root .lf-glassy .lf-send{top:7px;right:7px;width:48px;height:48px;border-radius:999px;z-index:2}
.lf-root .lf-glassy .lf-send:disabled{background:rgba(255,255,255,.14);color:rgba(255,255,255,.7)}
/* 目标：输入框右边一颗可按压的靶子，悬停才说话 */
.lf-sayrow{display:flex;align-items:center;gap:14px}
.lf-root .lf-glassy .gl-entry{flex:none;width:52px;height:52px;padding:0;margin:0;justify-content:center;border-radius:999px;gap:0;
  background:rgba(255,255,255,.1);-webkit-backdrop-filter:blur(18px);backdrop-filter:blur(18px);
  box-shadow:inset 0 1px 0 rgba(255,255,255,.35),inset 0 -1px 0 rgba(255,255,255,.08),0 6px 16px -8px rgba(0,0,0,.35);
  transition:transform .25s cubic-bezier(.2,.9,.3,1.4),background .2s,box-shadow .2s}
.lf-root .lf-glassy .gl-entry>span{display:none}
.lf-root .lf-glassy .gl-entry svg{width:28px;height:28px;filter:drop-shadow(0 1px 2px rgba(0,0,0,.2))}
.lf-root .lf-glassy .gl-entry:hover{background:rgba(255,255,255,.18);transform:translateY(-2px)}
.lf-root .lf-glassy .gl-entry:active{transform:translateY(1px) scale(.9);background:rgba(255,255,255,.08);box-shadow:inset 0 2px 6px rgba(0,0,0,.25),inset 0 -1px 0 rgba(255,255,255,.15)}
.lf-glassy .gl-entry.fresh::after{top:6px;right:6px}
.lf-glassy .gl-entry::before{content:attr(data-tip);position:absolute;bottom:calc(100% + 10px);left:50%;transform:translate(-50%,4px);padding:6px 11px;border-radius:999px;white-space:nowrap;
  background:rgba(20,24,40,.72);-webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px);color:#fff;font-size:12.5px;line-height:1.2;pointer-events:none;opacity:0;transition:opacity .18s,transform .22s cubic-bezier(.2,.8,.2,1)}
.lf-glassy .gl-entry:hover::before,.lf-glassy .gl-entry:focus-visible::before{opacity:1;transform:translate(-50%,0)}
/* 输入框下方：平时两行字，点进/开始输入就退场 */
.lf-idle-stack{display:grid}
.lf-idle-stack>*{grid-area:1/1;align-self:start}
.lf-idle{display:flex;flex-direction:column;gap:12px;transition:opacity .25s,transform .35s cubic-bezier(.2,.8,.2,1),filter .25s}
.lf-idle-stack.focus .lf-idle{opacity:0;transform:translateY(6px);filter:blur(3px);pointer-events:none}
.lf-glassy .lf-idle .lf-vision{margin-top:0}
.lf-story{margin:0;font-size:14px;line-height:1.7;color:rgba(244,245,241,.7);max-width:520px}
.lf-glassy .lf-below>*{animation:lf-belowin .35s cubic-bezier(.2,.8,.2,1) both}
@keyframes lf-belowin{from{opacity:0;transform:translateY(-4px)}to{opacity:1;transform:none}}
/* 输入框沉到左栏底部，像对话框；它上面一格：平时是关系提示，点进输入框就换成建议 */
.lf-glassy .lf-nudges{display:grid;align-items:start;margin:0;gap:0}
.lf-glassy .lf-nudges>*{grid-area:1/1}
.lf-sugs{display:flex;flex-wrap:wrap;gap:4px 2px}
.lf-root .lf-sug{display:inline-flex;align-items:center;gap:6px;height:30px;padding:0 10px;border:0;border-radius:999px;background:transparent;color:rgba(255,255,255,.85);font:inherit;font-size:13.5px;
  opacity:0;transform:translateY(-6px);pointer-events:none;transition:opacity .22s,transform .3s cubic-bezier(.2,.8,.2,1),background .2s}
.lf-sugs.on .lf-sug{opacity:1;transform:none;pointer-events:auto}
.lf-root .lf-sug:hover{background:rgba(255,255,255,.12);color:#fff}
.lf-sug em{font-style:normal;color:rgba(255,255,255,.5);font-variant-numeric:tabular-nums}
.lf-sug.due em{color:var(--c)}
.lf-sug-dot{width:6px;height:6px;border-radius:3px;background:var(--c)}
.lf-root .lf-glassy .lf-tip{padding:2px 0;margin:0;width:100%;max-width:560px;background:transparent!important;box-shadow:none!important;border-radius:0;color:rgba(255,255,255,.75);font-size:14px;gap:8px;transition:color .2s}
.lf-root .lf-glassy .lf-tip:hover,.lf-root .lf-glassy .lf-tip.on{color:#fff}
/* 和上面愿景那颗点左对齐：第一颗点宽 6，与愿景的点同宽 */
.lf-glassy .lf-tip-dots i{width:6px;height:6px;border-radius:3px}
.lf-glassy .lf-tip-dots b{width:10px}
.lf-glassy .lf-below{padding:0 0 0 2px}
.lf-glassy .lf-below .lf-sugs{margin:0 0 0 -8px;align-self:start}
.lf-root .lf-wb-hours,.lf-root .lf-wb-input{border-radius:999px}
.lf-root .lf-wb-hours{padding:8px 16px;background:rgba(255,255,255,.1);box-shadow:inset 0 1px 0 rgba(255,255,255,.3)}
.lf-root .lf-glassy :focus-visible:not(input){outline:none;box-shadow:0 0 0 2px rgba(255,255,255,.5)}
.lf-wb-input:focus{background:rgba(255,255,255,.22);box-shadow:inset 0 1px 0 rgba(255,255,255,.5),0 0 0 4px rgba(255,255,255,.08)}
/* 天气角标 */
.lf-wbadge{position:absolute;top:26px;right:30px;z-index:2;display:flex;flex-direction:column;align-items:flex-end;gap:2px;color:#fff;text-shadow:0 1px 10px rgba(0,0,0,.2);min-width:160px;animation:lf-swap .5s cubic-bezier(.2,.8,.2,1) both}
.lf-root .lf-wb-city{border:0;background:transparent;padding:0;color:rgba(255,255,255,.85);font:inherit;font-size:14px;font-weight:600;cursor:pointer}
.lf-wb-city:hover{text-decoration:underline}
.lf-wb-temp{font-size:58px;font-weight:300;line-height:1;letter-spacing:-.04em;font-variant-numeric:tabular-nums}
.lf-wb-sub{display:inline-flex;align-items:center;gap:5px;font-size:13px;color:rgba(255,255,255,.88)}
.lf-wb-hours{display:flex;gap:12px;margin-top:10px;padding:8px 12px;border-radius:16px;background:rgba(255,255,255,.14);-webkit-backdrop-filter:blur(14px);backdrop-filter:blur(14px);box-shadow:inset 0 0 0 1px rgba(255,255,255,.2)}
.lf-wb-hours span{display:flex;flex-direction:column;align-items:center;gap:3px;font-size:11.5px}
.lf-wb-hours em{font-style:normal;color:rgba(255,255,255,.7)}
.lf-wb-hours b{font-weight:600;font-variant-numeric:tabular-nums}
.lf-wb-input{width:170px;height:34px;padding:0 14px;border:0;border-radius:17px;background:rgba(255,255,255,.18);color:#fff;font:inherit;font-size:13px;outline:none;box-shadow:inset 0 0 0 1px rgba(255,255,255,.3)}
.lf-wb-input::placeholder{color:rgba(255,255,255,.7)}
.lf-wi{flex:none}
.lf-wi.k-clear{color:#FFE28A}
/* 角标精简：城市、现在、今天区间，三处都能点，点了翻仪表盘 */
.lf-wbadge.compact{gap:0;min-width:0;transition:opacity .3s,transform .3s}
.lf-root .lf-wb-hit{border:0;background:transparent;padding:0;color:inherit;font:inherit;cursor:pointer;text-align:right;text-shadow:inherit;transition:opacity .2s,transform .2s}
.lf-root .lf-wb-hit:hover{opacity:.82}
.lf-root .lf-wb-hit:active{transform:scale(.97)}
.lf-root .lf-wbadge.compact .lf-wb-city{font-size:14px;font-weight:600;color:rgba(255,255,255,.88)}
.lf-root .lf-wbadge.compact .lf-wb-city:hover{text-decoration:none}
.lf-root .lf-wbadge.compact .lf-wb-temp{font-size:44px;font-weight:300;line-height:1.05;letter-spacing:-.04em}
.lf-root .lf-wbadge.compact .lf-wb-sub{font-size:12.5px;color:rgba(255,255,255,.85);white-space:pre}
/* 主卡片切到天气：不翻卡，前景退雾，天气浮上来 */
.lf-wxback{position:absolute;inset:0;z-index:2;padding:32px 36px;opacity:0;visibility:hidden;pointer-events:none;transition:opacity .45s cubic-bezier(.2,.8,.2,1),visibility 0s linear .45s}
[data-card=hero].wx-on .lf-wxback{opacity:1;visibility:visible;pointer-events:auto;transition:opacity .45s cubic-bezier(.2,.8,.2,1) .08s,visibility 0s}
[data-card=hero] .lf-hero-sky,[data-card=hero] .lf-wbadge{transition:opacity .4s cubic-bezier(.2,.8,.2,1),filter .5s cubic-bezier(.2,.8,.2,1),transform .6s cubic-bezier(.2,.8,.2,1)}
[data-card=hero].wx-on .lf-hero-sky{opacity:0;filter:blur(12px);transform:scale(.97);pointer-events:none}
[data-card=hero].wx-on .lf-wbadge{opacity:0;pointer-events:none;animation:none}
.lf-wxback .lf-wk{min-height:100%;height:100%}
.lf-wxback .lf-wk-cols{transform:translateY(18px) scale(.97);opacity:0;transition:transform .7s cubic-bezier(.2,.9,.25,1.05),opacity .45s}
[data-card=hero].wx-on .lf-wk-cols{transform:none;opacity:1}
.lf-wxback .lf-wk-cols li{animation:none;opacity:0;transform:translateY(16px);filter:blur(4px);transition:opacity .4s,transform .6s cubic-bezier(.2,.9,.25,1.1),filter .45s}
[data-card=hero].wx-on .lf-wk-cols li{opacity:1;transform:none;filter:none;transition-delay:calc(.1s + var(--i) * .045s)}
.lf-wxback .lf-wk-bar i{transform:scaleY(0);transform-origin:bottom;transition:transform .7s cubic-bezier(.2,.9,.25,1.05)}
[data-card=hero].wx-on .lf-wk-bar i{transform:none;transition-delay:calc(.28s + var(--i) * .045s)}
.lf-wxback .lf-wk-sub,.lf-wxback .lf-wk-city,.lf-wxback .lf-wk-title{opacity:0;transform:translateY(8px);transition:opacity .4s,transform .5s cubic-bezier(.2,.8,.2,1)}
[data-card=hero].wx-on .lf-wk-sub,[data-card=hero].wx-on .lf-wk-city,[data-card=hero].wx-on .lf-wk-title{opacity:1;transform:none}
[data-card=hero].wx-on .lf-wk-city{transition-delay:.12s}[data-card=hero].wx-on .lf-wk-sub{transition-delay:.2s}[data-card=hero].wx-on .lf-wk-title{transition-delay:.35s}
/* 主卡片背面 */
.lf-wk{position:relative;z-index:1;display:grid;grid-template-columns:minmax(220px,.8fr) 2.2fr;gap:28px;align-items:stretch;min-height:380px;color:#fff;cursor:pointer}
.lf-wk-head{display:flex;flex-direction:column;justify-content:space-between;padding:4px 0}
.lf-wk-now{display:flex;flex-direction:column;align-items:flex-start;gap:4px}
.lf-root .lf-wk-city{display:inline-flex;align-items:baseline;gap:8px;border:0;background:transparent;padding:0;color:#fff;font:inherit;font-size:22px;font-weight:650;cursor:pointer;text-shadow:0 1px 10px rgba(0,0,0,.18)}
.lf-wk-city span{font-size:12px;font-weight:500;color:rgba(255,255,255,.6);opacity:0;transition:opacity .2s}
.lf-wk-city:hover span{opacity:1}
.lf-wk-edit .lf-wb-input{width:160px}
.lf-wk-temp{font-size:88px;font-weight:250;line-height:1;letter-spacing:-.05em;font-variant-numeric:tabular-nums;text-shadow:0 2px 18px rgba(0,0,0,.15)}
.lf-wk-sub{display:inline-flex;align-items:center;gap:6px;font-size:14px;color:rgba(255,255,255,.85)}
.lf-wk-title{font-size:12.5px;color:rgba(255,255,255,.6);letter-spacing:.02em}
.lf-wk-cols{list-style:none;margin:0;padding:18px 14px;display:grid;grid-template-columns:repeat(7,1fr);gap:4px;border-radius:28px;
  background:linear-gradient(180deg,rgba(255,255,255,.18),rgba(255,255,255,.08));box-shadow:inset 0 1px 0 rgba(255,255,255,.35),inset 0 -1px 0 rgba(255,255,255,.08)}
.lf-wk-cols li{display:grid;grid-template-rows:auto 34px 16px auto 1fr auto;justify-items:center;align-items:center;gap:6px;padding:6px 0;border-radius:18px;font-variant-numeric:tabular-nums;animation:lf-wkin .45s cubic-bezier(.2,.8,.2,1) both}
.lf-wk-cols li.today{background:rgba(255,255,255,.12)}
@keyframes lf-wkin{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
.lf-wk-day{font-size:14px;font-weight:650}
.lf-wk-pop{font-style:normal;font-size:11.5px;font-weight:700;color:#8FD3FF}
.lf-wk-hi{font-size:17px;font-weight:650}
.lf-wk-lo{font-size:15px;color:rgba(255,255,255,.6)}
.lf-wk-bar{position:relative;width:6px;height:100%;min-height:110px;border-radius:3px;background:rgba(0,0,0,.18)}
.lf-wk-bar i{position:absolute;left:0;right:0;border-radius:3px}
.lf-wk-bar b{position:absolute;left:50%;width:11px;height:11px;margin:0 0 -5.5px -5.5px;border-radius:50%;background:#fff;box-shadow:0 0 0 2px rgba(0,0,0,.25)}
@container lf (max-width:680px){.lf-wk{grid-template-columns:1fr}}
.lf-wk-empty{padding:40px 0;text-align:center;color:rgba(255,255,255,.75)}
`
