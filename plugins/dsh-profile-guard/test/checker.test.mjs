import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  checkProfilePresets,
  diffPresetRows,
  flattenPluginRows,
  formatPresetProblem,
  loadTemplatePresets,
} from '../lib/checker.js'

const template = (plugins) => [{ insert: [{ id: 'preset-ptc', name: '@deepseek-ai/dsh-agent-preset', config: { plugins } }] }]

test('flattenPluginRows keys nested groups by slash-separated ids', () => {
  const rows = flattenPluginRows([
    { id: 'tool-web', name: 'web' },
    { id: 'delegation', name: 'cordis:group', config: [{ id: 'tool-subagent', name: 'sub' }] },
  ])
  assert.deepEqual(Object.keys(rows), ['tool-web', 'delegation', 'delegation/tool-subagent'])
})

test('diffPresetRows reports missing rows, renamed packages and lost config keys', () => {
  const want = {
    'tool-web': { id: 'tool-web', name: 'web', config: { fetch: true, searchTimeoutMs: 60000 } },
    'tool-registry-ptc': { id: 'tool-registry-ptc', name: 'ptc' },
    'skill-filesystem': { id: 'skill-filesystem', name: 'skills', config: { customSkillDirs: [] } },
  }
  const have = {
    'tool-web': { id: 'tool-web', name: 'web', config: { fetch: true } },
    'skill-filesystem': { id: 'skill-filesystem', name: 'skills' },
    'extra-row': { id: 'extra-row', name: 'extra' },
  }
  const findings = diffPresetRows(want, have)
  assert.deepEqual(findings.missing, ['tool-registry-ptc (ptc)'])
  assert.deepEqual(findings.renamed, [])
  assert.deepEqual(findings.configDrift, ['tool-web: missing config keys searchTimeoutMs', 'skill-filesystem: missing config keys customSkillDirs'])
  assert.deepEqual(findings.extra, ['extra-row'])
})

test('diffPresetRows reports a renamed package when the same id points at another name', () => {
  const want = { 'tool-registry-ptc': { id: 'tool-registry-ptc', name: '@deepseek-ai/dsh-tool-registry-ptc' } }
  const have = { 'tool-registry-ptc': { id: 'tool-registry-ptc', name: '@deepseek-ai/dsh-tool-executor-ptc' } }
  const findings = diffPresetRows(want, have)
  assert.equal(findings.renamed.length, 1)
  assert.match(findings.renamed[0], /tool-executor-ptc.*tool-registry-ptc/)
})

test('checkProfilePresets compares saved presets against shipped templates', () => {
  const dir = mkdtempSync(join(tmpdir(), 'profile-guard-'))
  const templates = join(dir, 'templates')
  mkdirSync(templates)
  writeFileSync(join(templates, 'ptc.patch.yml'), 'ignored')
  const profileDir = join(dir, 'profile')
  mkdirSync(profileDir)
  writeFileSync(join(profileDir, 'cordis.patch.yml'), 'ignored')

  const loadPatch = (file) => {
    if (file === join(templates, 'ptc.patch.yml')) {
      return template([
        { id: 'tool-web', name: 'web' },
        { id: 'tool-registry-ptc', name: 'ptc' },
      ])
    }
    if (file === join(profileDir, 'cordis.patch.yml')) {
      return [{ id: 'preset-ptc', name: '@deepseek-ai/dsh-agent-preset', config: { plugins: [{ id: 'tool-web', name: 'web' }] } }]
    }
    throw new Error(`unexpected file ${file}`)
  }

  const report = checkProfilePresets({ profileDir, templateDir: templates, loadPatch, loadProfilePatch: loadPatch })
  assert.equal(report.checked, 1)
  assert.equal(report.problems.length, 1)
  assert.equal(report.problems[0].preset, 'preset-ptc')
  assert.deepEqual(report.problems[0].missing, ['tool-registry-ptc (ptc)'])
  rmSync(dir, { recursive: true, force: true })
})

test('checkProfilePresets returns no problems when the saved preset matches the template', () => {
  const dir = mkdtempSync(join(tmpdir(), 'profile-guard-'))
  const templates = join(dir, 'templates')
  mkdirSync(templates)
  writeFileSync(join(templates, 'standard.patch.yml'), 'ignored')
  const profileDir = join(dir, 'profile')
  mkdirSync(profileDir)
  writeFileSync(join(profileDir, 'cordis.patch.yml'), 'ignored')
  const rows = [{ id: 'tool-web', name: 'web' }]
  const loadPatch = (file) => {
    if (file.startsWith(templates)) return [{ insert: [{ id: 'preset-standard', name: '@deepseek-ai/dsh-agent-preset', config: { plugins: rows } }] }]
    return [{ id: 'preset-standard', name: '@deepseek-ai/dsh-agent-preset', config: { plugins: rows } }]
  }
  const report = checkProfilePresets({ profileDir, templateDir: templates, loadPatch, loadProfilePatch: loadPatch })
  assert.equal(report.checked, 1)
  assert.deepEqual(report.problems, [])
  rmSync(dir, { recursive: true, force: true })
})

test('loadTemplatePresets ignores missing and malformed templates', () => {
  const dir = mkdtempSync(join(tmpdir(), 'profile-guard-'))
  writeFileSync(join(dir, 'ptc.patch.yml'), 'ignored')
  writeFileSync(join(dir, 'standard.patch.yml'), 'ignored')
  const presets = loadTemplatePresets(dir, (file) => {
    if (file.endsWith('ptc.patch.yml')) return template([{ id: 'tool-web', name: 'web' }])
    throw new Error('bad yaml')
  })
  assert.deepEqual([...presets.keys()], ['preset-ptc'])
  rmSync(dir, { recursive: true, force: true })
})

test('formatPresetProblem names every finding category', () => {
  const text = formatPresetProblem({
    preset: 'preset-ptc',
    missing: ['tool-registry-ptc (ptc)'],
    renamed: ['a: old -> new'],
    configDrift: ['skill-filesystem: missing config keys customSkillDirs'],
    extra: ['extra'],
  })
  assert.match(text, /preset-ptc/)
  assert.match(text, /缺失行/)
  assert.match(text, /包名不一致/)
  assert.match(text, /配置项缺失/)
  assert.match(text, /多余行/)
})
