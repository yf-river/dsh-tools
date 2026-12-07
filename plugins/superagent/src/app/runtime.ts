import { Tasks } from './tasks.ts'
import { SuperagentApi } from './task-api.ts'
import { installTaskTools, taskContent, taskAssetsContent } from './task-tools.ts'
import { prepareExecutionDirectory } from '../executor/local-directory.ts'
import { localKind } from '../sources/local.ts'
import { Meals } from './meals/store.ts'
import { installMealsTools } from './meals/tools.ts'
import { Health as HealthStore } from './health/store.ts'
/** Application composition root and lifecycle manager for dsh-superagent. */
import { Service, type Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-api-session-controller'
import type {} from '@deepseek-ai/dsh-session-persistence'
import type {} from '@deepseek-ai/dsh-workspace'
import type {} from '@deepseek-ai/dsh-permission-presets'
import type {} from '@deepseek-ai/dsh-system-prompt'
import type {} from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-skill'
import type {} from '@deepseek-ai/dsh-subprocess'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { lockSync } from 'proper-lockfile'
import { Engine, key, reasonText, type EngineForSettings, type ReceiveResult, type Ticket, type Trigger } from '../core/index.ts'
import { allowedSender, settingsPolicy } from '../policy.ts'
import { SourceRegistry } from '../sources/registry.ts'
import { Commands } from '../infra/commands.ts'
import type { Deployment, Machine } from '../deployment.ts'
import { environmentOf, ticketEnvironment, type Variable } from './execution-environment.ts'
import type { SetupProblem } from '../setup.ts'
import { DshExecutor, sourceTrigger, triggerMessage, workerSessionId } from '../executor/dsh.ts'
import { ticketCard } from './cards.ts'
import { MasterAssessor } from './assessment.ts'
import { KV } from '../kv.ts'
import { Store } from './store.ts'
import { evalsHealth } from './views/overview.ts'
import { TextCache } from './cache.ts'
import { Effects } from './effects.ts'
import { Prompts } from './prompts.ts'
import { ResearchStore } from './research/model.ts'
import { ResearchRunner, type ResearchProgressEvent } from './research/runner.ts'
import { UpstreamStore } from './upstream/store.ts'
import { UpstreamService } from './upstream/service.ts'
import { createGitRunner, type GitRunner } from './upstream/scanner.ts'
import { registerHttp, type HttpHost } from './http.ts'
import { candidateCard, repliedTo, sourceLink, type LinkHost } from './links.ts'
import { eventNotice, followupNotice } from './notices.ts'
import { HealthBoard } from '../infra/health.ts'
import { Passes } from './passes.ts'
import { Setup } from './setup.ts'
import { health, type Health, type SourceContext, type SourceHost } from '../sources/host.ts'
import { Sessions } from './sessions.ts'
import { Settings } from './settings.ts'
import { sourceContextOf, type SourceContextDeps } from './source-context.ts'
import type { ResourceHost } from './resources.ts'
import { mainTools, type MainToolsHost } from './tools/main.ts'
import { executorTools, type ExecutorToolsHost } from './tools/executor.ts'

// Source plugins interact with dsh-superagent exclusively through the `SourceHost` service interface.
declare module '@deepseek-ai/cordis' { interface Context { orchestrator: SourceHost } }
const now = (): string => new Date().toISOString()

/**
 * Composition root of dsh-superagent that connects `Store`, `Setup`, `Engine`, `SourceRegistry`, `Effects`, `Passes`, `Sessions`, `Settings`, `Prompts`, `DshExecutor`, and `MasterAssessor`.
 * Exposes the `SourceHost` service on the Cordis context for source plugins and coordinates startup, setup checks, HTTP route registration, and graceful shutdown.
 * Locks the state directory before opening SQLite so concurrent processes cannot corrupt or double-migrate state.
 */
export class Runtime extends Service implements SourceHost {
  readonly tasks: Tasks
  readonly store: Store
  readonly setup: Setup
  readonly prompts: Prompts
  readonly effects: Effects
  readonly sources: SourceRegistry
  readonly commands: Commands
  readonly sessions: Sessions
  readonly settings: Settings
  readonly executor: DshExecutor
  /** 饮食状态入口；HTTP 路由与模型工具共用同一个实例。 */
  get meals(): Meals { return this.mealsStore ??= new Meals(this.store) }
  private mealsStore?: Meals
  /** 身体数据入口；页面与将来的模型工具共用一个实例。 */
  get bodyData(): HealthStore { return this.healthStore ??= new HealthStore(this.store) }
  private healthStore?: HealthStore
  readonly assessor: MasterAssessor
  readonly engine: Engine
  readonly passes: Passes
  readonly ready: Promise<void>
  private readonly board = new HealthBoard()
  private readonly runtimeHealth = this.board.claim('runtime', { state: 'starting', detail: '' })
  readonly masterId: string
  private readonly sourceLinks = new TextCache(200_000)
  private readonly stopped = new AbortController()
  private readonly disposers: (() => void)[] = []
  private releaseLock?: () => Promise<void>
  private closingFlag = false
  private stopping?: Promise<void>
  private readonly sourceDeps: SourceContextDeps
  private readonly toolHost: MainToolsHost & ExecutorToolsHost
  /** Non-zero while a main-Session tool is executing an Engine command, suppressing self-triggered domain event notices. */
  private quiet = 0
  constructor(ctx: Context, readonly machine: Machine, restart: () => void) {
    super(ctx, 'orchestrator')
    const runtime = this
    // Lock the state directory before opening the database so another process cannot migrate or write concurrently.
    mkdirSync(machine.stateDir, { recursive: true, mode: 0o700 })
    const compromised = (error: Error) => { this.runtimeHealth.set({ state: 'error', detail: error.message }); this.stopped.abort() }
    const release = lockSync(machine.stateDir, { stale: 30_000, onCompromised: compromised })
    this.releaseLock = async () => { release() }
    let opened: Store | undefined
    try {
      const report = (error: unknown) => { ctx.logger.warn('dsh-superagent: %s', String(error)) }
      const store = opened = this.store = new Store(join(machine.stateDir, 'orchestrator.sqlite'), report)
      const setup = this.setup = new Setup({ context: ctx, machine, lifetime: this.lifetime, restart })
      const deployed = () => setup.configured()
        ? environmentOf({ deployment: setup.deployment, sources: this.sources, settings: store.settings() }) : undefined
      const prompts = this.prompts = new Prompts(store, () => machine.promptMaxChars.get(), deployed, () => true)
      const savedRouter = store.get(KV.runtime.masterId)
      const masterId = this.masterId = savedRouter && savedRouter !== store.get<string>('master-id') ? savedRouter : `local-router-${key(machine.stateDir)}`
      store.set(KV.runtime.masterId, masterId)
      const commands = this.commands = new Commands(() => setup.deployment, setup.commandEnvironment, this.lifetime)
      const board = this.board
      const effects = this.effects = new Effects(store, board)
      const sources = this.sources = new SourceRegistry(() => store.settings(), board, kind => {
        // Sync source member lists once startup completes when a source plugin loads dynamically.
        if (kind.policy?.sync) void this.ready?.then(() => this.settings.syncable().includes(kind.kind) ? this.settings.sync(kind.kind) : undefined)
          .catch(() => { /* sync() records its failure in health. */ })
        return () => {}
      })
      const links: LinkHost = { store, links: this.sourceLinks, commands, sources, lifetime: this.lifetime }
      const link = (trigger: Trigger, signal?: AbortSignal) => sourceLink(links, trigger, signal)
      const environment = (ticket: Ticket) => this.ticketEnvironment(ticket)
      const resources: ResourceHost = { store, pages: new TextCache(4_000_000), prompts, commands, masterId, context: ctx,
        promptVersion: id => this.sessions.promptVersion(id), mayRead: (id, revision) => this.sessions.mayRead(id, revision),
         sourceLink: link }
      const sessions = this.sessions = new Sessions({ context: ctx, store, prompts, effects, health: board.claim('models'), masterId,
        lifetime: this.lifetime, localMode: () => true,
        closing: () => this.closing(), environment,
        tools: (agent, ticket) => ticket ? executorTools(this.toolHost, ticket) : mainTools(this.toolHost, agent) })
      const policyChanged: EngineForSettings['policyChanged'] = (from, to, effects) => { this.engine.policyChanged(from, to, effects) }
      this.settings = new Settings({ store, sources, engine: { policyChanged }, health: board, context: ctx, lifetime: this.lifetime, sessions,
        sourceHost: this, setup, requestPass: () => { this.passes.request() } })
      this.executor = new DshExecutor({ context: ctx, get engine() { return runtime.engine }, store, effects, health: board.claim('worker'), machine,
        lifetime: this.lifetime, sessions, closing: () => this.closing(), paused: () => this.paused(), environment, sourceLink: link,
        repliedTo: trigger => repliedTo({ store, sources }, trigger), content: trigger => taskContent(this.tasks,trigger) })
      this.assessor = new MasterAssessor({ get engine() { return runtime.engine }, commands, get deployment() { return setup.deployment }, effects,
        settings: () => store.settings(), paused: () => this.paused(), threadContext: trigger => sources.threadContext(trigger),
        deliver: (id, text) => sessions.prompt(masterId, id, text, 'steer'), candidateCard: candidate => candidateCard(links, candidate) })
      const { assessor, executor } = this
      const policy = () => settingsPolicy(store.settings(), sources)
      const engine = this.engine = new Engine({ repo: store, scope: sources, policy, assessor, executor,
        prepareTicket: (ticket, outcome) => store.triggers.get(ticket.origin.triggerId)?.source === 'local' ? this.tasks.assign(ticket,outcome) : executor.prepare(ticket, outcome), emit: event => {
          if (event.type === 'assignment.reported') this.tasks.recordReport(event.data.ticketId)
          // Notify the main Session only about domain events it did not initiate itself.
          const notice = this.quiet ? undefined : eventNotice(event, id => store.tickets.get(id))
          if (notice) sessions.notify(...notice)
          // A person's message that reached an open ticket is the ticket's; the main Session hears of it in the same transaction,
          // and of one for an ended ticket once it resumes, unless it routed the message there itself.
          const followed = !this.quiet && (event.type === 'trigger.received' || event.type === 'ticket.resumed' || event.type === 'trigger.followup')
          const followup = followed ? followupNotice(store, sources, event.data.triggerId) : undefined
          if (followup) sessions.relay(followup.id, followup.text)

        } })
      // Update the `evals` health entry on every pass if an evaluation failed as unavailable within the last hour.
      const evals = board.claim('evals', { state: 'ready', detail: 'No unavailable Eval in the last hour' })
      const evaluateDue = () => { engine.evaluateDue(); evals.set(evalsHealth(store)) }
      const passes = this.passes = new Passes({ engine: { receive: trigger => engine.receive(trigger), evaluateDue }, effects,
        health: this.runtimeHealth, lifetime: this.lifetime, configured: () => setup.configured(), closing: () => this.closing() })
      this.sourceDeps = { store, engine, commands, sources, get ready() { return runtime.ready },
        get deployment() { return setup.deployment }, configured: () => setup.configured(),
        get setupProblem() { return setup.problem }, receive: trigger => passes.receive(trigger) }
      this.toolHost = { get tasks() { return runtime.tasks }, context: ctx, engine, store, prompts, sessions, settings: this.settings, assessor, resources,
        requestPass: () => { passes.request() },
        quietly: run => { this.quiet++; try { return run() } finally { this.quiet-- } } }
      this.tasks = new Tasks({store,engine,stateDir:machine.stateDir,routerSessionId:masterId,requestPass:()=>passes.request(),
        background:ticketId=>this.executor?.inBackground(ticketId) ?? false,
        slots:()=>this.executor?.snapshot() ?? {max:0,used:0,running:[],background:[],queued:[]},
        requestPreparation:task=>sessions.relay(`task-prepare:${task.id}:${task.preparation!.generation}`, JSON.stringify({kind:'prepare_task_directory',
          task_id:task.id,generation:task.preparation!.generation,title:task.title,description:task.description,project_directory:task.directory,strategy:task.strategy,
          instruction:'Call orchestrator_prepare_task with this task_id and generation. Choose shared for reading, environment operations and non-Git tasks; worktree for Git code changes. Respect an explicit strategy. Prepare only: do NOT call orchestrator_route, run task commands, or start a Worker.'})),
        prepareDirectory:(execution,save,current)=>prepareExecutionDirectory(execution,{context:ctx,lifetime:this.lifetime},save,current),
        ensureSession:async(id,directory,title)=>{await sessions.ensure(id,directory,title,'task'); const task=this.tasks.detail(id.slice(5)); await sessions.prompt(id,`task-request:${task.id}:${key(task.title,task.description,...task.assets)}`,`${task.title}\n\n${task.description}`,{inject:'任务需求',fullMessage:true},undefined,undefined,taskAssetsContent(this.tasks,task.assets))},
        retryRouting:(trigger,requestId)=>sessions.relay(`retry-routing:${requestId}`,JSON.stringify({kind:'candidate',trigger_id:trigger.id,
          text:trigger.text,local_task:{id:trigger.meta.taskId,project_directory:trigger.meta.directory,strategy:trigger.meta.strategy},
          instruction:'The owner explicitly retries this local task. Accept it once using orchestrator_route; respect its recorded directory strategy.'}))})
      this.disposers.push(ctx.on('session/event',(session,event)=>{
        if(session.id===masterId && event.type==='turn/end' && event.data.reason.kind==='error') this.tasks.routingFailed(event.data.reason.error.message)
      }))
      this.disposers.push(sources.register(localKind()))
      this.ready = this.initialize()
    } catch (error) {
      // Release the database and state lock if initialization fails so an in-process restart can reacquire them.
      try { opened?.close() } finally { release() }
      throw error
    }
  }
  get health(): Readonly<Record<string, Health>> { return this.board.all }
  /** Aborted when dsh-superagent stops or loses its state directory lock, cancelling running reads and subprocesses. */
  get lifetime(): AbortSignal { return this.stopped.signal }
  context(kind: { kind: string; health: readonly string[] }): SourceContext { return sourceContextOf(this.sourceDeps, kind) }
  /** Resolved deployment; throws while waiting for setup (`!configured()`). */
  get deployment(): Deployment { return this.setup.deployment }
  configured(): boolean { return this.setup.configured() }
  get setupProblem(): SetupProblem | undefined { return this.setup.problem }
  ticketEnvironment(ticket: Ticket): Variable[] {
    const trigger = sourceTrigger(this, ticket)
    const { setup: { deployment }, sources } = this
    return ticketEnvironment({ deployment, sources, settings: this.store.settings(), ticket, ...trigger ? { trigger } : {} })
  }
  checkSetup(): void { this.setup.check() }
  receive(trigger: Trigger): ReceiveResult { return this.passes.receive(trigger) }
  idle(): Promise<void> { return this.passes.idle() }
  pump(): Promise<void> { return this.passes.pump() }
  private closing(): boolean { return this.closingFlag }
  /** Hold evaluation and dispatch while paused or awaiting setup; sources still record incoming triggers. */
  private paused(): boolean { return !this.setup.configured() || this.store.settings().paused }
  private async initialize(): Promise<void> {
    // Register management HTTP routes before setup completes so operators can fix setup problems in the UI.
    this.disposers.push(registerHttp(this.ctx, this.httpHost()))
    new SuperagentApi(this.ctx,this.tasks,this.httpHost(),this.meals,this.bodyData)
    if (!await this.setup.run(this.store.settings())) {
      this.runtimeHealth.set({ ...health('paused', 'setupPending'), at: now() })
      return
    }
    const defaultPermission = (agent: Agent) => {
      if (agent.session.header.origin === 'subagent' || this.store.get(KV.runtime.permissionDefaulted(agent.id))) return
      if (!agent.session.snapshotEvents().some(event => event.type === 'turn/start')) {
        this.ctx.permissionPresets.set(agent.session, 'danger-full-access')
        this.store.set(KV.runtime.permissionDefaulted(agent.id), true)
      }
    }
    this.disposers.push(this.ctx.on('agent/created', ({agent}) => { defaultPermission(agent) }))
    for (const agent of this.ctx.agents.list()) defaultPermission(agent)
    this.sessions.install()
    this.executor.install()
    this.disposers.push(installTaskTools(this.ctx,this.tasks,this.masterId))
    // 饮食工具与任务工具同样装到普通会话，但饮食只在需要时读写，不占槽位。
    this.disposers.push(installMealsTools(this.ctx,this.meals,this.masterId))
    await this.sessions.ensure(this.masterId, this.machine.stateDir, 'dsh-superagent orchestrator', 'orchestrator')
    for (const id of this.settings.syncable()) await this.settings.sync(id).catch(() => { /* sync() records its failure in health. */ })
    // If stop() was called while awaiting setup, session creation, or policy sync, do not start background loops.
    if (this.closing()) return
    this.tasks.resumePreparation()
    this.executor.resume()
    this.passes.start()
    this.effects.start()
    this.runtimeHealth.set({ state: 'ready', detail: 'Orchestrator is ready', at: now() })
  }
  /** 深度研究：文件存储与任务执行器。惰性创建，用户不开这个 tab 就不建目录。 */
  private researchStore?: ResearchStore
  private researchRunner?: ResearchRunner

  /** @returns 研究存储（首次调用时创建目录）。 */
  private research(): ResearchRunner {
    if (this.researchRunner !== undefined) return this.researchRunner
    const store = this.researchStore = new ResearchStore(join(this.machine.stateDir, 'research'))
    this.researchRunner = new ResearchRunner(store, {
      run: async (input, seams) => {
        // 两个引擎都在同一个包里，都用运行期解析（该包由 profile 安装，本仓库
        // 的 node_modules 里没有）：
        // - `deep`：两层 supervisor/researcher 结构，模型自己判断何时停止，
        //   搜索量可到数百次；
        // - `research`：gpt-researcher 的固定预算展开，作为 deep 不可用时的兜底。
        const settings = this.store.settings().research
        const route = settings.model === null
          ? {}
          : { provider: settings.model.provider, model: settings.model.model }
        const web = (this.ctx as unknown as { web?: unknown }).web

        if (settings.engine === 'deep') {
          const engine = await import('@yf-river/dsh-gpt-research/deep' as string) as {
            runDeep: (input: {
              topic: string
              config?: Record<string, unknown>
              llm: unknown
              web: unknown
              route?: Record<string, unknown>
              onProgress?: (event: ResearchProgressEvent) => void
              signal?: AbortSignal
            }) => Promise<{ ok: boolean; report: string; clarified: boolean; question: string }>
          }
          const result = await engine.runDeep({
            topic: input.topic,
            config: {
              allow_clarification: false,
              max_concurrent_research_units: settings.maxConcurrentResearchUnits,
              max_researcher_iterations: settings.maxResearcherIterations,
              max_react_tool_calls: settings.maxReactToolCalls,
              language: 'chinese',
            },
            llm: this.ctx.llm,
            web,
            route,
            onProgress: seams.onProgress,
            signal: seams.signal,
          })
          return {
            ok: result.ok,
            report: result.ok ? result.report : (result.question || result.report || '深度研究未产出报告'),
          }
        }

        const pipeline = await import('@yf-river/dsh-gpt-research/research' as string) as {
          runResearch: (input: { topic: string; breadth: number; depth: number }, config: unknown, seams: {
            web: unknown; llm: unknown; env: NodeJS.ProcessEnv
            signal: AbortSignal; onProgress: (event: ResearchProgressEvent) => void
          }) => Promise<{ ok: boolean; report: string }>
        }
        const configModule = await import('@yf-river/dsh-gpt-research/config' as string) as {
          resolveConfig: (input: Record<string, unknown>) => unknown
        }
        const seamModule = await import('@yf-river/dsh-gpt-research/seam' as string) as {
          createLlmSeam: (llm: unknown, route: Record<string, unknown>) => unknown
        }
        const { runResearch } = pipeline
        const { resolveConfig } = configModule
        // 模型路由必须写进传给 `runResearch` 的配置里，不能只给 seam：插件会用
        // 这份配置生成 `SMART_LLM`/`FAST_LLM` 等环境值，再由它自己的
        // `buildProviderKwargs` 决定 provider；seam 上那份 route 会被覆盖。
        const researchConfig = resolveConfig({
          language: 'chinese',
          breadth: settings.breadth,
          depth: settings.depth,
          ...route,
        })
        const llm = seamModule.createLlmSeam(this.ctx.llm, {})
        return runResearch(input, researchConfig, {
          web,
          llm,
          env: process.env,
          signal: seams.signal,
          onProgress: seams.onProgress,
        })
      },
    })
    return this.researchRunner
  }

  /** 上游同步：台账与裸镜像都在 stateDir 下，用户不开这个页就不建目录。 */
  private upstreamService?: UpstreamService
  private upstream(): UpstreamService {
    if (this.upstreamService !== undefined) return this.upstreamService
    const store = new UpstreamStore(join(this.machine.stateDir, 'upstream'))
    // 超时与批量是 volatile 配置，每次调用都读当前值；git 执行器本身无状态。
    const git: GitRunner = (args, cwd) => createGitRunner(this.machine.upstreamGitTimeoutMs.get())(args, cwd)
    this.upstreamService = new UpstreamService(store, {
      repoRoot: this.machine.upstreamRepoRoot,
      batchSize: () => this.machine.upstreamBatchSize.get(),
      scanMinutes: () => this.machine.upstreamScanMinutes.get(),
      taskBucket: id => {
        try { return this.tasks.detail(id).bucket }
        catch { return null }
      },
      git,
      createTask: async input => ({ id: (await this.tasks.create(input)).id }),
    })
    this.upstreamService.startSchedule(this.stopped.signal)
    return this.upstreamService
  }

  private httpHost(): HttpHost {
    const runtime = this
    const { store, sources, prompts, sessions, settings, engine, executor, health, machine, masterId, sourceLinks, setup, passes } = this
    return { store, sources, prompts, sessions, settings, engine, executor, health, machine, masterId, sourceLinks,
      research: {
        list: () => runtime.research().store().list(),
        report: id => runtime.research().store().readReport(id),
        start: async topic => {
          const meta = await runtime.research().start(topic)
          return { ...meta, elapsedMs: 0 }
        },
        cancel: id => runtime.research().cancel(id),
        remove: async id => { await runtime.research().store().remove(id); return true },
      },
      upstream: {
        snapshot: () => runtime.upstream().snapshot(),
        items: query => runtime.upstream().items(query),
        runs: query => runtime.upstream().runs(query),
        scan: (pluginId, sourceId) => runtime.upstream().scan(pluginId, sourceId),
        reconcile: () => runtime.upstream().reconcile(),
        mark: body => runtime.upstream().mark(body),
        updateConfig: body => runtime.upstream().updateConfig(body),
        matchBaseline: (pluginId, sourceId) => runtime.upstream().matchBaseline(pluginId, sourceId),
        absorb: body => runtime.upstream().absorb(body),
        exportRegistry: () => runtime.upstream().exportRegistry(),
        importRegistry: body => runtime.upstream().importRegistry(body),
      },
      get ready() { return runtime.ready }, get deployment() { return setup.deployment },
      get setupProblem() { return setup.problem },
      configured: () => setup.configured(), ticketEnvironment: ticket => runtime.ticketEnvironment(ticket),
      checkSetup: () => { setup.check() }, requestPass: () => { passes.request() }, models: () => this.ctx.sessionController.modelCatalog() }
  }
  /** Idempotent stop; concurrent or repeated calls share the same shutdown promise. */
  stop(): Promise<void> { return this.stopping ??= this.shutdown() }
  private async shutdown(): Promise<void> {
    this.closingFlag = true; const passes = this.passes.stop(); this.stopped.abort()
    try {
      this.assessor.stop()
      const ids = [this.masterId, ...this.store.tickets.list().map(ticket => workerSessionId(ticket))]
      const agents = ids.map(id => this.ctx.agents.get(id as SessionId)).filter((agent): agent is Agent => agent !== undefined)
      for (const agent of agents) agent.cancel({ kind: 'user' }, { keepInbox: true })
      await Promise.allSettled([passes, this.effects.drain(), ...agents.map(agent => agent.whenIdle())])
      // The workers' jobs and subagents stop too: their ends would start worker turns without the tool limits released below.
      await this.executor.shutdown()
      this.executor.dispose()
      this.sessions.dispose()
      for (const dispose of this.disposers.reverse()) dispose()
      await this.ctx.sessionPersistence.flush()
    } finally {
      // Close the database before releasing the directory lock so another process cannot open the database mid-write; a compromised lock may already be released.
      try { this.store.close() } finally {
        const unreleased = (error: unknown) => { this.ctx.logger.warn('dsh-superagent could not release its state directory lock: %s',
          String(error)) }
        await this.releaseLock?.().catch(unreleased)
      }
    }
  }
}
