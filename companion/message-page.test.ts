import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { expect, it, vi } from 'vitest'

class Element {
  value = ''
  placeholder = ''
  readOnly = false
  required = false
  children: Element[] = []
  events = new Map<string, (event?: { preventDefault: () => void }) => unknown>()

  replaceChildren(...children: Element[]) {
    this.children = children
    this.value = children[0]?.value ?? ''
  }

  addEventListener(name: string, callback: (event?: { preventDefault: () => void }) => unknown) {
    this.events.set(name, callback)
  }

  focus() {}
}

it('TC-DEV-047-CMP-01: the message window sends each selected chat target with its model', async () => {
  const elements = new Map<string, Element>()
  const element = (id: string) => {
    if (!elements.has(id)) elements.set(id, new Element())
    return elements.get(id)!
  }
  const send = vi.fn().mockResolvedValue({ ok: true })
  const onState = vi.fn()
  const state = { devices: [{ id: 'pc', name: 'Legion', online: true, runtimes: ['codex', 'openrouter', 'ollama:qwen3:8b', 'local:owner/model'] }], recent: [] }
  runInNewContext(readFileSync(new URL('./message-page.js', import.meta.url), 'utf8'), {
    window: { agentMessages: { send, onState, state: async () => state } },
    document: { getElementById: element, createElement: () => new Element() },
  })
  await Promise.resolve()
  const runtime = element('runtime')
  const model = element('model')
  const submit = element('form').events.get('submit')!
  expect(runtime.children.map(option => option.value)).toEqual(state.devices[0].runtimes)

  for (const target of ['ollama:qwen3:8b', 'local:owner/model']) {
    runtime.value = target
    runtime.events.get('change')!()
    expect(model.readOnly).toBe(true)
    expect(model.value).toBe(target.slice(target.indexOf(':') + 1))
    element('body').value = 'Hello'
    await submit({ preventDefault() {} })
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ runtime: target, model: model.value }))
  }

  runtime.value = 'openrouter'
  runtime.events.get('change')!()
  expect(model).toMatchObject({ value: '', required: true, readOnly: false })
  model.value = 'provider/model:free'
  element('body').value = 'Hello'
  await submit({ preventDefault() {} })
  expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ runtime: 'openrouter', model: 'provider/model:free' }))

  runtime.value = 'codex'
  runtime.events.get('change')!()
  expect(model).toMatchObject({ value: '', required: false, readOnly: false })

  runtime.value = 'local:owner/model'
  runtime.events.get('change')!()
  state.devices[0].runtimes = ['codex', 'openrouter']
  onState.mock.calls[0][0](state)
  expect(runtime.value).toBe('')
  element('body').value = 'Hello again'
  await submit({ preventDefault() {} })
  expect(send).toHaveBeenCalledTimes(3)
})
