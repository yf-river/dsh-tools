import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../index.js'
import { parseFrontmatter, splitFrontmatter } from '../lib/frontmatter.js'
import { validateSkillDir } from '../lib/validate.js'
import { readZip } from '../lib/zip.js'

function makeCtx() {
  const tools = new Map()
  return {
    tools: { register(def) { tools.set(def.name, def) } },
    logger: { info() {}, warn() {} },
    toolsMap: tools,
  }
}
async function tempDir() { return mkdtemp(join(tmpdir(), 'skill-creator-test-')) }

test('parseFrontmatter handles nested mappings quickly (regression: infinite loop)', () => {
  const raw = ['---', 'name: demo', 'description: Use when x', 'metadata:', '  short-description: nested', '  tags:', '    - a', '---', '', '# Body'].join('\n')
  const start = Date.now()
  const parsed = parseFrontmatter(raw)
  assert.ok(Date.now() - start < 1000)
  assert.equal(parsed.data.name, 'demo')
  assert.equal(parsed.data.metadata['short-description'], 'nested')
  assert.match(parsed.body, /# Body/)
})

test('parseFrontmatter rejects malformed YAML and missing delimiters without throwing raw', () => {
  assert.throws(() => parseFrontmatter('no frontmatter'), /frontmatter/)
  assert.throws(() => parseFrontmatter('---\nname: [unclosed\n---\nbody'), /invalid YAML/)
  assert.throws(() => parseFrontmatter('---\n- a\n- b\n---\nbody'), /mapping/)
})

test('parseFrontmatter handles real skills with nested frontmatter', async () => {
  for (const dir of ['/root/.dsh/skills/token-audit', '/data/ida/docs/skill/custom/skill-creator']) {
    let text
    try { text = await readFile(join(dir, 'SKILL.md'), 'utf8') } catch { continue }
    const start = Date.now()
    const parsed = parseFrontmatter(text)
    assert.ok(typeof parsed.data.name === 'string')
    assert.ok(Date.now() - start < 1000)
  }
})

test('skill_new dry-run writes nothing; confirm writes valid scaffold', async () => {
  const dir = await tempDir()
  const ctx = makeCtx()
  apply(ctx, { outputDir: dir })
  const tool = ctx.toolsMap.get('skill_new')
  const goal = '1. 读取需求文档 `read_file`\n2. 生成报告并输出 Markdown\n3. 不要修改源码'
  const dry = await tool.execute({ goal })
  assert.equal(dry.status, 'dry-run')
  assert.deepEqual(await readdir(dir), [])
  assert.ok(dry.questions.length > 0)
  const made = await tool.execute({ goal, name: 'my-report', confirm: true, resources: ['scripts', 'references'], examples: true })
  assert.equal(made.status, 'created')
  const text = await readFile(join(dir, 'my-report', 'SKILL.md'), 'utf8')
  assert.match(text, /name: my-report/)
  const v = await validateSkillDir(join(dir, 'my-report'))
  assert.equal(v.ok, true)
  assert.ok(v.warnings.some((w) => w.includes('TODO')))
  const files = await readdir(join(dir, 'my-report', 'scripts'))
  assert.deepEqual(files, ['example.py'])
  // refusing overwrite
  await assert.rejects(() => tool.execute({ goal, name: 'my-report', confirm: true }), /already exists/)
  const again = await tool.execute({ goal, name: 'my-report', confirm: true, overwrite: true })
  assert.equal(again.status, 'created')
  // invalid names
  await assert.rejects(() => tool.execute({ goal, name: '../evil', confirm: true }), /invalid skill name/)
  await assert.rejects(() => tool.execute({ goal, name: 'BadName', confirm: true }), /invalid skill name/)
  await rm(dir, { recursive: true, force: true })
})

test('skill_validate reports problems', async () => {
  const dir = await tempDir()
  const ctx = makeCtx()
  apply(ctx, {})
  const tool = ctx.toolsMap.get('skill_validate')
  const missing = await tool.execute({ path: join(dir, 'nope') })
  assert.equal(missing.ok, false)
  const bad = join(dir, 'wrong-dir')
  await mkdir(bad)
  await writeFile(join(bad, 'SKILL.md'), '---\nname: other-name\ndescription: ""\n---\n[TODO: fill]\nSee `references/a.md`\n')
  const res = await tool.execute({ path: bad })
  assert.equal(res.ok, false)
  assert.ok(res.errors.some((e) => e.startsWith('name matches directory')))
  assert.ok(res.errors.some((e) => e.startsWith('description')))
  assert.ok(res.warnings.some((w) => w.includes('TODO')))
  assert.ok(res.warnings.some((w) => w.includes('references/a.md')))
  await rm(dir, { recursive: true, force: true })
})

test('skill_package refuses invalid and packages valid with exclusions', async () => {
  const dir = await tempDir()
  const ctx = makeCtx()
  apply(ctx, {})
  const tool = ctx.toolsMap.get('skill_package')
  const bad = join(dir, 'bad')
  await mkdir(bad)
  await writeFile(join(bad, 'SKILL.md'), 'broken')
  const refused = await tool.execute({ path: bad })
  assert.equal(refused.ok, false)
  const good = join(dir, 'good-skill')
  await mkdir(join(good, 'references'), { recursive: true })
  await mkdir(join(good, '__pycache__'))
  await writeFile(join(good, 'SKILL.md'), '---\nname: good-skill\ndescription: Use when testing packaging\n---\n# Good\nSee `references/guide.md`\n')
  await writeFile(join(good, 'references', 'guide.md'), '# Guide\n')
  await writeFile(join(good, '__pycache__', 'x.pyc'), 'x')
  await writeFile(join(good, '.DS_Store'), 'x')
  const out = join(dir, 'out')
  const packed = await tool.execute({ path: good, outputDir: out })
  assert.equal(packed.ok, true)
  const bytes = await readFile(packed.outPath)
  const entries = readZip(new Uint8Array(bytes))
  assert.ok(entries.has('good-skill/SKILL.md'))
  assert.ok(entries.has('good-skill/references/guide.md'))
  assert.ok(![...entries.keys()].some((k) => k.includes('__pycache__') || k.includes('.DS_Store')))
  // symlink refused
  await symlink('/etc/passwd', join(good, 'leak.txt'))
  await assert.rejects(() => tool.execute({ path: good, outputDir: out }), /symbolic link/)
  await rm(dir, { recursive: true, force: true })
})
