import { readFile } from 'node:fs/promises'
import { OVERRIDES } from './src/overrides.js'

let prefixText = '', suffixText = ''
console.log('=== 覆盖表 ===')
for (const [name, table] of Object.entries(OVERRIDES)) {
  if (table === null) { console.log(`  ${name}: 删除`); continue }
  const f = table.file || table.append || table.prepend
  if (!f) { console.log(`  ${name}: inline`); continue }
  const t = await readFile(`./prompts/${f}`, 'utf8')
  const kind = table.file ? '替换' : table.append ? '追加' : '前置'
  console.log(`  ${name}: ${kind} ${f} (${t.length} 字符)`)
  if (name === 'deployment:persona-prefix') prefixText = t
  if (name === 'deployment:persona-suffix') suffixText = t
}

let pass = 0, total = 0
const check = (name, ok) => { total++; console.log(`  ${ok ? '✅' : '❌'} ${name}`); if (ok) pass++ }

console.log('\n=== persona-prefix 断言 ===')
check('含 ## Finish the job', prefixText.includes('## Finish the job'))
check('含 ## Plan', prefixText.includes('## Plan'))
check('含 ## Ambition vs. precision', prefixText.includes('## Ambition vs. precision'))
check('含 ## Iterating on files', prefixText.includes('## Iterating on files'))
check('含 ## Skip redundant probing', prefixText.includes('## Skip redundant probing'))
check('含 ## Language', prefixText.includes('## Language'))
check('已删 ## Share progress', !prefixText.includes('## Share progress'))
check('已删 preamble 示例', !prefixText.includes("I've explored the repo"))
check('已删 {{model}}', !prefixText.includes('{{model}}'))
check('Language 要求中文', prefixText.includes('replies are in Chinese'))
check('Iterating 第二版用 edit', prefixText.includes('From the second revision on, use edit'))
check('Skip probing 文案', prefixText.includes('Check once, remember it, move on'))

console.log('\n=== persona-suffix 断言 ===')
check('含 Explain things simply and plainly', suffixText.includes('Explain things simply and plainly'))
check('长度 > 500', suffixText.length > 500)
check('不含旧中文约束', !suffixText.includes('第一句给结论'))

console.log(`\n=== ${pass}/${total} 通过 ===`)
process.exit(pass === total ? 0 : 1)
