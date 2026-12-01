/**
 * 体检报告解析：调 `assets/health/ocr.py` 把 PDF 变成指标与结论。
 *
 * OCR 走 Python（RapidOCR），因为 DSH 里没有等价的离架能力，而体检报告的
 * 文字层常常读不全——见 `assets/health/README.md`。
 */
import { execFile } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { packagePath } from '../../infra/paths.ts'

const exec = promisify(execFile)
/** 一页 OCR 约 2 秒；20 页的报告留足余量。 */
const TIMEOUT_MS = 300_000

/** 解析出来的一项指标。`abnormal` 是「偏高」「偏低」或空。 */
export interface ParsedObservation {
  name: string
  value: string
  unit: string
  reference: string
  abnormal: string
}

/** 解析出来的一条结论：标题是异常项，正文是医生的解释。 */
export interface ParsedFinding { title: string; body: string }

/** 一份报告的解析结果。 */
export interface ParsedReport {
  text: string
  pages: number
  observations: ParsedObservation[]
  findings: ParsedFinding[]
  examDate: string
  institution: string
}

/** 解析失败：缺依赖、超时或脚本报错。 */
export class ReportError extends Error {
  constructor(message: string, readonly status = 422) { super(message) }
}

/**
 * 解析一份体检报告 PDF。
 *
 * @param data PDF 字节。
 * @returns 文字、指标、结论与元信息。
 * @throws ReportError 当 OCR 依赖缺失、超时或脚本出错；消息保留脚本的 stderr 摘要。
 */
export async function parseReport(data: Uint8Array): Promise<ParsedReport> {
  const work = await mkdtemp(join(tmpdir(), 'health-report-'))
  try {
    const source = join(work, 'report.pdf'), target = join(work, 'out.json')
    await writeFile(source, data)
    const script = packagePath('assets', 'health', 'ocr.py')
    const python = process.env.SUPERAGENT_PYTHON || 'python3'
    try {
      await exec(python, [script, source, '-o', target], { timeout: TIMEOUT_MS, maxBuffer: 8 << 20 })
    } catch (error) {
      const stderr = (error as { stderr?: string }).stderr?.trim()
      const killed = (error as { killed?: boolean }).killed
      throw new ReportError(killed ? `解析超时（${TIMEOUT_MS / 1000} 秒）`
        : `解析失败：${(stderr || String(error)).slice(0, 300)}`)
    }
    const { readFile } = await import('node:fs/promises')
    return JSON.parse(await readFile(target, 'utf8')) as ParsedReport
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}
