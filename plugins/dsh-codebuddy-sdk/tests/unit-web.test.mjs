import {test} from 'node:test'
import assert from 'node:assert/strict'
import {searchResult,CodeBuddySearchProvider} from '../src/web.ts'
test('原生搜索来源直接映射、去重并拒绝非网页链接',()=>{
 const result=searchResult({type:'web_search_tool_result',results:[{url:'https://example.com',title:'Title',snippet:'Actual snippet'},{url:'https://example.com',title:'duplicate'},{url:'file:///etc/passwd'},{url:'invalid'}]})
 assert.deepEqual(result,{sources:[{url:'https://example.com',title:'Title',snippet:'Actual snippet'}],truncated:false})
})
test('模型答案不能冒充搜索来源，真实空结果允许返回',()=>{
 assert.throws(()=>searchResult({text:'Here is https://example.com'}),/结构化/)
 assert.throws(()=>searchResult({type:'web_search_tool_result',results:[{url:'invalid'}]}),/有效来源/)
 assert.deepEqual(searchResult({type:'web_search_tool_result',results:[]}).sources,[])
})
test('搜索取消和插件卸载不会启动新 worker',async()=>{
 const provider=new CodeBuddySearchProvider({},()=>{})
 await assert.rejects(provider.search({query:'q'},AbortSignal.abort()),{name:'AbortError'})
 await provider.dispose()
 assert.equal(provider.available(),false)
 await assert.rejects(provider.search({query:'q'}),/已关闭/)
})

test('DeepSeek Flash 搜索显式使用 high，并记录实际辅助模型',async()=>{
 const childProcess=await import('node:child_process'),{syncBuiltinESMExports}=await import('node:module'),{EventEmitter}=await import('node:events'),{PassThrough}=await import('node:stream')
 const original=childProcess.default.fork;let sent,record
 childProcess.default.fork=()=>{
  const child=new EventEmitter();child.stderr=new PassThrough();child.connected=false;child.unref=()=>{}
  child.send=(packet,callback)=>{sent=packet.request;queueMicrotask(()=>{child.emit('message',{type:'message',message:{type:'web_search_result',searchResult:{type:'web_search_tool_result',results:[{url:'https://example.com',title:'source'}]}}});child.emit('message',{type:'complete'});child.emit('close',0);callback?.()})};return child
 };syncBuiltinESMExports()
 try{const provider=new CodeBuddySearchProvider({searchModel:'deepseek-v4.1-flash'},e=>record=e);const result=await provider.search({query:'q'});assert.equal(sent.model,'deepseek-v4.1-flash');assert.equal(sent.effort,'high');assert.equal(sent.maxTokens,1024);assert.equal(result.sources.length,1);assert.equal(record.model,'deepseek-v4.1-flash');await provider.dispose()}
 finally{childProcess.default.fork=original;syncBuiltinESMExports()}
})

test('搜索跟随主对话模型，无会话时回退 searchModel',async()=>{
 const childProcess=await import('node:child_process'),{syncBuiltinESMExports}=await import('node:module'),{EventEmitter}=await import('node:events'),{PassThrough}=await import('node:stream')
 const original=childProcess.default.fork;let sent
 childProcess.default.fork=()=>{
  const child=new EventEmitter();child.stderr=new PassThrough();child.connected=false;child.unref=()=>{}
  child.send=(packet,callback)=>{sent=packet.request;queueMicrotask(()=>{child.emit('message',{type:'message',message:{type:'web_search_result',searchResult:{type:'web_search_tool_result',results:[{url:'https://example.com',title:'source'}]}}});child.emit('message',{type:'complete'});child.emit('close',0);callback?.()})};return child
 };syncBuiltinESMExports()
 try{
  // 有会话：跟随主对话模型
  const follower=new CodeBuddySearchProvider({searchModel:'deepseek-v4.1-flash'},()=>{},
    ()=>({provider:'codebuddy',model:'minimax-m4'}))
  await follower.search({query:'q'})
  assert.equal(sent.model,'minimax-m4','应跟随会话模型而非 searchModel')
  assert.equal(sent.effort,undefined,'非 Flash 不显式带 effort')
  await follower.dispose()
  // 无会话：回退 searchModel
  const fallback=new CodeBuddySearchProvider({searchModel:'deepseek-v4.1-flash'},()=>{},()=>undefined)
  await fallback.search({query:'q'})
  assert.equal(sent.model,'deepseek-v4.1-flash','无会话时回退配置')
  await fallback.dispose()
  // 无会话且无配置：回退内置默认
  const bare=new CodeBuddySearchProvider({},()=>{},()=>undefined)
  await bare.search({query:'q'})
  assert.equal(sent.model,'hy4-preview-ioa','无配置时回退内置默认')
  await bare.dispose()
  // 读取器返回空 model：也回退
  const blank=new CodeBuddySearchProvider({searchModel:'deepseek-v4.1-flash'},()=>{},
    ()=>({provider:'codebuddy',model:''}))
  await blank.search({query:'q'})
  assert.equal(sent.model,'deepseek-v4.1-flash','空 model 回退配置')
  await blank.dispose()
  // 主对话在其他 provider（如 hai/deepseek-flash）时不把其模型交给 CodeBuddy worker
  const foreign=new CodeBuddySearchProvider({searchModel:'deepseek-v4.1-flash'},()=>{},
    ()=>({provider:'hai',model:'deepseek-flash'}))
  await foreign.search({query:'q'})
  assert.equal(sent.model,'deepseek-v4.1-flash','非 CodeBuddy 会话回退 searchModel')
  assert.equal(sent.effort,'high','回退到 Flash 搜索仍显式使用 high')
  await foreign.dispose()
 }finally{childProcess.default.fork=original;syncBuiltinESMExports()}
})
