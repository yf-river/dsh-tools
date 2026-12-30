import test from 'node:test'
import assert from 'node:assert/strict'
import { apply, mountShoppingTools, registerShoppingTools } from '../index.js'

function makeAgent(id, session = {}, tools = new Map()) {
  const register = (definition) => {
    tools.set(definition.name, definition)
    return () => tools.delete(definition.name)
  }
  return {
    id,
    session: { id, header: {}, snapshotEvents: () => [], ...session },
    ctx: { tools: { register }, effect: (fn) => { fn(); return () => {} } },
  }
}

function makeHost(agents) {
  const listeners = {}
  return {
    listeners,
    ctx: {
      get: (name) => name === 'agents' ? agents : undefined,
      on: (name, callback) => { listeners[name] = callback; return () => delete listeners[name] },
      effect: () => () => {},
      inject: () => {},
    },
  }
}

test('shopping tools are not registered globally when an agent registry exists', () => {
  const globalTools = new Map()
  const byId = new Map()
  const agents = { list: () => [...byId.values()], get: (id) => byId.get(id) }
  const host = makeHost(agents)
  const ctx = { ...host.ctx, tools: { register: (def) => { globalTools.set(def.name, def); return () => globalTools.delete(def.name) } } }
  apply(ctx, { cdpEndpoint: 'http://127.0.0.1:9222' })
  assert.deepEqual([...globalTools.keys()], [])
  host.listeners['agent/created']({ agent: makeAgent('general', {}, globalTools) })
  assert.deepEqual([...globalTools.keys()], [])
})

test('shopping context and explicit activation attach tools to one agent scope', () => {
  const definitions = [{ name: 'shopping_channels' }, { name: 'shopping_search' }]
  const byId = new Map()
  const agents = { list: () => [...byId.values()], get: (id) => byId.get(id) }
  const host = makeHost(agents)
  const mount = mountShoppingTools(host.ctx, definitions)
  const scoped = new Map()
  const general = makeAgent('general', {}, scoped)
  byId.set('general', general)
  host.listeners['agent/created']({ agent: general })
  assert.deepEqual([...scoped.keys()], [])
  mount.enable('general')
  mount.attach(general)
  assert.deepEqual([...scoped.keys()], ['shopping_channels', 'shopping_search'])
  const presetTools = new Map()
  const shopping = makeAgent('shopping', { header: { agentPreset: 'shopping-search' } }, presetTools)
  byId.set('shopping', shopping)
  host.listeners['agent/created']({ agent: shopping })
  assert.deepEqual([...presetTools.keys()], ['shopping_channels', 'shopping_search'])
  mount.dispose()
})

test('a shopping user message activates the mounted session', () => {
  const definitions = [{ name: 'shopping_channels' }]
  const byId = new Map()
  const agents = { list: () => [...byId.values()], get: (id) => byId.get(id) }
  const host = makeHost(agents)
  const mount = mountShoppingTools(host.ctx, definitions)
  const tools = new Map()
  const agent = makeAgent('s1', {}, tools)
  byId.set('s1', agent)
  host.listeners['session/event'](agent.session, {
    type: 'user/message',
    data: { source: { kind: 'user' }, content: [{ type: 'text', text: '帮我比价一个键盘' }] },
  })
  assert.deepEqual([...tools.keys()], ['shopping_channels'])
  mount.dispose()
})

test('registerShoppingTools tolerates a register function without a disposer', () => {
  const tools = new Map()
  const dispose = registerShoppingTools({ register: (def) => { tools.set(def.name, def) } }, [{ name: 'a' }, { name: 'b' }])
  assert.deepEqual([...tools.keys()], ['a', 'b'])
  assert.equal(typeof dispose, 'function')
  dispose()
})
