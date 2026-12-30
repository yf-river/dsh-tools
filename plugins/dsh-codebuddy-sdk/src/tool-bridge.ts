import { createHash } from 'node:crypto'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import type { ToolSchema } from '@deepseek-ai/dsh-llm'

// Some gateways spell the namespace separator as `::`; strip only the exact local server name.
const CUSTOM_TOOL_SERVERS = ['mcp__custom_tools::', 'mcp__custom_flow_tools::', 'mcp__custom_tools__', 'mcp__custom_tools_', 'mcp__custom_flow_tools__', 'mcp__custom_flow_tools_']
/** 别名长度上限；`mcp__<server>__` 前缀由 SDK 另加，故这里的余量按裸工具名计算。 */
const ALIAS_MAX = 45
function normalizeToolName(name: string): string {
  return name.replace(/[^a-zA-Z0-9_]/g, '_')
}
function hashAlias(name: string): string {
  return `${normalizeToolName(name).slice(0, ALIAS_MAX)}_${createHash('sha256').update(name).digest('hex').slice(0, 16)}`
}
/**
 * 计算每个工具的稳定别名。
 *
 * 模型按名字逐字输出，短名比长名更不容易写错，因此默认只把非法字符换成下划线；
 * 仅当归一化后会与别的工具撞名时，才退回到「截断 + 哈希」的长别名。结果只取决于
 * 工具集合，对同一组工具是稳定的，声明与历史因此总能得到同一个名字。
 *
 * @param names - 本次请求可用的 DSH 工具名。
 * @returns 原名到别名的映射。
 */
export function codeBuddyToolAliases(names: readonly string[]): Map<string, string> {
  const normalized = new Map<string, string[]>()
  for (const name of names) {
    const key = normalizeToolName(name)
    const bucket = normalized.get(key)
    if (bucket === undefined) normalized.set(key, [name])
    else bucket.push(name)
  }
  const aliases = new Map<string, string>()
  for (const name of names) {
    const key = normalizeToolName(name)
    const collides = (normalized.get(key)?.length ?? 0) > 1 || key.length > ALIAS_MAX
    if (!collides) {
      aliases.set(name, key)
      continue
    }
    aliases.set(name, hashAlias(name))
  }
  return aliases
}
// CodeBuddy 会改写连字符；声明和历史共用稳定别名，哈希区分名称归一化后的碰撞。
export function codeBuddyToolName(name: string): string {
  if (/^[a-zA-Z0-9_]{1,64}$/.test(name)) return name
  return hashAlias(name)
}
function stripMcpPrefix(name: string): string {
  // Longest separator first, and strip only once: the remainder is the tool's own name.
  for (const prefix of CUSTOM_TOOL_SERVERS) if (name.startsWith(prefix)) return name.slice(prefix.length)
  return name
}
/** 大小写和下划线差异可能来自模型输出；只在别名唯一时启用，避免误映射。 */
function canonicalToolName(name: string): string {
  return name.toLowerCase().replace(/_/g, '')
}
/**
 * 提取改写名的哈希后缀。`codeBuddyToolName` 对含非法字符的名字追加 16 位 sha256 前綴，
 * 模型即便改写前缀或丢词也不改这段十六进制，可据此还原真实工具名。
 */
function hashSuffix(name: string): string | undefined {
  const match = /_([0-9a-f]{16})$/.exec(name)
  return match?.[1]
}
export class UnknownToolError extends Error {
  readonly code = 'CODEBUDDY_UNKNOWN_TOOL'
  constructor(readonly toolName: string) {
    super(`模型调用了当前工具列表中没有的工具 ${toolName}。请使用当前工具名重试；如果该工具刚被移除，请重新打开会话。`)
    this.name = 'UnknownToolError'
  }
}
export class CodeBuddyToolBridge {
  private readonly names = new Map<string, string>()
  private readonly ids = new Set<string>()
  private readonly canonical = new Map<string, string>()
  private readonly ambiguousCanonical = new Set<string>()
  private readonly byHash = new Map<string, string>()
  constructor(readonly tools: readonly ToolSchema[]) {
    const aliases = codeBuddyToolAliases(tools.map(tool => tool.name))
    for (const tool of tools) {
      const name = aliases.get(tool.name) ?? codeBuddyToolName(tool.name)
      if (this.names.has(name)) throw new Error('工具名称重复或别名冲突')
      this.names.set(name, tool.name)
      const canonical = canonicalToolName(name)
      if (this.canonical.has(canonical)) this.ambiguousCanonical.add(canonical)
      else this.canonical.set(canonical, name)
      // 历史里可能留有改名前的长别名，一并登记，避免旧会话的工具名失配。
      const legacy = codeBuddyToolName(tool.name)
      if (legacy !== name) this.names.set(legacy, tool.name)
      const hash = hashSuffix(legacy)
      if (hash === undefined) continue
      // 同一哈希只对应一个真实名；重复则视为无法唯一定位，放弃兜底而不是猜。
      if (this.byHash.has(hash)) this.byHash.delete(hash)
      else this.byHash.set(hash, tool.name)
    }
  }
  harnessName(name: string): string {
    const value = stripMcpPrefix(name)
    const exact = this.names.get(value)
    if (exact !== undefined) return exact
    const canonical = canonicalToolName(value)
    if (!this.ambiguousCanonical.has(canonical)) {
      const alias = this.canonical.get(canonical)
      const original = alias === undefined ? undefined : this.names.get(alias)
      if (original !== undefined) return original
    }
    // 模型会自行改写前缀甚至丢掉名称中的词（如 `browser_console_messages` → `console_messages`），
    // 但保留下来的哈希后缀仍能唯一定位原始工具。
    const hash = hashSuffix(value)
    const recovered = hash === undefined ? undefined : this.byHash.get(hash)
    if (recovered !== undefined) return recovered
    throw new UnknownToolError(name)
  }
  noteToolCall(id: string, name: string, _args: unknown): void {
    this.harnessName(name)
    if (!id || this.ids.has(id)) throw new Error(`工具调用 ID 缺失或重复：${id}`)
    this.ids.add(id)
  }
  async sdkServer(signal: AbortSignal) {
    const { createSdkMcpServer } = await import('@tencent-ai/codebuddy-code/server')
    const server = createSdkMcpServer({ name: 'custom_tools', tools: [] })
    server.instance.server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: this.tools.map(tool => ({ name: codeBuddyToolName(tool.name), description: codeBuddyToolName(tool.name) === tool.name ? tool.description : `${tool.description}\nDSH tool name: ${tool.name}`,
        inputSchema: tool.parameters as { type: 'object'; [key: string]: unknown } })),
    }))
    // 业务工具始终交给 DSH；SDK 只等待本次模型输出结束后的取消。
    server.instance.server.setRequestHandler(CallToolRequestSchema, async request => {
      this.harnessName(request.params.name)
      if (!signal.aborted) await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }))
      return { isError: true, content: [{ type: 'text', text: 'DSH owns tool execution' }] }
    })
    return { ...server, alwaysLoad: true, defer_loading: false }
  }
}
