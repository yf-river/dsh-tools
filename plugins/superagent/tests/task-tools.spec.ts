/** 任务工具的注册契约：DSH 只接受 lossless JSON。zod v4 的 `toJSONSchema` 返回值带一个
 * `~standard` 字段，其中的 `validate` 是函数；直接交给 `tools.register` 会让 schema 投影抛出
 * `tool "..." parameters must be lossless JSON before schema projection`，整个工具都不可用。 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'

/** DSH 的判定：值里出现函数、symbol、不可枚举键或类实例，就不是 lossless JSON。 */
const isLossless = (value: unknown, depth = 0): boolean => {
  if (value === null) return true
  if (typeof value === 'string' || typeof value === 'boolean') return true
  if (typeof value === 'number') return Number.isFinite(value) && !Object.is(value, -0)
  if (typeof value !== 'object' || depth > 12) return false
  if (Object.getPrototypeOf(value) !== Object.prototype && !Array.isArray(value)) return false
  // 数组只有索引参与序列化，`length` 不是可枚举键，要单独处理。
  if (Array.isArray(value)) {
    if (Object.getPrototypeOf(value) !== Array.prototype) return false
    return value.every(entry => isLossless(entry, depth + 1))
  }
  const keys = Reflect.ownKeys(value)
  if (keys.some(key => typeof key !== 'string' || !Object.prototype.propertyIsEnumerable.call(value, key))) return false
  return Object.values(value).every(entry => isLossless(entry, depth + 1))
}

describe('task tool schemas', () => {
  it('are lossless only after a JSON round trip', () => {
    const schema = z.object({ title: z.string().min(1).max(200), strategy: z.enum(['auto', 'shared', 'worktree']).default('auto') }).strict()
    // 未处理：`~standard.validate` 是函数，DSH 会拒绝。
    expect(isLossless(z.toJSONSchema(schema))).toBe(false)
    // 处理后：只剩纯数据。
    expect(isLossless(JSON.parse(JSON.stringify(z.toJSONSchema(schema))))).toBe(true)
  })

  it('route every registration through the JSON round trip', () => {
    for (const file of ['../src/app/task-tools.ts', '../src/app/meals/tools.ts', '../src/app/sessions.ts']) {
      const source = readFileSync(join(import.meta.dirname, file), 'utf8')
      expect(source, file).toContain('const jsonSchema')
      expect(source.replace(/const jsonSchema = .*/, ''), file).not.toMatch(/parameters:\s*z\.toJSONSchema/)
    }
  })
})
