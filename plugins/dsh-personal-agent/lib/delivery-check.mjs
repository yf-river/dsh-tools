/** Post-delivery merge check: node --check on changed JS/MJS files, then the plugin's full test suite. */
import { spawn } from 'node:child_process'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

export const DEFAULT_MERGE_CHECK_TIMEOUT_MS = 300_000
export const DEFAULT_MAX_FIX_ATTEMPTS = 2
export const MERGE_CHECK_OUTPUT_LIMIT = 2000

function tail(text, limit = MERGE_CHECK_OUTPUT_LIMIT) {
  const s = String(text || '')
  return s.length > limit ? s.slice(-limit) : s
}

function runCommand(cmd, args, { cwd, timeoutMs, env }) {
  return new Promise((resolvePromise) => {
    let stdout = ''
    let stderr = ''
    let timedOut = false
    let settled = false
    let child
    const finish = (result) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolvePromise(result)
    }
    const timer = setTimeout(() => {
      timedOut = true
      try { child?.kill('SIGKILL') } catch {}
    }, Math.max(1000, Number(timeoutMs) || DEFAULT_MERGE_CHECK_TIMEOUT_MS))
    timer.unref?.()
    try {
      const childEnv = { ...process.env, ...(env || {}), DSH_PERSONAL_AGENT_MERGE_CHECK_DEPTH: String(Number(process.env.DSH_PERSONAL_AGENT_MERGE_CHECK_DEPTH || 0) + 1) }
      delete childEnv.NODE_OPTIONS
      delete childEnv.NODE_TEST_CONTEXT
      delete childEnv.NODE_TEST_WORKER_ID
      child = spawn(cmd, args, { cwd, env: childEnv, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    } catch (error) {
      finish({ ok: false, code: null, stdout, stderr: stderr + String(error?.message || error), timedOut })
      return
    }
    child.stdout.on('data', (chunk) => { stdout += String(chunk) })
    child.stderr.on('data', (chunk) => { stderr += String(chunk) })
    child.on('error', (error) => { stderr += String(error?.message || error); finish({ ok: false, code: null, stdout, stderr, timedOut }) })
    child.on('close', (code) => finish({ ok: code === 0 && !timedOut, code, stdout, stderr, timedOut }))
  })
}

/** Parse "改动文件：" lines / paths from Worker reports and keep the ones inside the plugin dir. */
export function changedFilesForCheck(reports = [], pluginDir) {
  const root = resolve(String(pluginDir || ''))
  const found = new Set()
  for (const report of reports) {
    const text = String(report || '')
    const lines = text.split('\n')
    const collect = (raw) => {
      const value = String(raw || '').trim()
      if (!value || value === '无') return
      for (const part of value.split(/[；;,、\s]+/)) {
        const cleaned = part.replace(/[（）()"'`]/g, '').trim()
        if (!/\.(?:m?js|cjs)$/i.test(cleaned)) continue
        let candidate = cleaned.startsWith('/') ? cleaned : resolve(root, cleaned)
        if (!candidate.startsWith(root + '/') && candidate !== root) continue
        if (!existsSync(candidate)) continue
        try { if (statSync(candidate).isDirectory()) continue } catch { continue }
        found.add(candidate)
      }
    }
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/^\s*(?:[-*]?\s*)?(?:改动文件|修改文件)\s*[:：]\s*(.*)$/)
      if (m) {
        let value = m[1].trim()
        if (!value && i + 1 < lines.length && !/^\s*(?:结论|新决定|新问题|改动文件)\s*[:：]/.test(lines[i + 1])) value = lines[i + 1].trim()
        collect(value)
      }
    }
  }
  return [...found].sort()
}

export function listPluginJsFiles(pluginDir) {
  const root = resolve(String(pluginDir || ''))
  const out = []
  const walk = (dir, depth) => {
    if (depth > 3) return
    let entries = []
    try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      if (entry.name === 'node_modules' || entry.name === '.git' || entry.name.startsWith('.')) continue
      const full = join(dir, entry.name)
      if (entry.isDirectory()) walk(full, depth + 1)
      else if (/\.(?:m?js|cjs)$/i.test(entry.name)) out.push(full)
    }
  }
  walk(root, 0)
  return out.sort()
}

/** Pull failing test names / syntax errors out of test output for the Worker and secretary. */
export function summarizeFailure(output) {
  const text = String(output || '')
  const lines = text.split(/\r?\n/)
  const names = []
  for (const line of lines) {
    const m = line.match(/^\s*(?:✖|not ok\s+\d+\s*-)\s*(.+)$/)
    if (m) { const n = m[1].trim(); if (n && !names.includes(n)) names.push(n) }
  }
  const syntax = lines.filter(x => /SyntaxError|ERR_MODULE_NOT_FOUND|ERR_INVALID_MODULE_SPECIFIER|Cannot find name|is not a function|is not defined|not exported/i.test(x)).slice(0, 3)
  return { tests: names.slice(0, 12), hints: syntax.map(x => x.trim().slice(0, 240)), summaryLine: lines.filter(x => /^# (tests|pass|fail) /.test(x)).slice(-3).join(' | ') }
}

/**
 * Run node --check for changed files, then the plugin's full tests.
 * @returns {{ ok: boolean, stage: 'syntax'|'tests'|'done'|'config', syntax?: object, tests?: object, skipped?: boolean, note?: string, durationMs: number, output: string }}
 */
export async function runMergeCheck(options = {}) {
  const started = Date.now()
  if (options.enabled === false) return { ok: true, skipped: true, stage: 'config', note: '合并检查已关闭', durationMs: 0, output: '' }
  const pluginDir = resolve(String(options.pluginDir || ''))
  const env = options.env || {}
  const timeoutMs = Math.max(1000, Number(options.timeoutMs) || DEFAULT_MERGE_CHECK_TIMEOUT_MS)
  if (options.enabled === false) return { ok: true, skipped: true, stage: 'config', note: '合并检查已关闭', durationMs: 0, output: '' }
  if (!pluginDir || !existsSync(join(pluginDir, 'package.json'))) return { ok: false, skipped: false, stage: 'config', note: '插件目录不存在或不完整：' + pluginDir, durationMs: Date.now() - started, output: '' }
  const changed = Array.isArray(options.changedFiles) && options.changedFiles.length
    ? options.changedFiles.map(f => resolve(pluginDir, f)).filter(f => f.startsWith(pluginDir + '/') && existsSync(f) && /\.(?:m?js|cjs)$/i.test(f))
    : changedFilesForCheck(options.reports || [], pluginDir)
  const syntaxChecked = []
  for (const file of changed) {
    const res = await runCommand(process.execPath, ['--check', file], { cwd: pluginDir, timeoutMs, env })
    syntaxChecked.push({ file: relative(pluginDir, file), ok: res.ok, code: res.code })
    if (!res.ok) {
      const output = tail((res.stderr || res.stdout || (res.timedOut ? 'syntax check timed out' : 'syntax check failed')))
      return { ok: false, stage: 'syntax', syntax: { changed: syntaxChecked, failed: relative(pluginDir, file) }, durationMs: Date.now() - started, output, note: '语法检查未通过：' + relative(pluginDir, file) }
    }
  }
  let files = []
  try {
    const testDir = join(pluginDir, 'test')
    files = readdirSync(testDir).filter(x => x.endsWith('.test.mjs')).sort()
  } catch {}
  if (!files.length) return { ok: false, stage: 'config', syntax: { changed: syntaxChecked }, note: '插件目录下没有找到 test/*.test.mjs', durationMs: Date.now() - started, output: '' }
  const args = ['--test', '--test-concurrency=1', '--test-reporter=tap', ...files.map(f => join('test', f))]
  const res = await runCommand(process.execPath, args, { cwd: pluginDir, timeoutMs, env })
  const combined = [res.stdout, res.stderr].filter(Boolean).join('\n')
  const output = tail(combined)
  const testsRunMatch = combined.match(/^# tests (\d+)/m)
  const passMatch = combined.match(/^# pass (\d+)/m)
  const failMatch = combined.match(/^# fail (\d+)/m)
  const tests = {
    ok: res.ok,
    code: res.code,
    timedOut: res.timedOut,
    files: files.length,
    total: testsRunMatch ? Number(testsRunMatch[1]) : null,
    pass: passMatch ? Number(passMatch[1]) : null,
    fail: failMatch ? Number(failMatch[1]) : null,
    failure: res.ok ? null : summarizeFailure(combined),
  }
  if (!res.ok) return { ok: false, stage: 'tests', syntax: { changed: syntaxChecked }, tests, durationMs: Date.now() - started, output, note: res.timedOut ? '全量单测超时（' + Math.round(timeoutMs / 1000) + 's）' : '全量单测未通过' }
  return { ok: true, stage: 'done', syntax: { changed: syntaxChecked }, tests, durationMs: Date.now() - started, output, note: '合并检查通过（' + (tests.total ?? tests.pass ?? 0) + ' 项全过）' }
}

export function summarizeCheckForNotice(check) {
  if (!check) return ''
  if (check.skipped) return '合并检查：' + (check.note || '已关闭（未执行）')
  if (check.ok) {
    const changed = (check.syntax?.changed || []).length
    const t = check.tests || {}
    return '合并检查：' + (check.note || '通过') + '（语法检查 ' + changed + ' 个改动文件，全量单测 ' + (t.total ?? t.pass ?? 0) + ' 项全过）'
  }
  return '合并检查：' + (check.note || '未通过') + (check.output ? '\n' + tail(check.output, 1200) : '')
}
