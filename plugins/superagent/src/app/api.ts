/** Type-only management API contract between the web panel and host routes, imported by the panel without bundling host code. */
import type { ModelCatalog } from '@deepseek-ai/dsh-api-session-controller/types'
import type { PromptConfig, Prompts } from './prompts.ts'
import type { PromptsView, StateView, TicketPageView } from './http.ts'
import type { HistoryView } from './settings-history.ts'
import type { OverviewView } from './views/overview.ts'
import type { SettingsView } from './views/settings.ts'
import type { SourceStatusView } from './views/sources.ts'
import type { DecisionListView, SearchView, ThreadDetailView, ThreadListView } from './views/threads.ts'
import type { TicketListView } from './views/tickets.ts'
import type { ResearchDetail, ResearchRow } from './research/model.ts'
import type { ItemStatus, ItemsView, PluginView, Registry, RunsView,
  UpstreamRun, UpstreamSnapshot } from './upstream/model.ts'

export const TICKET_FILTERS = ['open', 'person', 'working', 'idle', 'ended'] as const
export const THREAD_FILTERS = ['subscribed', 'evaluating', 'recent', 'all'] as const
export type TicketFilter = typeof TICKET_FILTERS[number]
export type ThreadFilter = typeof THREAD_FILTERS[number]
interface Paged { offset?: number; limit?: number }
/** Whether a context update was already injected into the main Session or is still pending delivery. */
type Delivery = 'injected' | 'pending'

export interface Api {
  'GET state': { response: StateView }
  'GET overview': { response: OverviewView }
  'GET search': { query: { q: string }; response: SearchView }
  'GET sources': { response: SourceStatusView[] }
  'GET settings': { response: SettingsView }
  'POST sources/:id/labels': { response: { added: string[] } }
  'GET threads': { query?: Paged & { filter?: ThreadFilter }; response: ThreadListView }
  'GET threads/:key': { query?: { limit?: number; before?: string; around?: string }; response: ThreadDetailView }
  'POST threads/:key/unsubscribe': { response: { removed: boolean; thread: string; context_delivery: Delivery } }
  'POST triggers/:id/requeue': { response: { queued: boolean } }
  'GET decisions': { query?: Paged & { kind?: string; window?: '24h' }; response: DecisionListView }
  'POST decisions/:id/dismiss': { response: { dismissed: true } }
  'GET tickets': { query?: Paged & { state?: TicketFilter }; response: TicketListView }
  'GET tickets/:id': { response: TicketPageView }
  'POST tickets/:id/retry': { response: { retried: true } }
  'POST tickets/:id/stop': { response: { stopped: true } }
  'POST executor/pause': { body: { paused: boolean }; response: { paused: boolean } }
  'PUT settings/:block': { body: { value: unknown; revision: number }; response: { revision: number; restarting: boolean } }
  'GET policy/history': { response: HistoryView }
  'POST policy-sync/:id': { response: { policy: unknown } }
  'POST setup/check': { response: { restarting: true } }
  'GET models': { response: ModelCatalog }
  'GET prompts': { query?: { revision?: number; offset?: number }; response: PromptsView }
  'PUT prompts': { body: { config: PromptConfig; baseRevision: number }; response: { revision: number; context_delivery: Delivery } }
  'POST prompts/preview': { body: PromptConfig; response: ReturnType<Prompts['preview']> }
  // 深度研究：列表、详情、创建、取消、删除。
  'GET research': { response: ResearchRow[] }
  'GET research/:id': { response: ResearchDetail }
  'POST research': { body: { topic: string }; response: ResearchRow }
  'POST research/:id/cancel': { response: { cancelled: boolean } }
  'DELETE research/:id': { response: { removed: boolean } }
  // 上游同步：只读观察、人工标记、草稿吸收任务。不写插件目录。
  'GET upstream/snapshot': { response: UpstreamSnapshot }
  'GET upstream/items': { query?: { pluginId?: string; sourceId?: string; status?: ItemStatus | 'all'; q?: string; limit?: number; offset?: number }; response: ItemsView }
  'GET upstream/runs': { query?: { pluginId?: string; sourceId?: string; limit?: number; offset?: number }; response: RunsView }
  'POST upstream/scan': { body: { pluginId: string; sourceId?: string }; response: UpstreamRun[] }
  'POST upstream/items/mark': { body: { ids: string[]; status: ItemStatus }; response: { updated: number } }
  'PUT upstream/config': { body: { pluginId: string; upstreams?: { id?: string; label?: string; url?: string; branch?: string; subdir?: string; baselineSha?: string; protectedPaths?: string[] }[]; [key: string]: unknown }; response: { plugin: PluginView } }
  'POST upstream/match-baseline': { body: { pluginId: string; sourceId?: string }; response: { baselineSha: string; score: number; scanned: number; atHead: boolean } }
  'POST upstream/absorb': { body: { ids: string[]; requestId: string; copyOnly?: boolean }; response: { taskId?: string; prompt: string; dirty: boolean; warning: string } }
  'GET upstream/registry': { response: Registry }
  'PUT upstream/registry': { body: Registry; response: { plugins: number } }
}
type Path<K> = K extends `${string} ${infer P}` ? P : never
type Params<P> = P extends `${string}:${infer Name}/${infer Rest}` ? Record<Name, string> & Params<Rest>
  : P extends `${string}:${infer Name}` ? Record<Name, string> : unknown
export type RouteParams<K extends keyof Api> = Params<Path<K>>
export type ApiRequest<K extends keyof Api> = RouteParams<K> & Omit<Api[K], 'response'>
export type ApiResponse<K extends keyof Api> = Api[K]['response']
