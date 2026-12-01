/**
 * 身体数据的契约，对齐 Multica 的 health 模块。
 *
 * 三类内容：档案（姓名/性别/生日）、观测值（每次量到的指标）、修订（历史快照）。
 * 网络字段用 snake_case，包内对象用 camelCase；`healthWire()` 负责两者之间的转换。
 */
import { z } from 'zod'

export const HealthProfileSchema = z.object({
  name: z.string().default(''), sex: z.string().default(''), birth_date: z.string().default(''),
}).transform(({ birth_date, ...profile }) => ({ ...profile, birthDate: birth_date }))
export type HealthProfile = z.output<typeof HealthProfileSchema>

export const HealthObservationSchema = z.object({
  id: z.string(), code: z.string(), name: z.string(),
  original_name: z.string().default(''), category: z.string().default('其他'),
  value: z.string(), unit: z.string().default(''),
  original_value: z.string().default(''), original_unit: z.string().default(''),
  reference_range: z.string().default(''), abnormal: z.string().default(''),
  observed_at: z.string().default(''), method: z.string().default(''),
  specimen: z.string().default(''), site: z.string().default(''),
  source: z.string(), report_id: z.string().default(''), page: z.number().default(0),
  evidence: z.string().default(''), status: z.string(),
  uncertainty: z.string().default(''), supersedes: z.string().default(''),
  measurement_group_id: z.string().default(''),
}).transform((o) => ({
  id: o.id, code: o.code, name: o.name, originalName: o.original_name, category: o.category,
  value: o.value, unit: o.unit, originalValue: o.original_value, originalUnit: o.original_unit,
  referenceRange: o.reference_range, abnormal: o.abnormal, observedAt: o.observed_at,
  method: o.method, specimen: o.specimen, site: o.site, source: o.source,
  reportId: o.report_id, page: o.page, evidence: o.evidence, status: o.status,
  uncertainty: o.uncertainty, supersedes: o.supersedes, measurementGroupId: o.measurement_group_id,
}))
export type HealthObservation = z.output<typeof HealthObservationSchema>

const UseSchema = z.object({ id: z.string(), date: z.string(), portions: z.number().int().positive() })

export const HealthReportSchema = z.object({
  id: z.string(), filename: z.string(), sha256: z.string(),
  size_bytes: z.number(), page_count: z.number(),
  created_at: z.string(), result: z.unknown().nullable().optional(),
}).transform((r) => ({
  id: r.id, filename: r.filename, sha256: r.sha256, sizeBytes: r.size_bytes,
  pageCount: r.page_count, createdAt: r.created_at,
}))
export type HealthReport = z.output<typeof HealthReportSchema>

export const HealthRevisionSchema = z.object({
  revision: z.number(), observations: z.array(HealthObservationSchema).default([]),
  state: z.object({
    profile: HealthProfileSchema,
    observation_ids: z.array(z.string()),
    current_observation_ids: z.array(z.string()).default([]),
  }).transform((s) => ({
    profile: s.profile, observationIds: s.observation_ids, currentObservationIds: s.current_observation_ids,
  })),
  reason: z.string(), created_at: z.string(),
}).transform((r) => ({
  revision: r.revision, observations: r.observations, state: r.state, reason: r.reason, createdAt: r.created_at,
}))
export type HealthRevision = z.output<typeof HealthRevisionSchema>

/**
 * 入库后的文档形状：全部 camelCase。
 *
 * 上面对外那几个 schema 负责把网络的 snake_case 转成 camelCase，只在导入时用；
 * 读写本地这份文档不能再走一次转换，否则读回来字段名对不上。
 */
const StoredObservation = z.object({
  id: z.string(), code: z.string(), name: z.string(),
  originalName: z.string().default(''), category: z.string().default('其他'),
  value: z.string(), unit: z.string().default(''), originalValue: z.string().default(''),
  originalUnit: z.string().default(''), referenceRange: z.string().default(''),
  abnormal: z.string().default(''), observedAt: z.string().default(''), method: z.string().default(''),
  specimen: z.string().default(''), site: z.string().default(''), source: z.string(),
  reportId: z.string().default(''), page: z.number().default(0), evidence: z.string().default(''),
  status: z.string(), uncertainty: z.string().default(''), supersedes: z.string().default(''),
  measurementGroupId: z.string().default(''),
})
const StoredProfile = z.object({ name: z.string().default(''), sex: z.string().default(''), birthDate: z.string().default('') })
const StoredReport = z.object({
  id: z.string(), filename: z.string(), sha256: z.string(), sizeBytes: z.number(),
  pageCount: z.number(), createdAt: z.string(),
  /** OCR 出来的全文；体检报告的叙述段落走这条，文字层读不全。 */
  text: z.string().default(''),
  /** 报告里的结论与建议，一条一段，页面上单独列。 */
  findings: z.array(z.object({ title: z.string(), body: z.string() })).default([]),
})
const StoredRevision = z.object({
  revision: z.number(), observations: z.array(StoredObservation).default([]),
  state: z.object({
    profile: StoredProfile, observationIds: z.array(z.string()).default([]),
    currentObservationIds: z.array(z.string()).default([]),
  }),
  reason: z.string().default(''), createdAt: z.string().default(''),
})

/** 一份身体数据文档：档案、全部观测值、当前在用的观测值，以及修订历史。 */
export const HealthStateSchema = z.object({
  profile: StoredProfile,
  observations: z.array(StoredObservation).default([]),
  current: z.array(z.string()).default([]),
  reports: z.array(StoredReport).default([]),
  revisions: z.array(StoredRevision).default([]),
  revision: z.number().default(0),
})
export type HealthState = z.output<typeof HealthStateSchema>

export const EMPTY_HEALTH: HealthState = {
  profile: { name: '', sex: '', birthDate: '' },
  observations: [], current: [], reports: [], revisions: [], revision: 0,
}

/** 每类异常标记里，这些表示「正常」。 */
const NORMAL = new Set(['', '-', '—', '--', '−', 'normal', '正常', '未见异常', '无异常', '阴性'])

/** 这一项是否异常：空、`-`、`正常`、`阴性` 之类都不算。 */
export function isAbnormal(observation: Pick<HealthObservation, 'abnormal'>): boolean {
  return !NORMAL.has(observation.abnormal.trim().toLowerCase())
}

/** 由身高体重算 BMI；单位不认识或数值非法时返回 null。 */
export function calculateBMI(height?: HealthObservation, weight?: HealthObservation): { value: number; unit: string } | null {
  if (!height || !weight || !height.value.trim() || !weight.value.trim()) return null
  const numeric = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/
  if (!numeric.test(height.value.trim()) || !numeric.test(weight.value.trim())) return null
  let h = Number(height.value), w = Number(weight.value)
  if (!Number.isFinite(h) || !Number.isFinite(w) || h <= 0 || w <= 0) return null
  if (['cm', '厘米'].includes(height.unit)) h /= 100
  else if (!['m', '米'].includes(height.unit)) return null
  if (['g', '克'].includes(weight.unit)) w /= 1000
  else if (!['kg', '千克', '公斤'].includes(weight.unit)) return null
  const value = Math.round((w / (h * h)) * 10) / 10
  return Number.isFinite(value) && value > 0 ? { value, unit: 'kg/m²' } : null
}

/** 把文档里的当前观测值取出来，并把 BMI 插在体重后面。 */
export function currentMetrics(state: HealthState): HealthObservation[] {
  const items = state.observations.filter(item => state.current.includes(item.id)
    && item.code !== 'bmi' && item.code !== 'ideal_weight' && !item.name.replace(/\s/g, '').includes('理想体重'))
  const bmi = calculateBMI(
    state.observations.find(item => item.code === 'height' && state.current.includes(item.id)),
    state.observations.find(item => item.code === 'weight' && state.current.includes(item.id)),
  )
  if (!bmi) return items
  const weight = items.find(item => item.code === 'weight')
  const computed: HealthObservation = {
    ...(weight ?? items[0])!, id: 'computed-bmi', code: 'bmi', name: 'BMI',
    value: bmi.value.toFixed(1), unit: bmi.unit, source: 'calculated', observedAt: '',
    originalName: '', originalValue: '', originalUnit: '', reportId: '', page: 0,
    evidence: '', uncertainty: '', referenceRange: '', abnormal: '', supersedes: '', measurementGroupId: '',
  }
  const at = items.findIndex(item => item.id === weight?.id)
  items.splice(at < 0 ? 0 : at + 1, 0, computed)
  return items
}

/**
 * 指标名的归一化键。
 *
 * 两家机构的写法差很多：慈铭写「白细胞计数WBC」，东方医院写「白细胞计数」；
 * 「嗜碱性粒细胞百分数」被截成「嗜碱性粒细胞百分」。趋势要跨报告比较，
 * 所以先去掉英文缩写、括号、标点，再把常见简称补全成同一个键。
 */
export function metricKey(name: string): string {
  let key = name
    // 去掉末尾的英文缩写：WBC、GRAN%、t-PSA 等。但纯英文名（BMI、D-BIL）本身就是标识，
    // 剥掉会变成空串，几个指标撞到一起。
    .replace(/\(?[A-Za-z][A-Za-z0-9%+#\-]*\)?$/, '')
    .replace(/[（）()\s\-—、,，]/g, '')
  if (!key) key = name.replace(/[（）()\s\-—、,，]/g, '').toUpperCase()
  // 补全被截断的词尾与常见别称。
  const alias: Record<string, string> = {
    '嗜碱性粒细胞百分': '嗜碱性粒细胞百分数', '嗜酸性粒细胞百分': '嗜酸性粒细胞百分数',
    '低密度脂蛋白胆固': '低密度脂蛋白胆固醇', '高密度脂蛋白胆固': '高密度脂蛋白胆固醇',
    '平均红细胞体积': '红细胞平均体积', '平均血红蛋白含量': '血红蛋白含量',
    '红细胞压积': '红细胞比容', '谷丙转氨酶': '丙氨酸氨基转移酶',
    '谷草转氨酶': '天门冬氨酸氨基转移酶', '甘油三脂': '甘油三酯',
    '尿酸碱度': '尿液酸碱度', '心率': '脉搏',
    'BMI': '体重指数', 'DBIL': '直接胆红素', 'IBIL': '间接胆红素', 'TBIL': '总胆红素',
  }
  key = alias[key] ?? key
  // 去掉「计数」「测定」这类后缀，让「白细胞计数」与「白细胞」并到一起。
  return key.replace(/测定$/, '').replace(/计数$/, '')
}

/** 同一指标的多期读数，按时间正序。 */
export interface MetricSeries {
  /** 指标显示名，用来把不同次的同名项归到一起。 */
  name: string
  /** 逐次读数，最早在前。 */
  points: { value: string; unit: string; observedAt: string; abnormal: boolean }[]
  /** 相邻两期的差；值不是数字时为 undefined。 */
  delta?: number
  /** 变化百分比；基数为 0 或非数字时为 undefined。 */
  deltaPercent?: number
}

/**
 * 把全部观测值按名称归成多期序列。
 *
 * 趋势看的是「同一个指标在不同日期量到的值」，所以按名称聚合而不是按 id：
 * 每次体检录入的是新记录，id 不同但名称相同即为同一项。
 */
export function metricSeries(state: HealthState): MetricSeries[] {
  const groups = new Map<string, MetricSeries['points']>()
  // 显示名取「去掉英文后缀后最长」的那条：「嗜酸性粒细胞百分数Eos%」比
  // 「嗜酸性粒细胞百分」完整，但按原始长度比会被英文后缀误导。
  const labels = new Map<string, string>()
  // 去掉英文后缀后如果什么都不剩（纯英文名如 `BMI`），保留原名而不是空串。
  const bare = (name: string) => name.replace(/[（(]?[A-Za-z][A-Za-z0-9%+#\-]*[)）]?$/, '').trim() || name
  const score = (name: string) => bare(name).length
  for (const item of state.observations) {
    const key = metricKey(item.name)
    const seen = labels.get(key)
    // 显示名取「去掉英文后缀后最长」的那条：「嗜酸性粒细胞百分数Eos%」比
    // 「嗜酸性粒细胞百分」完整，但按原始长度比会被英文后缀误导。
    if (!seen || score(item.name) > score(seen)) labels.set(key, bare(item.name))
    const at = groups.get(key) ?? []
    // 报告的数值列常带箭头或短横（`7.36↑`、`6.06 -`），趋势只认数字。
    at.push({ value: item.value.replace(/[↑↓\-—\s]/g, ''), unit: item.unit, observedAt: item.observedAt, abnormal: isAbnormal(item) })
    groups.set(key, at)
  }
  return [...groups].map(([key, points]) => {
    points.sort((a, b) => a.observedAt.localeCompare(b.observedAt))
    const last = Number(points.at(-1)?.value), prev = Number(points.at(-2)?.value)
    const numeric = Number.isFinite(last) && Number.isFinite(prev)
    return {
      name: labels.get(key) ?? key, points,
      ...(numeric ? { delta: Math.round((last - prev) * 100) / 100 } : {}),
      ...(numeric && prev !== 0 ? { deltaPercent: Math.round((last - prev) / prev * 1000) / 10 } : {}),
    }
  }).sort((a, b) => categoryRank(a.name) - categoryRank(b.name) || a.name.localeCompare(b.name, 'zh'))
}

/**
 * 按指标名猜分类。
 *
 * 体检报告不写分类，但页面上要按科室分组。这里按名称关键词归，
 * 认不出的落到「其他」——比错归到某个科室安全，用户能自己改。
 */
export function categoryOf(name: string): string {
  const rules: [string, string[]][] = [
    ['一般检查', ['身高', '体重', '指数', 'BMI', '血压', '收缩压', '舒张压', '脉搏', '心率',
      '视力', '色觉', '听力', '呼吸频率', '体温', '腰围']],
    ['血脂', ['胆固醇', '甘油三', '高密度', '低密度']],
    ['肝功能', ['谷丙', '谷草', '丙氨酸', '天门冬', '胆红素', 'D-BIL', 'I-BIL', '总蛋白', '白蛋白',
      '球蛋白', '白/球', 'γ-谷氨酰', '碱性磷酸', '胆碱酯酶', '乳酸脱氢酶', 'LDH', 'CHE']],
    // 「尿酸碱度」是尿液的 pH，不是血尿酸，所以尿常规要先于肾功能判断。
    ['尿常规', ['尿酸碱度', '尿比重', '尿液', '尿蛋白', '尿糖', '尿胆原', '尿白细胞', '酮体',
      '隐血', '亚硝酸盐', '透明度', '上皮细胞', '镜检', 'PH值', '比重', '酸碱度']],
    ['肾功能', ['尿酸', '尿素', '肌酐', 'eGFR', '胱抑素']],
    ['炎症与免疫', ['C反应蛋白', 'CRP', '类风湿因子', '抗链', '免疫球蛋白', '补体', '同型半胱氨酸', 'HCY']],
    ['心肌酶', ['肌酸激酶', 'CK', 'CK-MB', '乳酸脱氢酶']],
    ['血糖', ['葡萄糖', '血糖', '糖化血红蛋白', 'HbA1c', '胰岛素']],
    ['血常规', ['白细胞', '红细胞', '血红蛋白', '血小板', '中性粒', '淋巴细胞', '单核细胞', '嗜酸', '嗜碱', '红细胞比容', '红细胞平均'],
    ],
    ['甲状腺', ['甲状腺', '促甲状腺', '三碘甲', '游离三碘', '游离甲状腺', 'T3', 'T4', 'TSH', 'FT3', 'FT4']],
    ['肿瘤标志', ['癌胚', '甲胎', '抗原', 'CA1', 'CA7', 'PSA', 'CEA', 'AFP']],
    ['心电图', ['心电图', '窦性', 'T波', 'QRS']],
  ]
  for (const [category, keys] of rules) {
    if (keys.some(key => name.includes(key))) return category
  }
  return '其他'
}

/** 类别排序：常见体检科室在前，其余按名称。 */
export const CATEGORY_ORDER = ['一般检查', '血常规', '肝功能', '肾功能', '血脂', '血糖', '尿常规', '甲状腺', '肿瘤标志', '心电图']
export function categoryRank(category: string): number {
  const at = CATEGORY_ORDER.indexOf(category)
  return at < 0 ? CATEGORY_ORDER.length : at
}

/** 网络字段名映射：包内用 camelCase，出网时转 snake_case。 */
const fields: Record<string, string> = {
  birthDate: 'birth_date', originalName: 'original_name', originalValue: 'original_value',
  originalUnit: 'original_unit', referenceRange: 'reference_range', observedAt: 'observed_at',
  reportId: 'report_id', measurementGroupId: 'measurement_group_id', sizeBytes: 'size_bytes',
  pageCount: 'page_count', createdAt: 'created_at', observationIds: 'observation_ids',
  currentObservationIds: 'current_observation_ids',
}
export function healthWire(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(healthWire)
  if (value && typeof value === 'object') return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [fields[key] ?? key, healthWire(item)]))
  return value
}
