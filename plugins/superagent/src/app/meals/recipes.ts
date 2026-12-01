/**
 * 菜谱目录：只读，来自 HowToCook（https://github.com/Anduin2017/HowToCook，CC-BY-4.0）。
 *
 * 它是随包发布的静态数据，不写库：菜谱不随用户变化，导入一次即可，搜索走内存索引。
 * 收藏状态存在饮食文档里（`favorites`），因此升级菜谱数据不会丢用户的选择。
 */
import { readFileSync } from 'node:fs'
import { packagePath } from '../../infra/paths.ts'
import { recipeFoods } from './generate.ts'
import type { MealFood } from './model.ts'

/** 目录里的一条内容：菜谱或技巧。 */
export interface Recipe {
  id: string
  name: string
  kind: 'recipe' | 'tip'
  category: string
  categoryName: string
  difficulty: string
  difficultyRank: number
  /** 原料表的 Markdown 原文；`foods` 是解析结果，保留原文措辞。 */
  ingredients: string
  markdown: string
  /** 封面与图解：相对 `assets/cooking/` 的文件名，缺省为空。 */
  cover: string
  illustrations: string[]
  sourceUrl: string
  imageSourceUrl: string
  available: boolean
}

/** 列表项：不含正文，避免一次拉 373 道菜的做法。 */
export interface RecipeSummary {
  id: string
  name: string
  kind: 'recipe' | 'tip'
  category: string
  difficulty: string
  cover: string
  /** 列表只带数量，正文与图片文件名按需在详情里取。 */
  illustrations: string[]
  sourceUrl: string
  favorite: boolean
}

interface Catalog { version: string; source: string; license: string; entries: Recipe[] }

/** 图片文件名：封面与图解都在 `assets/cooking/` 下，Multica 导出时带了路径前缀。 */
export function imageFile(path: string): string {
  return path.split('/').pop() ?? ''
}

let loaded: Catalog | undefined

/** 读取随包发布的菜谱；文件缺失时报出明确路径而不是静默空集。 */
export function catalog(): Catalog {
  if (loaded) return loaded
  const path = packagePath('assets', 'recipes.json')
  loaded = JSON.parse(readFileSync(path, 'utf8')) as Catalog
  return loaded
}

/**
 * 搜索菜谱。
 *
 * 匹配菜名与分类，`q` 为空时返回全部。收藏过滤在看板层叠加，因为收藏状态不在目录里。
 */
export function searchRecipes(query: { q?: string; category?: string; kind?: 'recipe' | 'tip'; limit?: number } = {}): RecipeSummary[] {
  const needle = (query.q ?? '').trim().toLowerCase()
  const scored: { recipe: Recipe; rank: number }[] = []
  for (const recipe of catalog().entries) {
    // 前端传的是给人看的中文分类名，这里同时接受代码与显示名。
    if (query.category && recipe.category !== query.category && (recipe.categoryName || recipe.category) !== query.category) continue
    if (query.kind && recipe.kind !== query.kind) continue
    if (!needle) { scored.push({ recipe, rank: 0 }); continue }
    const name = recipe.name.toLowerCase()
    // 菜名命中优先于食材命中：搜「鸡」应当先出鸡蛋饼，而不是食材里含鸡蛋的咖喱蟹。
    if (name.includes(needle)) scored.push({ recipe, rank: name.startsWith(needle) ? 0 : 1 })
    else if ((recipe.categoryName || recipe.category).toLowerCase().includes(needle)) scored.push({ recipe, rank: 2 })
    // 食材也参与匹配，这是「冰箱里有什么」最自然的查法，但排在菜名之后。
    else if (recipe.ingredients.toLowerCase().includes(needle)) scored.push({ recipe, rank: 3 })
  }
  scored.sort((a, b) => a.rank - b.rank || a.recipe.name.localeCompare(b.recipe.name, 'zh'))
  const limit = Math.min(query.limit ?? 100, 500)
  return scored.slice(0, limit).map(({ recipe }) => ({ id: recipe.id, name: recipe.name, kind: recipe.kind,
    category: recipe.categoryName || recipe.category, difficulty: recipe.difficulty,
    cover: recipe.cover, illustrations: recipe.illustrations, sourceUrl: recipe.sourceUrl, favorite: false }))
}

/** 按 id 取一道菜；找不到时返回 undefined。 */
export function findRecipe(id: string): Recipe | undefined {
  return catalog().entries.find(recipe => recipe.id === id)
}

/**
 * 一道菜的详情：做法正文、原料原文，以及选用时要带进餐次的原料。
 *
 * 解析规则与购物清单同源（`recipeFoods`），所以选用的用量和采购算出来的口径一致。
 */
export function recipeSelection(id: string): {
  id: string; name: string; kind: 'recipe' | 'tip'; category: string; difficulty: string
  markdown: string; ingredients: string; cover: string; illustrations: string[]
  sourceUrl: string; imageSourceUrl: string; foods: MealFood[]
} | undefined {
  const recipe = findRecipe(id)
  if (!recipe) return undefined
  return {
    id: recipe.id, name: recipe.name, kind: recipe.kind,
    category: recipe.categoryName || recipe.category, difficulty: recipe.difficulty,
    markdown: recipe.markdown, ingredients: recipe.ingredients,
    cover: recipe.cover, illustrations: recipe.illustrations,
    sourceUrl: recipe.sourceUrl, imageSourceUrl: recipe.imageSourceUrl,
    foods: recipeFoods(recipe.ingredients),
  }
}

/** 读一张菜谱图片，返回二进制与媒体类型；文件缺失时返回 undefined。 */
export function readImage(name: string): { data: Buffer; mediaType: string } | undefined {
  const safe = imageFile(name)
  if (!safe || !/^[a-f0-9]+(-cover)?\.webp$/.test(safe)) return undefined
  try {
    const path = packagePath('assets', 'cooking', safe)
    const mediaType = safe.endsWith('.webp') ? 'image/webp' : 'image/png'
    return { data: readFileSync(path), mediaType }
  } catch { return undefined }
}

/** 目录里出现过的分类，按数量降序，供筛选控件使用。 */
export function categories(): { name: string; count: number }[] {
  const counts = new Map<string, number>()
  for (const recipe of catalog().entries) counts.set(recipe.categoryName || recipe.category, (counts.get(recipe.categoryName || recipe.category) ?? 0) + 1)
  return [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count)
}
