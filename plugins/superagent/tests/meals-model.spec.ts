/**
 * 饮食页的日期、配额与摄入估算：这些是纯函数，可以脱离浏览器验证。
 */
import { expect, it } from 'vitest'
import { EMPTY_MEALS, dateOffset, localDate, remaining, weekOf, type MealBatch, type MealsState } from '../src/app/meals/model.ts'
import { weekDates } from '../src/app/meals/generate.ts'

const week = '2026-11-16'
const state = (over: Partial<MealsState> = {}): MealsState => ({
  ...EMPTY_MEALS, preferences: { ...EMPTY_MEALS.preferences }, profile: { ...EMPTY_MEALS.profile }, ...over,
})

it('maps any day to the Monday of its week', () => {
  // 同一周的七天都落到同一个周一，跨月也成立。
  for (const day of ['2026-11-16', '2026-11-18', '2026-11-22']) expect(weekOf(day)).toBe('2026-11-16')
  expect(weekOf('2026-11-23')).toBe('2026-11-23')
  expect(weekOf('2026-12-01')).toBe('2026-11-30')
})

it('formats a local date as year-month-day with padding', () => {
  expect(localDate(new Date('2026-01-05T12:00:00'))).toBe('2026-01-05')
  expect(localDate(new Date('2026-11-16T12:00:00'))).toBe('2026-11-16')
})

it('counts how many portions a batch has left', () => {
  const batch: MealBatch = { id: 'b', name: '鸡胸饭', portions: 5, madeAt: week, storage: 'frozen',
    plannedDates: [], recipeId: '', planId: '', uses: [
      { id: 'u1', date: week, portions: 2 }, { id: 'u2', date: week, portions: 1 },
    ] }
  expect(remaining(batch)).toBe(2)
})

it('reports zero left when every portion was taken', () => {
  const batch: MealBatch = { id: 'b', name: '鸡胸饭', portions: 2, madeAt: week, storage: 'frozen',
    plannedDates: [], recipeId: '', planId: '', uses: [{ id: 'u1', date: week, portions: 2 }] }
  expect(remaining(batch)).toBe(0)
})

it('walks a week forward and backward without drifting across a month end', () => {
  expect(dateOffset('2026-11-30', 1)).toBe('2026-12-01')
  expect(dateOffset('2026-12-01', -1)).toBe('2026-11-30')
  expect(dateOffset(week, 7)).toBe('2026-11-23')
})

it('starts the week matrix on the given Monday', () => {
  const days = weekDates(week)
  expect(days).toHaveLength(7)
  expect(days[0]).toBe(week)
  expect(days[6]).toBe(dateOffset(week, 6))
})

it('defaults the body profile to maintenance with three training days', () => {
  expect(state().profile).toMatchObject({ goal: 'maintain', trainingDays: 3, weightKg: null })
})

it('keeps the seven days contiguous across a DST-free month boundary', () => {
  const days = weekDates('2026-11-30')
  expect(days).toEqual(['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06'])
})

it('never reports a negative remainder for a batch used exactly to its total', () => {
  const batch: MealBatch = { id: 'b', name: '饭', portions: 1, madeAt: week, storage: 'room',
    plannedDates: [], recipeId: '', planId: '', uses: [{ id: 'u', date: week, portions: 1 }] }
  expect(remaining(batch)).toBe(0)
})

it('treats a batch with no uses as fully remaining', () => {
  const batch: MealBatch = { id: 'b', name: '饭', portions: 4, madeAt: week, storage: 'frozen',
    plannedDates: [], recipeId: '', planId: '', uses: [] }
  expect(remaining(batch)).toBe(4)
})

it('anchors a Sunday to the Monday six days earlier', () => {
  // 2026-11-22 是周日；它的周起始应是 11-16 而不是 11-23。
  expect(weekOf('2026-11-22')).toBe('2026-11-16')
})

it('accepts an explicit protein ratio in the profile without touching the others', () => {
  const custom = state({ profile: { ...EMPTY_MEALS.profile, weightKg: 70, proteinPerKg: 2.2 } })
  expect(custom.profile).toMatchObject({ weightKg: 70, proteinPerKg: 2.2, fatPerKg: null, goal: 'maintain' })
})
