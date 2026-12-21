import { createRequire } from 'node:module'
import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'

const load = createRequire(import.meta.url)
const { claimSingleInstance } = load('./singleInstance.js')

function fakeApp(lock: boolean) {
  const app = new EventEmitter() as EventEmitter & Record<string, unknown>
  app.requestSingleInstanceLock = vi.fn(() => lock)
  app.quit = vi.fn()
  app.whenReady = () => Promise.resolve()
  return app
}

describe('one ScholarCal window process (DSK-012)', () => {
  it('TC-DSK-012-1: a second launch quits and leaves the first app running', () => {
    const app = fakeApp(false)
    const showWindow = vi.fn()
    expect(claimSingleInstance({ app, showWindow })).toBe(false)
    expect(app.quit).toHaveBeenCalled()
    expect(showWindow).not.toHaveBeenCalled()
  })

  it('TC-DSK-012-2: the first app brings its window forward when launched again', async () => {
    const app = fakeApp(true)
    const showWindow = vi.fn()
    expect(claimSingleInstance({ app, showWindow })).toBe(true)
    expect(app.quit).not.toHaveBeenCalled()
    app.emit('second-instance', {}, [], '/')
    await Promise.resolve(); await Promise.resolve()
    expect(showWindow).toHaveBeenCalledTimes(1)
  })
})
