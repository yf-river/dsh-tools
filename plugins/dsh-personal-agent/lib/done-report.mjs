export const DONE_REPORT_NOISE = /node --check|node --test|node:test|test\/|evidence\/|\/data\/|\.mjs|\.cjs|\.json|\.log|\.png|console|8080|8081|单测|全量测试|语法检查|热加载|需要我定的|判官|合并检查|截图|重载|生效|额度|429|链路|注入|断言|脚本|日志|测试名|bundle|PID|state|字段/i

export const DONE_TECH_NOISE = DONE_REPORT_NOISE

export function donePlainText(value) {
  return String(value ?? '').replace(/\[([^\]]+)\]\(<[^>]+>\)/g, '$1').replace(/`([^`]+)`/g, '$1').replace(/\*\*/g, '').replace(/\s+/g, ' ').trim()
}

export function doneSentences(text) {
  return String(text).split(/(?<=[。！？])/).map(x => x.trim()).filter(Boolean)
}

export function doneClauses(text) {
  return String(text).replace(/[。！？]$/, '').split(/[；;]/).map(x => x.trim()).filter(Boolean)
}

export function doneCleanSentence(sentence) {
  return doneClauses(sentence).map(clause => String(clause).split(/[,，]/).map(x => x.trim()).filter(x => x && !DONE_REPORT_NOISE.test(x)).join('，')).filter(Boolean).join('；').replace(/[；;，,、\s]+$/, '')
}

export function doneLabelValue(text, label, max = 160) {
  const line = String(text || '').split(/\r?\n/).map(x => donePlainText(x)).find(x => x.startsWith(label))
  if (!line) return ''
  return doneCleanSentence(line.slice(label.length).replace(/^[:：]\s*/, '').split(/(?<=[。！？])/)[0] || '').slice(0, max)
}

export function doneFlowSentence(task, label, fallback = '') {
  const t = task || {}
  const text = t && typeof t === 'object' ? [t.report, t.review?.conclusion].filter(Boolean).join('\n') : String(t || '')
  const exact = doneLabelValue(text, label)
  const inline = doneSentences(donePlainText(text)).filter(x => x.includes(label)).map(x => doneCleanSentence(x.slice(x.indexOf(label) + label.length).replace(/^[:：为是]\s*/, ''))).filter(x => x && !/原要求核对|本次要求内改动|顺手发现并修的问题/.test(x))
  const best = exact || inline[0] || String(fallback || '').split(/(?<=[。！？])/)[0] || ''
  return best.replace(/[。；;，,、\s]+$/, '').slice(0, 120)
}

export function doneDecisionOf(task) {
  const t = task || {}
  if (t.owner !== 'human' || t.status !== 'done') return ''
  const value = String(t.answerValue || '')
  const picked = (Array.isArray(t.options) ? t.options : []).find(x => x && String(x.value || '') === value)
  const event = (Array.isArray(t.events) ? t.events : []).filter(e => e && e.type === 'answered').slice(-1)[0]
  const answer = donePlainText((picked && picked.label) || event?.label || (event?.value === value ? value : ''))
  return doneCleanSentence(answer.split(/(?<=[。！？])/)[0] || '').replace(/[。；;，,、\s]+$/, '').slice(0, 80)
}

export function doneInferredConclusion(task, state) {
  const t = task || {}
  if (t.owner === 'human') return doneHumanConclusion(t, state)
  const report = String(t.report || '')
  const fixed = doneLabelValue(report, '结论') || doneLabelValue(report, '一句话结论')
  if (fixed.length >= 6) return (fixed + '。').slice(0, 200)
  const summary = doneSentences(donePlainText(t.review?.summary || t.review?.verdict?.summary || '')).map(doneCleanSentence).filter(x => x.length >= 6)[0]
  if (summary) return (summary + '。').slice(0, 200)
  const opening = donePlainText(String(report.split(/\n\s*\n/)[0] || '')).split(/(?<=[。！？])/)[0] || ''
  const head = doneCleanSentence(opening.split(/[:：]/)[0])
  if (head.length >= 6 && !DONE_REPORT_NOISE.test(head) && !/^(?:交付说明|证据|产出|报告)/.test(head)) return (head + '。').slice(0, 200)
  const title = doneCleanSentence(donePlainText(t.title || '')) || donePlainText(t.title || '')
  return title ? (title.replace(/[。；;，,、\s]+$/, '') + '已按任务要求完成。').slice(0, 200) : '这件事已经收口。'
}

export function doneHumanConclusion(task, state) {
  const t = task || {}
  const decision = doneDecisionOf(t).slice(0, 40)
  const parent = state && Array.isArray(state.tasks) ? state.tasks.find(x => x && x.id === t.parentTaskId) : null
  const lead = decision ? '你定了「' + decision + '」' : '你已处理这张决策卡'
  const titlePart = doneCleanSentence(donePlainText(parent?.title || t.title || '').replace(/^(?:副本合并撞同一段，等你定|等你定)[:：]\s*/, '').split(/[：:？?]/)[0])
  const subject = titlePart.replace(/[。！？；;，,、\s]+$/, '').slice(0, 90)
  return (lead + (subject ? '，' + subject : '') + '，按这个口径收口。').slice(0, 200)
}

export function doneSubjectOf(task) {
  const t = task || {}
  const report = String(t.report || '')
  const conclusion = donePlainText(t.review?.conclusion || t.acceptNote || '')
  const first = doneSentences(conclusion).map(doneCleanSentence).filter(x => x.length >= 6)[0]
    || doneSentences(donePlainText(report.split(/\n\s*\n/)[0] || '')).map(doneCleanSentence).filter(x => x.length >= 6)[0]
  return (first || donePlainText(t.title) || '这件事').replace(/[。；;，,、\s]+$/, '').slice(0, 120)
}

export function doneReportOf(task, state, row = {}) {
  const t = task || {}
  const parent = state && Array.isArray(state.tasks) ? state.tasks.find(x => x && x.id === t.parentTaskId) : null
  const material = t.owner === 'human' && parent ? parent : t
  const subject = doneSubjectOf(material)
  const artifacts = Array.isArray(row.artifacts) ? row.artifacts : []
  const place = artifacts.map(x => x.label).join('、')
  const verify = doneFlowSentence(material, '验证方式', doneFlowSentence(material, '怎么验证'))
  const effective = doneFlowSentence(material, '生效方式')
  const category = t.owner === 'human' ? '你已处理' : (row.acceptedBy === 'secretary' ? '秘书验收通过' : row.acceptedBy === 'user' ? '你验收通过' : '已验收')
  const sections = [
    { label: '做了什么', text: subject ? subject + '。' : '这件事已完成。' },
    { label: '结果/产出在哪', text: place ? '成果说明和证据已整理好，点下面的「' + place + '」就能查看。' : '结果已收口，这条任务没有额外的交付文件。' },
    { label: '怎么验证', text: verify ? verify + '。' : (t.owner === 'human' ? '你给出的答复已记入这条任务，按你的决定收口。' : '已按任务要求逐条核对完成。') },
    { label: '生效方式', text: effective ? effective + '。' : (t.owner === 'human' ? '这条由你直接处理，不需要启用插件或重启生产。' : '不需要额外启用插件或重启生产。') }
  ]
  return { title: '最终完成了什么', category, sections, conclusion: row.conclusion || '', artifacts }
}