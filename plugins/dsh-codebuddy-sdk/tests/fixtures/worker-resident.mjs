// 常驻 worker 夹具：同一个进程连续响应多个请求，直到收到 shutdown。
// 不加载 SDK 或访问模型，只验证池的分发与复用。
let served = 0
process.on('message', packet => {
  if (packet.type === 'shutdown') { process.disconnect(); setImmediate(() => process.exit(0)); return }
  if (packet.type !== 'request') return
  served += 1
  const send = message => process.send({ type: 'message', message })
  send({ type: 'model', event: { model: packet.request.model, choices: [{ delta: { content: `answer ${served}` }, finish_reason: 'stop' }] } })
  send({ type: 'response_done', response: { output: [{ type: 'message', content: [{ type: 'output_text', text: `answer ${served}` }] }] } })
  process.send({ type: 'complete' })
})
process.send({ type: 'warm-ready' })
