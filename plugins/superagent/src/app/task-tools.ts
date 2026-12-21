/** 普通 DSH 会话的任务工具；保存草稿与执行调度分离。 */
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { key, type Trigger } from '../core/index.ts'
import { type Tasks } from './tasks.ts'
import { ticketOfSession } from '../executor/dsh.ts'
import { localDate, weekOf } from './meals/model.ts'

/** zod v4 的 `toJSONSchema` 返回值带 `~standard` 字段，其中 `validate` 是函数；DSH 只接受
 * lossless JSON，函数会让 schema 投影抛错、整个工具不可用。注册前做一次 JSON 往返。 */
const jsonSchema = (schema: z.ZodType): Record<string, unknown> => JSON.parse(JSON.stringify(z.toJSONSchema(schema)))

/** 饮食任务的工作目录：饮食工具读写的是状态库，不需要代码工作区，落在状态目录即可。 */
const mealsDirectory = (tasks: Tasks): string => tasks.stateDirectory()

/** 将任务附件作为原生内容投递，文件路径由 DSH 请求投影解析。 */
export function taskContent(tasks: Tasks, trigger: Trigger | undefined): ContentBlock[] {
  if(trigger?.source!=='local') return []
  const ids=z.array(z.string()).parse(trigger.meta.assets ?? [])
  return taskAssetsContent(tasks, ids)
}
export function taskAssetsContent(tasks: Tasks, ids: readonly string[]): ContentBlock[] {
  return ids.map(id=>tasks.asset(id)).map(asset=>asset.kind==='image' ? {type:'image',attachment:asset.ref} : {type:'file',attachment:asset.ref})
}
/** 把一次派活的结果渲染成对话里的卡片：状态、标题、worker、目录、分支。 */
export function renderTask(value: unknown): string {
  const task = value as { task_id?: string; title?: string; label?: string; directory?: string; branch?: string; worker?: string; url?: string; error?: string }
  if (task.error) return task.error
  const lines = [`**${task.title ?? task.task_id}** — ${task.label ?? ''}`]
  if (task.worker) lines.push(`- worker：\`${task.worker}\``)
  if (task.directory) lines.push(`- 目录：\`${task.directory}\``)
  if (task.branch) lines.push(`- 分支：\`${task.branch}\``)
  if (task.url) lines.push(`- [打开任务](${task.url})`)
  return lines.join('\n')
}
const uuidOf=(value:string)=>{const h=key(value);return `${h.slice(0,8)}-${h.slice(8,12)}-4${h.slice(13,16)}-a${h.slice(17,20)}-${h.slice(20)}`}
/** 已加载和后续普通会话获得同样工具，卸载时释放全部注册。 */
export function installTaskTools(ctx: Context, tasks: Tasks, masterId: string): ()=>void {
  const registered=new Map<Agent,(()=>void)[]>()
  const install=(agent:Agent)=>{
    // Worker 会话与子 agent 不挂任务工具：它们已经在自己那张工单里干活。
    if(registered.has(agent) || ticketOfSession(agent.id) || agent.session.header.origin==='subagent') return
    // 助理会话（master）可以直接建任务并选择开始，普通会话只能先存草稿；
    // 建任务的任务记录与派发仍由 Tasks/Engine 做，不复制第二套路径。
    const agentIsMaster = agent.id === masterId
    const disposers:(()=>void)[]=[];registered.set(agent,disposers)
    const add=<S extends z.ZodType>(name:string,description:string,schema:S,execute:(args:z.infer<S>,callId:string)=>Promise<unknown>)=>{
      disposers.push(agent.ctx.tools.register({name,description,parameters:jsonSchema(schema),
        output:{schema:{type:'object',additionalProperties:true},render:(_args,value)=>[{type:'text',text:renderTask(value)}]},
        execute:(args,execution)=>execute(schema.parse(args),execution.callId)}))
    }
    add('superagent_task_create',agentIsMaster
      ? 'Save a task to the task board. Set start to true to dispatch it to a worker immediately; when the owner only wants it remembered, leave start false. Use only the request the user actually made. Return the task id. attachmentNames selects files/images by name from the most recent user message.'
      : 'Save a task to the task board as a draft; does not start execution. Use only the request the user wants saved. Return the task id. attachmentNames selects files/images by name from the most recent user message.',
      z.object({title:z.string().min(1).max(200),description:z.string().min(1).max(100000),directory:z.string().optional(),
        strategy:z.enum(['auto','shared','worktree']).default('auto'),attachmentNames:z.array(z.string()).default([]),
        start:z.boolean().default(false)}).strict(),async(args,callId)=>{
        if(args.start && !agentIsMaster) throw new Error('Only the assistant Session can start a task from task creation')
        const assets:string[]=[]
        const message=agent.session.snapshotEvents().filter(event=>event.type==='user/message' && event.data.source.kind==='user').at(-1)
        if(args.attachmentNames.length) {
          const content=message?.type==='user/message' ? message.data.content : []
          for(const name of args.attachmentNames) {
            const matches=content.filter(part=>(part.type==='file' || part.type==='image') && part.attachment.name===name)
            if(matches.length!==1) throw new Error(`Attachment name must identify one file in the current user message: ${name}`)
            const part=matches[0]!, id=randomUUID()
            if(part.type==='image') tasks.saveAsset({id,kind:'image',ref:part.attachment})
            else if(part.type==='file') tasks.saveAsset({id,kind:'file',ref:part.attachment})
            assets.push(id)
          }
        }
        const task=await tasks.create({requestId:uuidOf(`${agent.id}:${callId}`),title:args.title,description:args.description,
          directory:args.directory ?? agent.session.header.cwd ?? tasks.stateDirectory(),strategy:args.strategy,assets},agent.id)
        if(!args.start) return {task_id:task.id,title:task.title,bucket:task.bucket,label:task.label,directory:task.directory,url:`#superagent/tasks/${task.id}`}
        const prepared=task.sessionId ? task : await tasks.prepare(task.id,{requestId:uuidOf(`${agent.id}:${callId}:prepare`),revision:task.revision})
        await tasks.start(prepared.id,{requestId:uuidOf(`${agent.id}:${callId}:start`),revision:prepared.revision})
        const started=tasks.detail(task.id)
        return {task_id:started.id,title:started.title,bucket:started.bucket,label:started.label,directory:started.execution?.directory ?? started.directory,url:`#superagent/tasks/${started.id}`}
      })
    add('superagent_task_plan_meals','Save and start a task that drafts next week\'s meal plan. Use when the owner asks to plan meals, or on a weekly reminder. The worker reads the meals tools and returns a draft; the owner confirms it on the meals page before it becomes the real plan.',
      z.object({week:z.string().optional(),notes:z.string().optional(),start:z.boolean().default(true)}).strict(),async(args,callId)=>{
        const week=args.week ?? weekOf(localDate())
        const title=`规划 ${week} 这周的备餐`
        const description=['用 meals_read 读取这一周的饮食数据与身体档案，用 meals_draft_start 开草稿、meals_draft_save 写入草稿，',
          '结合偏好与配额为这一周生成一份待确认的餐单。不要直接改正式餐单、采购或库存。',
          '要求：每餐给出份数与每份食材用量；protein、脂肪按配额估算；集中备餐的清洗切配与烹饪顺序写进 prepSteps；',
          '不要修改正式餐单、采购清单或库存，只提交草稿，等我在饮食页确认。',
          args.notes ? `补充说明：${args.notes}` : ''].filter(Boolean).join('\n')
        // 饮食任务用的是数据目录本身：它读写的是饮食工具，不需要独立的代码工作区。
        const task=await tasks.create({requestId:uuidOf(`${agent.id}:${callId}`),title,description,
          directory:mealsDirectory(tasks),strategy:'shared',assets:[]},agent.id)
        if(!args.start) return {task_id:task.id,week,title,bucket:task.bucket,label:task.label}
        const prepared=await tasks.start(task.id,{requestId:uuidOf(`${agent.id}:${callId}:start`),revision:task.revision})
        return {task_id:prepared.id,week,title:prepared.title,bucket:prepared.bucket,label:prepared.label,url:`#superagent/tasks/${prepared.id}`}
      })
    add('superagent_task_list','Find tasks on this DSH instance task board. Does not start or change tasks.',
      z.object({q:z.string().optional(),offset:z.number().int().nonnegative().default(0)}).strict(),async(args)=>tasks.list(args))
    add('superagent_task_get','Read one task, its current result, question, execution directory and recent activity.',
      z.object({id:z.string(),offset:z.number().int().nonnegative().default(0)}).strict(),async(args)=>tasks.detail(args.id,args.offset))
    add('superagent_task_start','Start a saved task: prepare its directory and Session if needed, then hand it to a worker. Use when the owner says to do a task already on the board (「做这个」「开始吧」). It does not create a task; save one first with superagent_task_create.',
      z.object({id:z.string()}).strict(),async(args,callId)=>{
        const task=tasks.detail(args.id)
        // 幂等：同一个调用重复触发不会重复派工，服务端按 requestId 去重。
        const requestId=uuidOf(`${agent.id}:${callId}`)
        const prepared=task.sessionId ? task : await tasks.prepare(task.id,{requestId,revision:task.revision})
        await tasks.start(prepared.id,{requestId:uuidOf(`${agent.id}:${callId}:start`),revision:prepared.revision})
        const started=tasks.detail(args.id)
        return {task_id:started.id,title:started.title,bucket:started.bucket,label:started.label,
          directory:started.execution?.directory ?? started.directory,
          branch:started.execution?.branch ?? '',
          worker:started.sessionId ?? '',
          ...(started.sessionId?{session_id:started.sessionId}:{}),url:`#superagent/tasks/${started.id}`}
      })
  }
  const created=ctx.on('agent/created',({agent})=>{install(agent)})
  const disposed=ctx.on('agent/disposed',({agent})=>{registered.get(agent)?.forEach(dispose=>dispose());registered.delete(agent)})
  for(const agent of ctx.agents.list()) install(agent)
  return ()=>{created();disposed();for(const disposers of registered.values()) disposers.reverse().forEach(dispose=>dispose());registered.clear()}
}
