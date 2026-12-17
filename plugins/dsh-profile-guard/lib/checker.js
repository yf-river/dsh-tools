/**
 * Compare every preset saved in a DSH profile's cordis.patch.yml with the
 * shipped web-app preset templates.
 *
 * A saved profile preset is a full plugin list that overrides the shipped
 * template by id. When DSH renames or adds a plugin row, the old saved list
 * keeps loading silently; the PTC preset can then fall back to the native tool
 * registry and still report itself as active. This module reports that drift.
 *
 * @module @yf-river/dsh-profile-guard/checker
 */

import { existsSync } from 'node:fs'
import { join } from 'node:path'

/** Preset names shipped by the web app bundle. */
const SHIPPED_PRESETS = ['standard', 'ptc', 'minimal', 'cordis']

/**
 * Flatten a plugin row tree into a map keyed by slash-separated ids.
 * @param {unknown} rows - plugin row list.
 * @param {string} [prefix] - key prefix for nested groups.
 * @returns {Record<string, object>} keyed rows.
 */
export function flattenPluginRows(rows, prefix = '') {
  const out = {}
  for (const row of Array.isArray(rows) ? rows : []) {
    if (row === null || typeof row !== 'object' || typeof row.id !== 'string') continue
    const key = prefix + row.id
    out[key] = row
    if (Array.isArray(row.config)) Object.assign(out, flattenPluginRows(row.config, `${key}/`))
  }
  return out
}

/**
 * Resolve the directory holding the installed web-app preset templates.
 * @param {object} options
 * @param {string} [options.installAnchor] - profile installAnchor (dsh package.json).
 * @param {string[]} [options.extraDirs] - additional directories to try.
 * @returns {string | undefined} the template directory.
 */
export function resolveTemplateDir({ installAnchor, extraDirs = [] } = {}) {
  const candidates = []
  if (typeof installAnchor === 'string' && installAnchor !== '') {
    const nodeModules = installAnchor.replace(/[\\/]dsh[\\/]package\.json$/, '')
    candidates.push(join(nodeModules, 'dsh-web-app', 'presets'))
  }
  candidates.push(...extraDirs)
  return candidates.find(dir => existsSync(join(dir, 'ptc.patch.yml')))
}

/**
 * Load shipped preset templates as flattened plugin-row maps.
 * @param {string} templateDir - directory containing standard/ptc/minimal/cordis patch files.
 * @param {(file: string) => unknown[]} loadPatch - patch loader returning a patch list.
 * @returns {Map<string, Record<string, object>>} preset id to flattened rows.
 */
export function loadTemplatePresets(templateDir, loadPatch) {
  const presets = new Map()
  if (templateDir === undefined) return presets
  for (const name of SHIPPED_PRESETS) {
    const file = join(templateDir, `${name}.patch.yml`)
    if (!existsSync(file)) continue
    let patches
    try {
      patches = loadPatch(file)
    } catch {
      continue
    }
    const inserted = []
    for (const patch of Array.isArray(patches) ? patches : []) {
      if (Array.isArray(patch?.insert)) inserted.push(...patch.insert)
      else if (typeof patch?.id === 'string') inserted.push(patch)
    }
    const row = inserted.find(item => item?.id === `preset-${name}`)
    if (row) presets.set(`preset-${name}`, flattenPluginRows(row.config?.plugins ?? []))
  }
  return presets
}

/**
 * Build the user-facing problem list for one preset from flattened rows.
 * @param {Record<string, object>} templateRows - shipped flattened rows.
 * @param {Record<string, object>} profileRows - saved flattened rows.
 * @returns {{ missing: string[], renamed: string[], configDrift: string[], extra: string[] }} findings.
 */
export function diffPresetRows(templateRows, profileRows) {
  const missing = []
  const renamed = []
  const configDrift = []
  const extra = []
  for (const key of Object.keys(templateRows)) {
    const want = templateRows[key]
    const have = profileRows[key]
    if (have === undefined) {
      missing.push(`${key} (${want.name ?? 'unknown package'})`)
      continue
    }
    if (want.name !== have.name) renamed.push(`${key}: ${String(have.name)} -> ${String(want.name)}`)
    const wantCfg = want.config && typeof want.config === 'object' && !Array.isArray(want.config) ? want.config : {}
    const haveCfg = have.config && typeof have.config === 'object' && !Array.isArray(have.config) ? have.config : {}
    const lost = Object.keys(wantCfg).filter(name => !(name in haveCfg))
    if (lost.length > 0) configDrift.push(`${key}: missing config keys ${lost.join(', ')}`)
  }
  for (const key of Object.keys(profileRows)) {
    if (!(key in templateRows)) extra.push(key)
  }
  return { missing, renamed, configDrift, extra }
}

/**
 * Check every saved preset of a profile against the installed templates.
 * @param {object} options
 * @param {string} options.profileDir - profile directory holding cordis.patch.yml.
 * @param {string} [options.templateDir] - installed web-app presets directory.
 * @param {(file: string) => unknown[]} options.loadPatch - patch loader.
 * @param {(path: string) => unknown[]} options.loadProfilePatch - loader for the profile patch file.
 * @returns {{ templateDir: string | undefined, checked: number, problems: Array<{ preset: string, missing: string[], renamed: string[], configDrift: string[], extra: string[] }> }} report.
 */
export function checkProfilePresets({ profileDir, templateDir, loadPatch, loadProfilePatch }) {
  const patchPath = join(profileDir, 'cordis.patch.yml')
  if (!existsSync(patchPath)) throw new Error(`profile-guard: ${patchPath} does not exist`)
  const templates = loadTemplatePresets(templateDir, loadPatch)
  const profile = loadProfilePatch(patchPath)
  if (!Array.isArray(profile)) throw new Error(`profile-guard: ${patchPath} is not a patch list`)
  const problems = []
  let checked = 0
  for (const row of profile) {
    if (row === null || typeof row !== 'object' || typeof row.id !== 'string' || !row.id.startsWith('preset-')) continue
    const templateRows = templates.get(row.id)
    if (templateRows === undefined) continue
    checked += 1
    const profileRows = flattenPluginRows(row.config?.plugins ?? [])
    const findings = diffPresetRows(templateRows, profileRows)
    if (findings.missing.length + findings.renamed.length + findings.configDrift.length > 0) {
      problems.push({ preset: row.id, ...findings })
    }
  }
  return { templateDir, checked, problems }
}

/**
 * Render a compact multi-line finding for logs and email bodies.
 * @param {{ preset: string, missing: string[], renamed: string[], configDrift: string[], extra: string[] }} problem - one preset finding.
 * @returns {string} formatted text.
 */
export function formatPresetProblem(problem) {
  const parts = []
  if (problem.missing.length > 0) parts.push(`缺失行：${problem.missing.join('、')}`)
  if (problem.renamed.length > 0) parts.push(`包名不一致：${problem.renamed.join('；')}`)
  if (problem.configDrift.length > 0) parts.push(`配置项缺失：${problem.configDrift.join('；')}`)
  if (problem.extra.length > 0) parts.push(`多余行：${problem.extra.join('、')}`)
  return `${problem.preset}：${parts.join(' | ')}`
}

/**
 * Format one alert email subject and markdown body for a report.
 * @param {object} options
 * @param {{ checked: number, problems: Array<object>, templateDir?: string }} options.report - checker report.
 * @param {string} [options.profileDir] - profile directory.
 * @param {number} [options.now] - timestamp.
 * @returns {{ subject: string, body: string }} email content.
 */
export function formatAlertEmail({ report, profileDir, now = Date.now() }) {
  const count = report.problems.length
  const subject = `[DSH] Profile preset 配置异常：${String(count)} 个 preset 与内置模板不一致`
  const lines = [
    'DSH profile preset 体检发现问题。',
    '',
    `时间：${new Date(now).toLocaleString('zh-CN', { hour12: false })}`,
    `Profile：${profileDir ?? 'unknown'}`,
    `检查 preset：${String(report.checked)} 个`,
    '',
  ]
  for (const problem of report.problems) lines.push(`- ${formatPresetProblem(problem)}`)
  lines.push(
    '',
    '影响：保存的 preset 会整块覆盖内置模板；缺少 tool-registry-ptc 等关键行时，preset 会静默退回其它工具模式。',
    '处理：对照内置模板补齐缺失行和包名，或从备份恢复；修改后重开新会话验证。',
  )
  return { subject, body: lines.join('\n') }
}

/**
 * Return the profile directory from a profile context or explicit config.
 * @param {object | undefined} profileContext - Host profileContext service.
 * @param {string | undefined} configuredDir - optional config.profileDir.
 * @returns {string | undefined} the profile directory.
 */
export function resolveProfileDir(profileContext, configuredDir) {
  if (typeof configuredDir === 'string' && configuredDir.trim() !== '') return configuredDir.trim()
  if (profileContext !== undefined && typeof profileContext.dir === 'string' && profileContext.dir !== '') return profileContext.dir
  return undefined
}
