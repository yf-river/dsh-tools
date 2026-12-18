import { EventEmitter } from 'node:events'
import type { ChildProcess } from 'node:child_process'
import { describe, expect, it, vi } from 'vitest'
import { KeepAwakeSupervisor } from '../src/keep-awake.js'

class FakeChild extends EventEmitter {
  pid = 4242
  exitCode: number | null = null
  killed = false
  kill = vi.fn(() => { this.killed = true; this.exitCode = 0; return true })
}

function setup(platform: NodeJS.Platform = 'darwin') {
  const children: FakeChild[] = []
  const spawn = vi.fn(() => {
    const child = new FakeChild()
    children.push(child)
    return child as unknown as ChildProcess
  })
  const supervisor = new KeepAwakeSupervisor(undefined, { spawn: spawn as never, platform })
  return { supervisor, spawn, children }
}

describe('KeepAwakeSupervisor', () => {
  it('spawns caffeinate -i -s on macOS when enabled and stops it when disabled', () => {
    const { supervisor, spawn, children } = setup()
    expect(supervisor.status()).toMatchObject({ enabled: false, supported: true, running: false })
    supervisor.setEnabled(true)
    expect(spawn).toHaveBeenCalledWith('caffeinate', ['-i', '-s'], { stdio: 'ignore' })
    expect(supervisor.status()).toMatchObject({ enabled: true, supported: true, running: true, pid: 4242 })
    supervisor.setEnabled(true)
    expect(spawn).toHaveBeenCalledTimes(1)
    supervisor.setEnabled(false)
    expect(children[0]!.kill).toHaveBeenCalledTimes(1)
    expect(supervisor.status()).toMatchObject({ enabled: false, running: false })
  })

  it('is a no-op on platforms without caffeinate', () => {
    const { supervisor, spawn } = setup('linux')
    expect(supervisor.supported).toBe(false)
    supervisor.setEnabled(true)
    expect(spawn).not.toHaveBeenCalled()
    expect(supervisor.status()).toMatchObject({ enabled: true, supported: false, running: false })
  })

  it('restarts an unexpectedly exited process while still wanted and stops after dispose', () => {
    const { supervisor, spawn, children } = setup()
    supervisor.setEnabled(true)
    children[0]!.exitCode = 1
    children[0]!.emit('exit', 1)
    expect(spawn).toHaveBeenCalledTimes(2)
    supervisor.dispose()
    expect(children[1]!.kill).toHaveBeenCalledTimes(1)
    supervisor.setEnabled(true)
    expect(spawn).toHaveBeenCalledTimes(2)
  })

  it('survives a spawn failure without throwing', () => {
    const spawn = vi.fn(() => { throw new Error('caffeinate missing') })
    const supervisor = new KeepAwakeSupervisor(undefined, { spawn: spawn as never, platform: 'darwin' })
    expect(() => supervisor.setEnabled(true)).not.toThrow()
    expect(supervisor.status()).toMatchObject({ enabled: true, running: false, lastError: 'caffeinate missing' })
  })
})
