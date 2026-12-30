import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { callCuaTool, cuaStatus, cuaRunCode } from '../lib/cua.mjs'

async function withMock(handler) {
  const server = http.createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    const msg = JSON.parse(body)
    const reply = handler(msg)
    if (reply === null) { res.writeHead(202); res.end(); return }
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(reply))
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  return { endpoint: `http://127.0.0.1:${port}/mcp`, close: () => new Promise((resolve) => server.close(resolve)) }
}

test('callCuaTool normalizes text and image blocks from the CUA gateway', async () => {
  const mock = await withMock((msg) => {
    if (msg.method === 'initialize') return { jsonrpc: '2.0', id: msg.id, result: { serverInfo: { name: 'dsh_cua' } } }
    if (msg.method === 'notifications/initialized') return null
    if (msg.method === 'tools/call') return { jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: 'ok' }, { type: 'image', data: 'AAAA', mimeType: 'image/png' }] } }
    return { jsonrpc: '2.0', id: msg.id, result: {} }
  })
  try {
    const result = await callCuaTool('cua_run_code', { code: 'inspect(1)', description: 'x' }, { endpoint: mock.endpoint })
    assert.equal(result.server.name, 'dsh_cua')
    assert.deepEqual(result.blocks.map((b) => b.type), ['text', 'image'])
    assert.equal(result.blocks[0].text, 'ok')
    assert.equal(result.isError, false)
    const shot = await cuaRunCode({ code: 'inspect(1)', endpoint: mock.endpoint })
    assert.equal(shot.blocks.length, 2)
  } finally { await mock.close() }
})

test('cuaStatus reports unavailable gateway cleanly', async () => {
  const mock = await withMock((msg) => {
    if (msg.method === 'initialize') return { jsonrpc: '2.0', id: msg.id, result: { serverInfo: { name: 'dsh_cua' } } }
    if (msg.method === 'notifications/initialized') return null
    if (msg.method === 'tools/list') return { jsonrpc: '2.0', id: msg.id, result: { tools: [{ name: 'cua_run_code' }, { name: 'cua_get_api_reference' }, { name: 'cua_reset' }] } }
    return null
  })
  try {
    const ok = await cuaStatus(mock.endpoint, { timeoutMs: 3000 })
    assert.equal(ok.ok, true)
    assert.deepEqual(ok.tools, ['cua_run_code', 'cua_get_api_reference', 'cua_reset'])
    const dead = await cuaStatus('http://127.0.0.1:1/mcp', { timeoutMs: 1500 })
    assert.equal(dead.ok, false)
    assert.ok(dead.message.length > 0)
  } finally { await mock.close() }
})
