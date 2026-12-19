import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { writeLocalSkill, readLocalSkill, deleteLocalSkill, listLocalSkills } from '../lib/integration.mjs'

test('local skill store: write, read, list (dir + flat md), overwrite, delete', async () => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'pa-skills-'))
  try {
    const content = ['---', 'name: learned-test', 'description: "测试用 skill"', '---', '', '# 工具', '', '正文', ''].join(String.fromCharCode(10))
    const res = await writeLocalSkill(dir, 'learned-test', content)
    assert.equal(res.ok, true)
    assert.equal(res.ref, 'dsh-skill:learned-test')
    assert.equal(await readLocalSkill(dir, 'learned-test'), content)
    await fs.writeFile(join(dir, 'flat-one.md'), '---\nname: flat-one\ndescription: 单文件\n---\n\n正文\n', 'utf8')
    const list = await listLocalSkills(dir)
    assert.deepEqual(list.map(x => x.name), ['flat-one', 'learned-test'])
    assert.equal(list.find(x => x.name === 'learned-test').description, '测试用 skill')
    const v2 = content.replace('正文', '正文第二版')
    await writeLocalSkill(dir, 'learned-test', v2)
    assert.equal(await readLocalSkill(dir, 'learned-test'), v2)
    await deleteLocalSkill(dir, 'learned-test')
    assert.equal(await readLocalSkill(dir, 'learned-test'), '')
    assert.deepEqual((await listLocalSkills(dir)).map(x => x.name), ['flat-one'])
  } finally { await fs.rm(dir, { recursive: true, force: true }) }
})

test('local skill list on missing directory returns empty, no throw', async () => {
  const dir = join(tmpdir(), 'pa-skills-not-exists-' + Date.now())
  assert.deepEqual(await listLocalSkills(dir), [])
})
