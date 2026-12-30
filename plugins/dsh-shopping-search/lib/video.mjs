/** Read-only Bilibili video material: official subtitles when logged in, local ASR fallback, optional official AI summary. */
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36'

export function parseBvid(input) {
  const text = String(input ?? '').trim()
  const match = text.match(/BV[0-9A-Za-z]{10}/)
  return match ? match[0] : null
}

async function getJson(url, { timeoutMs = 20000, headers = {} } = {}) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(url, { signal: controller.signal, headers: { 'User-Agent': UA, Referer: 'https://www.bilibili.com/', ...headers } })
    return await response.json()
  } finally {
    clearTimeout(timer)
  }
}

export async function resolveBvid(input, { timeoutMs = 15000 } = {}) {
  const direct = parseBvid(input)
  if (direct) return direct
  const text = String(input ?? '').trim()
  if (!/^https?:\/\//i.test(text)) return null
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(text, { signal: controller.signal, redirect: 'manual', headers: { 'User-Agent': UA } })
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location') || ''
      const match = location.match(/(BV[0-9A-Za-z]{10})/)
      if (match) return match[1]
      if (/^https?:\/\//i.test(location)) return await resolveBvid(location, { timeoutMs })
    }
    return null
  } catch (error) {
    if (error?.name === 'AbortError') return null
    return null
  } finally {
    clearTimeout(timer)
  }
}

/** Fetch view + player metadata; returns subtitle tracks (labels only) and duration. */
export async function fetchVideoMeta(bvid) {
  const view = await getJson(`https://api.bilibili.com/x/web-interface/view?bvid=${encodeURIComponent(bvid)}`)
  if (view?.code !== 0 || !view.data) throw new Error(`view API failed: ${view?.message ?? view?.code ?? 'unknown'}`)
  const data = view.data
  const cid = data.cid ?? data.pages?.[0]?.cid
  const aid = data.aid
  let subtitles = []
  try {
    const player = await getJson(`https://api.bilibili.com/x/player/v2?bvid=${encodeURIComponent(bvid)}&cid=${cid}`, { headers: { Referer: `https://www.bilibili.com/video/${bvid}` } })
    subtitles = player?.data?.subtitle?.subtitles ?? []
  } catch (error) {
    subtitles = []
  }
  return { bvid, aid, cid, title: data.title ?? '', owner: data.owner?.name ?? '', desc: data.desc ?? '', duration: data.duration ?? 0, subtitles }
}

/** First public subtitle track's text (no cookie login state is sent; only works when tracks are visible anonymously). */
export async function fetchPublicSubtitle(meta, { timeoutMs = 20000 } = {}) {
  const track = meta.subtitles?.find((t) => t?.subtitle_url)
  if (!track) return null
  const url = track.subtitle_url.startsWith('//') ? `https:${track.subtitle_url}` : track.subtitle_url
  const json = await getJson(url, { timeoutMs })
  const body = Array.isArray(json?.body) ? json.body : []
  if (!body.length) return null
  return { lan: track.lan ?? '', text: body.map((b) => String(b.content ?? '').trim()).filter(Boolean).join('\n') }
}

/** Extract a Word's audio+video as an m4s audio stream via the dash playurl API into destDir. */
export async function downloadAudio(bvid, meta, destDir, { timeoutMs = 180000 } = {}) {
  const play = await getJson(`https://api.bilibili.com/x/player/playurl?bvid=${encodeURIComponent(bvid)}&cid=${meta.cid}&fnval=16&fourk=0`, { timeoutMs: 20000 })
  if (play?.code !== 0) throw new Error(`playurl API failed: ${play?.message ?? play?.code ?? 'unknown'}`)
  const audios = play.data?.dash?.audio ?? []
  if (!audios.length) throw new Error('no audio stream returned by playurl API')
  const audio = audios.find((a) => a.id === 30216) ?? audios[0]
  fs.mkdirSync(destDir, { recursive: true })
  const file = path.join(destDir, 'audio.m4s')
  if (fs.existsSync(file) && fs.statSync(file).size > 1024) return file
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(audio.baseUrl, { signal: controller.signal, headers: { 'User-Agent': UA, Referer: `https://www.bilibili.com/video/${bvid}` } })
    if (!response.ok) throw new Error(`audio download HTTP ${response.status}`)
    fs.writeFileSync(file, Buffer.from(await response.arrayBuffer()))
    return file
  } finally {
    clearTimeout(timer)
  }
}

/** Run the local SenseVoice helper; returns transcript text and timing. */
export function transcribeAudio(audioFile, { transcribeScript = '/data/ida/tools/asr/transcribe.mjs', threads = 16, timeoutMs = 600000 } = {}) {
  if (!fs.existsSync(transcribeScript)) throw new Error(`transcribe helper missing: ${transcribeScript}`)
  const started = Date.now()
  const result = spawnSync(process.execPath, [transcribeScript, audioFile, '--lang', 'zh', '--threads', String(threads)], { encoding: 'utf8', timeout: timeoutMs })
  if (result.status !== 0) throw new Error(String(result.stderr || result.error?.message || 'transcribe helper failed').slice(-400))
  const transcriptFile = audioFile.replace(/\.[^.]+$/, '') + '.txt'
  const text = fs.existsSync(transcriptFile) ? fs.readFileSync(transcriptFile, 'utf8') : String(result.stdout ?? '')
  return { text, seconds: (Date.now() - started) / 1000 }
}


/** Merge tiny per-line site subtitles into readable timestamped paragraphs. */
export function formatSubtitleRows(rows, { mergeSeconds = 12 } = {}) {
  const list = Array.isArray(rows) ? rows : []
  const lines = []
  let bucket = ''
  let bucketStart = null
  const flush = () => {
    if (!bucket) return
    const m = Math.floor(bucketStart / 60)
    const sec = String(Math.floor(bucketStart % 60)).padStart(2, '0')
    lines.push(`[${m}:${sec}] ${bucket}`)
    bucket = ''
    bucketStart = null
  }
  for (const row of list) {
    const text = String(row?.content ?? '').trim()
    if (!text) continue
    const seconds = Number.parseFloat(String(row?.from ?? '').replace(/s$/, ''))
    const start = Number.isFinite(seconds) ? seconds : (bucketStart ?? 0)
    if (bucketStart === null) bucketStart = start
    bucket += text
    if (start - bucketStart >= mergeSeconds) flush()
  }
  flush()
  return lines.join('\n')
}

/** Keep the whole transcript when it fits; otherwise give every timestamped line an equal share of the budget. */
export function compactTranscript(text, { maxChars = 12000 } = {}) {
  const lines = String(text ?? '').split(/\r?\n/).filter((line) => line.trim())
  const total = lines.reduce((sum, line) => sum + line.length + 1, 0)
  if (total <= maxChars) return lines.join('\n')
  const perLine = Math.max(80, Math.floor(maxChars / lines.length) - 2)
  return lines.map((line) => line.length > perLine ? `${line.slice(0, perLine)}…（节选）` : line).join('\n')
}
