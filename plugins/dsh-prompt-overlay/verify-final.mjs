import { readFile } from 'node:fs/promises'
import { OVERRIDES } from './src/overrides.js'

let prefixText = '', suffixText = '', bashExtraText = '', teamExtraText = '', readExtraText = '', editExtraText = '', writeExtraText = ''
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
  if (name === 'tool:bash') bashExtraText = t
  if (name === 'team:policy') teamExtraText = t
  if (name === 'tool:read') readExtraText = t
  if (name === 'tool:edit') editExtraText = t
  if (name === 'tool:write') writeExtraText = t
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
check('回复按用户需要的信息量，不按改动大小', prefixText.includes('Scale the shape of your final answer to what the user needs to know, not to the size of the change'))
check('已删逐文件总结', !prefixText.includes('deserves a per-file summary'))
check('已删 code/tool 详情无条件展示', !prefixText.includes('showing the user code and tool call details is allowed'))
check('code/tool 详情仅用户问起时展示', prefixText.includes('may be shown only when the user asks for them'))
check('同回复不要求写检验细节', !prefixText.includes('state that test in the same reply'))
check('已删「解释不可压缩」', !prefixText.includes('Compact structure, never a compact explanation'))
check('保留禁止不可渲染引用标记', prefixText.includes('NEVER output inline citation markers that the Web GUI cannot render'))
check('已删「用文件路径代替引用标记」', !prefixText.includes('link the file path instead'))
check('含 Harness-supplied context 段', prefixText.includes('## Harness-supplied context'))
check('说明 system-reminder 由 harness 注入', prefixText.includes('<system-reminder>') && prefixText.includes('never reproduce or invent such tags'))
check('M6 歧义时按最可能解读行动并说明', prefixText.includes('say in the final message which reading you took'))
check('M6 用户只是提问时不动代码', prefixText.includes('they want your answer, not a change'))
check('M9 不过度抽象/不加防御性代码/OWASP', prefixText.includes("Don't add features, refactor, or introduce abstractions beyond what the task requires") && prefixText.includes('OWASP top 10'))
check('M13 注释只写 WHY', prefixText.includes('Only add one when the WHY is non-obvious') && prefixText.includes('multi-paragraph docstrings'))
check('M7 信息够了就行动', prefixText.includes('## Act when you have enough information'))
check('禁止把被否决方案带进最终产物', prefixText.includes('the reader who never saw the discussion must not learn that it was ever considered') && prefixText.includes('no "X (not Y)"') && prefixText.includes('A limitation is a real constraint of the shipped thing') && prefixText.includes('This applies to replies and to every file you write'))
check('已删除旧措辞 narrate options', !prefixText.includes('narrate options you will not pursue'))
check('M13 旧「不加注释」规则已替换', !prefixText.includes('Do not add inline comments within code unless explicitly requested'))

console.log('\n=== 漂移哈希断言 ===')
const HASHED_SECTIONS = ['deployment:persona-prefix', 'deployment:persona-suffix', 'tool:goal', 'tool:read', 'tool:edit', 'tool:write']
check('6 个核心覆盖段都有 expectSha256', HASHED_SECTIONS.every((n) => /^[a-f0-9]{64}$/.test(OVERRIDES[n]?.expectSha256 ?? '')))
check('M5 部分阻塞时完成其余部分并说明', prefixText.includes('When part of the task is blocked, complete everything else that is possible and state plainly what remains blocked and why.'))

console.log('\n=== persona-suffix 断言 ===')
check('含 Explain things simply and plainly', suffixText.includes('Explain things simply and plainly'))
check('长度 > 500', suffixText.length > 500)
check('不含旧中文约束', !suffixText.includes('第一句给结论'))
check('含 Lead with the answer', suffixText.includes('**Lead with the answer**'))
check('先给答案：只答三件事', suffixText.includes('what was wrong, whether it works now, and what you changed'))
check('回复禁止技术证据', suffixText.includes('Do not put a file path, line number, function name, config key, status code, log line, or error text in the reply'))
check('文件链接例外：宿主要求时用文件名作链接文本', suffixText.includes('When the host output rules require a link to a file, use the file\'s name as the link text'))
check('细节在让回答更清晰时展开，长而有结构也可以', suffixText.includes('Add detail after the answer when it makes the answer clearer') && suffixText.includes('a longer, well-structured reply is fine'))
check('禁止代码块与验证清单', suffixText.includes('No code blocks, no verification checklist, and no summary section at the end'))
check('不主动引入未提过的术语', suffixText.includes('Do not introduce a framework API, config key, file format, internal concept, or tool option'))
check('口吻：像能干的同事在喝咖啡时解释，伙伴关系', suffixText.includes('the way a capable colleague would explain something over coffee') && suffixText.includes('smart, trusted partner'))
check('已删逐路径行号引用规则', !suffixText.includes('When referencing files, give each path as inline code'))
check('已删反引号规则', !suffixText.includes('Wrap commands, file paths, env vars'))
check('已删 walkthrough', !suffixText.includes('logical walkthrough'))
check('计划正文不受短回复规则约束', suffixText.includes('**Plans are deliverables**') && suffixText.includes('the length, technical-detail, path, code-block, and section limits above describe ordinary replies and do not apply'))
check('含 Formatting 段', suffixText.includes('**Formatting**'))
check('列表用真实 bullet，不用行内粗体伪列表', suffixText.includes('Never fake a list with `**label**: text` lines run together in one paragraph'))
check('一段一主题，段落之间空行', suffixText.includes('One paragraph carries one topic'))
check('长度服从清晰度，不硬性限句数', suffixText.includes('A reply can be short or long depending on what the question needs') && !suffixText.includes('three to five sentences by default'))
check('含「报告改了什么，不复述内容」段', suffixText.includes('**Report what changed, not the content**'))
check('文档修改只报告改了什么', suffixText.includes('Do not restate the content of the changed parts'))
check('M1 只报实际观察到的事', suffixText.includes('**Report what actually happened**') && suffixText.includes('claim must rest on a result you observed in this session'))
check('M1 失败第一句说', suffixText.includes('say so in the first sentence of your report'))
check('M3 Corrections 段', suffixText.includes('**Corrections**') && suffixText.includes('Avoid unnecessary or excessive self-correction'))
check('M10 可读优先于简短', suffixText.includes('**Readable beats short**') && suffixText.includes('readable matters more'))
check('M8 探索性问题先给推荐不动手', suffixText.includes('For exploratory questions') && suffixText.includes("Don't implement until the user agrees"))
check('排版：真实列表用 ### 或编号项，字段逐条列出', suffixText.includes('give each item real structure') && suffixText.includes('A bold label at the start of a paragraph is not a list'))
check('排版：一段可长但只讲一个点', suffixText.includes('One paragraph carries one topic. It can be as long as that topic needs') && suffixText.includes('Readability decides, not a sentence count'))
check('排版：发送前自查伪列表段落；粗体标签少用且须换行', suffixText.includes('scan your markdown') && suffixText.includes('is a formatting bug') && suffixText.includes('use at most two or three bold lead-ins') && suffixText.includes('**label**： explanation'))

console.log('\n=== PTC 兼容断言 ===')
check('tool-bash-extra 已删「同一条消息直接调用」的要求', !bashExtraText.includes('in the same message'))
check('tool-bash-extra 并发改为 run_code 内 Promise.all', bashExtraText.includes('under `Promise.all`'))
check('tool-bash-extra grep/glob 标注 SDK 绑定名', bashExtraText.includes('`tools.grep` / `tools.glob` inside `run_code`'))
check('team-policy-extra 说明 wait_agent 需配套 run_code timeoutMs', teamExtraText.includes('also needs a matching `timeoutMs` on the `run_code` call'))

console.log('\n=== M16 工具补充断言 ===')
check('team: 子代理 briefing 要点', teamExtraText.includes('Brief a subagent like a smart colleague') && teamExtraText.includes('Terse command-style prompts produce shallow, generic work'))
check('team: 不重复子代理在做的工作', teamExtraText.includes('avoid duplicating work that subagents are already doing'))
check('team: 委派后不重复该工作但可做其他独立工作', teamExtraText.includes('do not duplicate that piece yourself') && !teamExtraText.includes('your only role becomes to coordinate them'))
check('tool:bash 路径含空格加引号', bashExtraText.includes('Always quote file paths that contain spaces'))
check('tool:read 图片用 read_image', readExtraText.includes('use `read_image` instead of this tool'))
check('tool:read 空文件先看行数', readExtraText.includes('check the reported line count before assuming its structure'))
check('tool:edit 匹配需唯一/支持 replace_all', editExtraText.includes('must match the file literally') && editExtraText.includes('replace_all: true'))
check('tool:write 不创建 md/README 除非要求', writeExtraText.includes('Do not create new documentation files (*.md) or README files unless the user asks'))
check('tool:write 不用 emoji 除非要求', writeExtraText.includes('Only use emojis if the user explicitly requests it'))

console.log(`\n=== ${pass}/${total} 通过 ===`)
process.exit(pass === total ? 0 : 1)
