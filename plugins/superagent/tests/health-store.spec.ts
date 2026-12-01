import { afterEach, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store } from '../src/app/store.ts'
import { Health, HealthError } from '../src/app/health/store.ts'
import { calculateBMI, currentMetrics, isAbnormal, type HealthObservation } from '../src/app/health/model.ts'

const cleanups: (() => void)[] = []
afterEach(() => cleanups.splice(0).reverse().forEach(cleanup => cleanup()))

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'superagent-health-'))
  const store = new Store(join(dir, 'state.sqlite'))
  cleanups.push(() => { store.close(); rmSync(dir, { recursive: true, force: true }) })
  return { health: new Health(store) }
}

const reading = (name: string, value: string, unit: string, code = ''): Partial<HealthObservation> =>
  ({ name, code, value, unit, category: '一般检查', source: 'manual', status: 'current' })

it('starts from an empty state at revision zero', () => {
  const { health } = fixture()
  const { revision, state } = health.read()
  expect(revision).toBe(0)
  expect(state.observations).toEqual([])
  expect(state.revision).toBe(0)
})

it('saves a reading and keeps it in the current set', () => {
  const { health } = fixture()
  const saved = health.apply({ action: 'observation_save', observation: reading('体重', '72', 'kg', 'weight'), revision: 0 })
  expect(saved.revision).toBe(1)
  expect(saved.state.observations).toHaveLength(1)
  expect(saved.state.current).toHaveLength(1)
  // 每写一次都留一份修订，历史只增不改。
  expect(saved.state.revisions).toHaveLength(1)
})

it('rejects a write whose revision is stale', () => {
  const { health } = fixture()
  health.apply({ action: 'observation_save', observation: reading('体重', '72', 'kg'), revision: 0 })
  expect(() => health.apply({ action: 'observation_save', observation: reading('脉搏', '68', '次/分'), revision: 0 }))
    .toThrow(HealthError)
})

it('restores an older revision without dropping history', () => {
  const { health } = fixture()
  const first = health.apply({ action: 'observation_save', observation: reading('体重', '72', 'kg'), revision: 0 })
  const second = health.apply({ action: 'observation_save', observation: reading('脉搏', '68', '次/分'), revision: first.revision })
  expect(second.state.observations).toHaveLength(2)
  // 还原到第 1 版：只剩体重，但修订记录是 3 条（还原本身也是一版）。
  const restored = health.apply({ action: 'restore', target: 1, revision: second.revision })
  expect(restored.state.observations).toHaveLength(1)
  expect(restored.state.observations[0]!.name).toBe('体重')
  expect(restored.state.revisions).toHaveLength(3)
})

it('derives BMI from height and weight in the current set', () => {
  const { health } = fixture()
  const a = health.apply({ action: 'observation_save', observation: reading('身高', '175', 'cm', 'height'), revision: 0 })
  const b = health.apply({ action: 'observation_save', observation: reading('体重', '72', 'kg', 'weight'), revision: a.revision })
  const bmi = calculateBMI(
    b.state.observations.find(item => item.code === 'height'),
    b.state.observations.find(item => item.code === 'weight'),
  )
  expect(bmi?.value).toBe(23.5)
  // 算出来的 BMI 插在体重后面，列表里能直接看到。
  const metrics = currentMetrics(b.state)
  expect(metrics.some(item => item.id === 'computed-bmi')).toBe(true)
})

it('treats normal markers as not abnormal', () => {
  for (const marker of ['', '-', '正常', '阴性', '未见异常']) expect(isAbnormal({ abnormal: marker })).toBe(false)
  expect(isAbnormal({ abnormal: '偏高' })).toBe(true)
})

it('groups the same metric across exams into one series with a delta', async () => {
  const { metricSeries } = await import('../src/app/health/model.ts')
  const { health } = fixture()
  const at = (name: string, value: string, observedAt: string): Partial<HealthObservation> =>
    ({ name, value, unit: 'kg', category: '一般检查', source: 'report', status: 'current', observedAt })
  const a = health.apply({ action: 'observation_save', observation: at('体重', '98.8', '2025-07-26'), revision: 0 })
  const b = health.apply({ action: 'observation_save', observation: at('体重', '106', '2026-10-24'), revision: a.revision })
  const series = metricSeries(b.state).find(item => item.name === '体重')
  // 同名不同 id 的两条读数归成一个序列，最早在前。
  expect(series?.points).toHaveLength(2)
  expect(series?.points[0]!.value).toBe('98.8')
  expect(series?.delta).toBe(7.2)
  expect(series?.deltaPercent).toBe(7.3)
})

it('matches the same metric across two institutions despite different names', async () => {
  const { metricKey, metricSeries } = await import('../src/app/health/model.ts')
  // 慈铭写「白细胞计数WBC」，东方医院写「白细胞计数」；两者要归成一条趋势。
  expect(metricKey('白细胞计数WBC')).toBe(metricKey('白细胞计数'))
  expect(metricKey('嗜酸性粒细胞百分数Eos%')).toBe(metricKey('嗜酸性粒细胞百分'))
  expect(metricKey('谷丙转氨酶')).toBe(metricKey('丙氨酸氨基转移酶'))

  const { health } = fixture()
  const at = (name: string, value: string, observedAt: string): Partial<HealthObservation> =>
    ({ name, value, unit: '10^9/L', category: '血常规', source: 'report', status: 'current', observedAt })
  const a = health.apply({ action: 'observation_save', observation: at('白细胞计数WBC', '6.06', '2025-07-26'), revision: 0 })
  const b = health.apply({ action: 'observation_save', observation: at('白细胞计数', '7.36', '2026-10-24'), revision: a.revision })
  const series = metricSeries(b.state).find(item => metricKey(item.name) === metricKey('白细胞计数'))
  expect(series?.points).toHaveLength(2)
  // 显示名取去掉英文后缀后最长的那条。
  expect(series?.name).toBe('白细胞计数')
  expect(series?.delta).toBe(1.3)
})

it('treats the same file as idempotent and reports the existing report', async () => {
  const { health } = fixture()
  // 两份内容不同的字节要有不同指纹，内容相同的第二份不能再入库。
  const first = Buffer.from('report-a')
  const saved = health.importReport('a.pdf', first, {
    text: 'text', pages: 1, examDate: '2026-01-01', institution: '',
    observations: [{ name: '体重', value: '70', unit: 'kg', reference: '', abnormal: '' }],
    findings: [],
  })
  expect(saved.state.reports).toHaveLength(1)
  expect(saved.state.observations).toHaveLength(1)

  const again = health.importReport('a.pdf', first, {
    text: 'text', pages: 1, examDate: '2026-01-01', institution: '',
    observations: [{ name: '体重', value: '70', unit: 'kg', reference: '', abnormal: '' }],
    findings: [],
  })
  expect(again.duplicate).toBe(true)
  expect(again.state.reports).toHaveLength(1)
  expect(again.state.observations).toHaveLength(1)

  // 换一份内容就该正常导入。
  const other = health.importReport('b.pdf', Buffer.from('report-b'), {
    text: 'text', pages: 1, examDate: '2026-02-01', institution: '',
    observations: [{ name: '体重', value: '72', unit: 'kg', reference: '', abnormal: '' }],
    findings: [],
  })
  expect(other.duplicate).toBeUndefined()
  expect(other.state.reports).toHaveLength(2)
  expect(other.state.observations).toHaveLength(2)
})

it('assigns a category from the metric name', async () => {
  const { categoryOf } = await import('../src/app/health/model.ts')
  const cases: [string, string][] = [
    ['白细胞计数', '血常规'], ['谷丙转氨酶', '肝功能'], ['尿酸', '肾功能'],
    ['尿酸碱度pH', '尿常规'], ['总胆固醇', '血脂'], ['空腹血糖', '血糖'],
    ['促甲状腺素', '甲状腺'], ['癌胚抗原', '肿瘤标志'], ['收缩压', '一般检查'],
  ]
  for (const [name, category] of cases) expect(categoryOf(name)).toBe(category)
})

it('keeps latin-only metric names distinct instead of collapsing them to one key', async () => {
  const { metricKey } = await import('../src/app/health/model.ts')
  // 纯英文名不能被剥成空串，否则 BMI、D-BIL、I-BIL 会撞成一组。
  expect(metricKey('BMI')).not.toBe(metricKey('D-BIL'))
  expect(metricKey('D-BIL')).not.toBe(metricKey('I-BIL'))
  expect(metricKey('BMI')).toBe(metricKey('体重指数'))
  expect(metricKey('D-BIL')).toBe(metricKey('直接胆红素'))
  expect(metricKey('')).not.toBe(metricKey('BMI'))
})

it('keeps a latin-only metric name as its series label', async () => {
  const { metricSeries } = await import('../src/app/health/model.ts')
  const { health } = fixture()
  const at = (value: string, observedAt: string): Partial<HealthObservation> =>
    ({ name: 'BMI', originalName: '体重指数', value, unit: 'kg/m2', category: '一般检查', source: 'report', status: 'current', observedAt })
  const a = health.apply({ action: 'observation_save', observation: at('30.9', '2025-07-26'), revision: 0 })
  const b = health.apply({ action: 'observation_save', observation: at('32.2', '2026-10-24'), revision: a.revision })
  const series = metricSeries(b.state)[0]
  // 去掉英文后缀会得到空串，标签必须退回原名而不是空。
  expect(series?.name).toBe('BMI')
  expect(series?.points).toHaveLength(2)
  expect(series?.delta).toBe(1.3)
})
