#!/usr/bin/env node
/**
 * Compare every preset declared in a DSH web profile's cordis.patch.yml with
 * the shipped web-app preset templates, and report missing plugin rows,
 * renamed packages, and config drift.
 *
 * Usage: node scripts/check-profile-presets.mjs [--profile web] [--dsh-home ~/.dsh]
 *
 * Profile presets are full plugin lists saved in the profile layer and shadow
 * the shipped template, so a DSH upgrade that renames a package or adds a row
 * leaves them stale without any boot error. Run this after upgrading DSH.
 */
import { readFileSync, existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { homedir } from 'node:os'

const args = process.argv.slice(2)
const arg = (name, fallback) => {
  const i = args.indexOf(name)
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback
}
const profileName = arg('--profile', 'web')
const dshHome = arg('--dsh-home', process.env.DSH_HOME ?? join(homedir(), '.dsh'))
const profileDir = join(dshHome, 'profiles', profileName)
const patchPath = join(profileDir, 'cordis.patch.yml')
const requireFromProfile = createRequire(join(profileDir, 'package.json'))
const yaml = requireFromProfile('js-yaml')
const JsType = new yaml.Type('tag:yaml.org,2002:js', { kind: 'scalar', construct: v => `!!js ${v}` })
const schema = yaml.DEFAULT_SCHEMA.extend([JsType])
const loadYaml = path => yaml.load(readFileSync(path, 'utf8'), { schema })

// Locate the installed web-app bundle template directory.
function templateDir() {
  const candidates = []
  try {
    const pkg = requireFromProfile.resolve('@deepseek-ai/dsh-web-app/package.json')
    candidates.push(join(pkg, '..', 'presets'))
  } catch {}
  for (const base of [process.env.DSH_INSTALL_DIR, '/data/ida/tools/dsh-alpha/lib/node_modules', '/usr/local/lib/node_modules']) {
    if (!base) continue
    candidates.push(join(base, '@deepseek-ai', 'dsh-web-app', 'presets'))
  }
  return candidates.find(dir => existsSync(join(dir, 'ptc.patch.yml'))) ?? null
}

const flatten = (rows, prefix = '') => {
  const out = {}
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row || typeof row !== 'object' || typeof row.id !== 'string') continue
    const key = prefix + row.id
    out[key] = row
    if (Array.isArray(row.config)) Object.assign(out, flatten(row.config, key + '/'))
  }
  return out
}

const templatePresets = new Map()
const tdir = templateDir()
if (tdir) {
  for (const name of ['standard', 'ptc', 'minimal', 'cordis']) {
    const file = join(tdir, `${name}.patch.yml`)
    if (!existsSync(file)) continue
    const doc = loadYaml(file)
    const row = doc?.[0]?.insert?.find?.(item => item?.id === `preset-${name}`)
    if (row) templatePresets.set(`preset-${name}`, flatten(row.config?.plugins ?? []))
  }
}

const profile = loadYaml(patchPath)
const profilePresets = new Map()
for (const row of Array.isArray(profile) ? profile : []) {
  if (row && typeof row === 'object' && typeof row.id === 'string' && row.id.startsWith('preset-')) {
    profilePresets.set(row.id, flatten(row.config?.plugins ?? []))
  }
}

if (!tdir) {
  console.error('warning: installed web-app preset templates not found; checking only profile package names')
}

let problems = 0
for (const [presetId, profileRows] of profilePresets) {
  const templateRows = templatePresets.get(presetId)
  if (!templateRows) {
    console.log(`[skip] ${presetId}: no shipped template (custom preset)`)
    continue
  }
  const missing = Object.keys(templateRows).filter(key => !(key in profileRows))
  const extra = Object.keys(profileRows).filter(key => !(key in templateRows))
  const renamed = []
  const configDrift = []
  for (const key of Object.keys(templateRows)) {
    const want = templateRows[key], have = profileRows[key]
    if (!have) continue
    if (want.name !== have.name) renamed.push(`${key}: ${have.name} -> ${want.name}`)
    const wantCfg = want.config && typeof want.config === 'object' && !Array.isArray(want.config) ? want.config : {}
    const haveCfg = have.config && typeof have.config === 'object' && !Array.isArray(have.config) ? have.config : {}
    const lostKeys = Object.keys(wantCfg).filter(cfgKey => !(cfgKey in haveCfg))
    if (lostKeys.length > 0) configDrift.push(`${key}: missing config keys ${lostKeys.join(', ')}`)
  }
  const notes = []
  if (missing.length) notes.push(`missing rows: ${missing.map(k => templateRows[k].name ?? k).join(', ')}`)
  if (renamed.length) notes.push(`renamed packages: ${renamed.join('; ')}`)
  if (configDrift.length) notes.push(`config drift: ${configDrift.join('; ')}`)
  if (extra.length) notes.push(`extra rows: ${extra.join(', ')}`)
  if (notes.length) {
    problems += missing.length + renamed.length + configDrift.length
    console.log(`[WARN] ${presetId}: ${notes.join(' | ')}`)
  } else {
    console.log(`[ok] ${presetId}: matches shipped template`)
  }
}

if (problems > 0) {
  console.log(`\n${problems} problem(s) found. A missing tool-registry-ptc or renamed package can silently downgrade a preset to another tool mode.`)
  process.exitCode = 1
} else {
  console.log('\nAll profile presets match the shipped templates.')
}
