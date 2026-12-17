import {test} from 'node:test'
import assert from 'node:assert/strict'
import {failureOf,isAbortLike,llmError} from '../src/errors.ts'
import {UnknownToolError} from '../src/tool-bridge.ts'
import {LlmError} from '@deepseek-ai/dsh-llm'
test('错误经过 JSON IPC 后保留 DSH 恢复所需的字段',()=>{
 const original={code:'rate_limit_error',message:'slow down',status:429,providerRetryAfterMs:2500,requestId:'req-test',headers:{authorization:'SECRET'},request:{token:'SECRET'}}
 const failure=failureOf(original),received=llmError(JSON.parse(JSON.stringify(failure)))
 assert.equal(received.code,'RATE_LIMIT');assert.equal(received.failure.status,429);assert.equal(received.failure.providerRetryAfterMs,2500);assert.equal(received.failure.requestId,'req-test')
 assert.ok(!JSON.stringify(failure).includes('SECRET'))
})
test('只根据明确事实识别上下文、额度、认证和网络错误',()=>{
 for(const [error,code] of [
  [{error:{code:'context_length_exceeded',message:'too long'}},'CONTEXT_WINDOW_EXCEEDED'],
  ['{"error":{"code":"insufficient_quota","message":"balance exhausted"}}','QUOTA'],
  [{status:401,message:'expired'},'AUTH'],[{status:429,message:'limit'},'RATE_LIMIT'],
  [{status:503,message:'unavailable'},'SERVER'],[{code:'ECONNRESET',message:'socket closed'},'NETWORK'],
  [{message:'limit'},'CODEBUDDY_ERROR'],[{code:'CUSTOM',message:'specific'},'CUSTOM'],
 ])assert.equal(failureOf(error).code,code)
 const wrapped=new Error('model request failed',{cause:{code:'context_length_exceeded',message:'over context'}})
 assert.equal(llmError(wrapped).code,'CONTEXT_WINDOW_EXCEEDED')
})
test('忽略无效元数据并保留已有 LlmError',()=>{
 const error=new LlmError('empty','EMPTY_RESPONSE')
 assert.equal(llmError(error),error)
 assert.deepEqual(failureOf({message:'x',status:999,providerRetryAfterMs:-1,requestId:1}),{message:'x',code:'CODEBUDDY_ERROR'})
 const circular={message:'x'};circular.cause=circular;assert.equal(failureOf(circular).message,'x')
})
test('未知工具使用专用错误码而不是通用 CodeBuddy 错误',()=>{
 const failure=failureOf(new UnknownToolError('mcp__custom_tools_placeholder'))
 assert.equal(failure.code,'CODEBUDDY_UNKNOWN_TOOL');assert.match(failure.message,/placeholder/)
})

test('用户中断是 abort，不是可重试错误',()=>{
 assert.equal(isAbortLike(new Error('Interrupted by user')),true)
 assert.equal(isAbortLike(new Error('This operation was aborted')),true)
 assert.equal(isAbortLike(new Error('Error: The operation was aborted')),true)
 assert.equal(isAbortLike(new Error('aborted')),false)
 assert.equal(isAbortLike(new Error('模型输出未完整结束：aborted')),false)
})

test('可恢复的 CodeBuddy 输出和生命周期错误使用专用错误码',()=>{
 assert.equal(failureOf(new Error('Session event queue exceeded 4096 frames')).code,'CODEBUDDY_QUEUE_OVERFLOW')
 assert.equal(failureOf(new Error('CodeBuddy worker 提前退出（null）')).code,'CODEBUDDY_WORKER_EXIT')
 assert.equal(failureOf(new Error('模型输出未完整结束：aborted')).code,'CODEBUDDY_STREAM_INCOMPLETE')
 assert.equal(failureOf({message:'模型调用了未声明的工具 mcp__custom_tools_placeholder'}).code,'CODEBUDDY_UNKNOWN_TOOL')
})

test('插件侧临时故障转换成可重试的内置失败码',async()=>{
 const {resolveRetryPolicy}=await import('@deepseek-ai/dsh-llm')
 const retryable=new Set(resolveRetryPolicy(undefined,'test').retryableCodes)
 const cases=[
  ['CodeBuddy worker 提前退出（1）','SERVER'],
  ['模型输出未完整结束，已丢弃半截工具调用','SERVER'],
  ['模型调用了未声明的工具 foo','INVALID_TOOL_ARGUMENTS'],
  ['Session event queue exceeded','TRANSPORT'],
 ]
 for(const [message,expected] of cases){
  const error=llmError(new Error(message))
  assert.equal(error.code,expected,message)
  assert.ok(retryable.has(expected),`${expected} 必须可重试，否则一次抖动就终结整轮`)
 }
 // 499 是上游中断的非标准码，不能落到不可重试的 UNKNOWN。
 const canceled=llmError({message:'499 canceled',status:499})
 assert.equal(canceled.code,'SERVER')
 assert.ok(retryable.has(canceled.code))
})

test('SDK 内部取消（裸 aborted 错误）归为可重试的 SERVER，不终结整轮', async () => {
 const {resolveRetryPolicy}=await import('@deepseek-ai/dsh-llm')
 const retryable=new Set(resolveRetryPolicy(undefined,'test').retryableCodes)
 const bare=new Error('aborted')
 assert.equal(failureOf(bare).code,'CODEBUDDY_ABORTED')
 const named=Error('aborted'); named.name='AbortError'
 assert.equal(failureOf(named).code,'CODEBUDDY_ABORTED')
 for(const error of [bare, named]) {
  const converted=llmError(error)
  assert.equal(converted.code,'SERVER')
  assert.ok(retryable.has(converted.code))
 }
 // 用户主动取消（signal.aborted / 进程 abort）依旧走 aborted，不进入重试。
 assert.equal(isAbortLike(new Error('This operation was aborted')),true)
 assert.equal(llmError(new Error('aborted')).message,'aborted')
})
