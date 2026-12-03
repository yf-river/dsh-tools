import { test } from 'node:test'
import assert from 'node:assert/strict'
import { modelsFromRaw, sameModel } from '../src/models.ts'

test('从官方完整目录读取容量、输出和推理档位，不按名称猜测', () => {
  const models = modelsFromRaw([{ id: 'deepseek-v4.1-flash', name: 'Flash', maxInputTokens: 1_000_000,
    maxOutputTokens: 128_000, reasoning: { supportedEfforts: ['low', 'high', 'max'], defaultEffort: 'high' } },
    { id: 'disabled', disabled: true }])
  assert.deepEqual(models, [{ id: 'deepseek-v4.1-flash', name: 'Flash', contextWindow: 1_000_000,
    maxTokens: 128_000, supportsImages: false, efforts: ['off', 'low', 'high', 'max'], defaultEffort: 'high' }])
  assert.equal(modelsFromRaw([{ id: 'unknown' }])[0].contextWindow, undefined)
  assert.deepEqual(modelsFromRaw([{ id: 'flash', onlyReasoning: true,
    reasoning: { canDisableThinking: true, supportedEfforts: ['low', 'high'] } }])[0].efforts, ['off', 'low', 'high'])
})
test('图片能力来自账号目录，显式禁用多模态优先于支持标记', () => {
  const models = modelsFromRaw([{id:'vision',supportsImages:true,maxImageCount:3},{id:'disabled-vision',supportsImages:true,disabledMultimodal:true},{id:'unknown'}])
  assert.deepEqual(models.map(m=>m.supportsImages),[true,false,false])
  assert.equal(models[0].maxImageCount,3)
})
test('接受企业部署后缀并拒绝其他模型/版本的替换', () => {
  assert.equal(sameModel('deepseek-v4.1-flash', 'deepseek-v4.1-flash-ioa'), true)
  assert.equal(sameModel('deepseek-v4.1-flash', 'deepseek-v4-pro-ioa'), false)
  assert.equal(sameModel('deepseek-v4.1-flash', 'hy3'), false)
})
test('Hy4 目录名称与实际响应名称互认，预览版和其他模型仍需区分', () => {
  assert.equal(sameModel('hy4std', 'hy4-ioa'), true)
  assert.equal(sameModel('hy4-ioa', 'hy4std'), true)
  assert.equal(sameModel('hy4std', 'hy4std'), true)
  assert.equal(sameModel('hy4std', 'hy4-preview-ioa'), false)
  assert.equal(sameModel('hy4std', 'hy3-ioa'), false)
  assert.equal(sameModel('hy4std', 'deepseek-v4.1-flash'), false)
})

import { allowedModels } from '../src/models.ts'
test('allowedModels 只保留白名单模型，并把默认推理档位归一到声明的 efforts 内', () => {
  const all = modelsFromRaw([
    { id: 'deepseek-v4.1-flash', reasoning: { supportedEfforts: ['low', 'high'], defaultEffort: 'high' } },
    { id: 'deepseek-v4.1-flash-ioa', reasoning: { defaultEffort: 'high' } },
    { id: 'gemini-4-argon', reasoning: { defaultEffort: 'unknown-effort' } },
  ])
  const filtered = allowedModels(all, ['deepseek-v4.1-flash'])
  assert.deepEqual(filtered.map(m => m.id), ['deepseek-v4.1-flash', 'deepseek-v4.1-flash-ioa'])
  assert.ok(filtered.every(m => m.defaultEffort !== undefined && m.efforts.includes(m.defaultEffort)))
})
test('allowedModels 为空时不过滤，但仍把非法默认档位归一到声明的 efforts 内', () => {
  const all = modelsFromRaw([{ id: 'gemini-4-argon', reasoning: { defaultEffort: 'weird' } }])
  const m = allowedModels(all, [])[0]
  assert.ok(m.efforts.includes(m.defaultEffort))
  assert.equal(m.defaultEffort, 'off')
})
test('allowedModels 保证默认档位落在声明的 efforts 内，避免 INVALID_MODEL_REASONING', () => {
  const all = modelsFromRaw([
    { id: 'gemini-4-argon', reasoning: { canDisableThinking: false, supportedEfforts: ['low', 'high', 'high'], defaultEffort: 'medium' } },
    { id: 'gemini-3.1-pro' },
    { id: 'gemini-3.5-flash', reasoning: { effort: 'medium' } },
  ])
  const ids = ['gemini-4-argon', 'gemini-3.1-pro', 'gemini-3.5-flash']
  const filtered = allowedModels(all, ids)
  for (const m of filtered) {
    assert.ok(m.efforts && m.efforts.length > 0, `${m.id} 必须有 efforts`)
    assert.ok(m.efforts.includes(m.defaultEffort), `${m.id} 的默认档位 ${m.defaultEffort} 必须在 efforts ${m.efforts} 内`)
  }
  assert.equal(filtered.find(m => m.id === 'gemini-4-argon').defaultEffort, 'high')
  assert.equal(filtered.find(m => m.id === 'gemini-3.1-pro').defaultEffort, 'off')
  assert.equal(filtered.find(m => m.id === 'gemini-3.5-flash').defaultEffort, 'medium')
})
