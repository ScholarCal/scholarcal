import { EventEmitter } from 'node:events'
import { createRequire } from 'node:module'
import { basename } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'

const load = createRequire(import.meta.url)
const { ChatModelSettings } = load('./local-models.js')
const { AgentMachine } = load('./agents.js')

const baseUrl = 'http://127.0.0.1:1234/v1'
const model = 'owner/model'
const localKey = 'fixture-local-credential'
const routerKey = 'fixture-router-credential'
const safeStorage = {
  isEncryptionAvailable: () => true,
  decryptString: vi.fn((bytes: Buffer) => new Map([['local', localKey], ['router', routerKey]]).get(bytes.toString())),
}

function fixture(prefs: Record<string, unknown> = { localModel: { baseUrl, model } }) {
  const keys = { local: { baseUrl, ciphertext: Buffer.from('local').toString('base64') }, openrouter: Buffer.from('router').toString('base64') }
  const files: Record<string, unknown> = { 'agents.json': prefs, 'chat-model-keys.json': keys }
  const fs = {
    readFileSync: vi.fn((file: string) => {
      if (!(basename(file) in files)) throw new Error('Missing')
      return JSON.stringify(files[basename(file)])
    }),
    appendFileSync: vi.fn(),
    writeFileSync: vi.fn((file: string, body: string) => { files[basename(file)] = JSON.parse(body) }),
    renameSync: vi.fn((from: string, to: string) => {
      files[basename(to)] = files[basename(from)]
      delete files[basename(from)]
    }),
    rmSync: vi.fn((file: string) => { delete files[basename(file)] }),
  }
  return { fs, profile: 'fixture-profile', safeStorage, files }
}

afterEach(() => vi.unstubAllEnvs())

describe('device-local model configuration (DEV-047)', () => {
  it('loads the endpoint from companion preferences and separate keys from the OS vault', () => {
    const settings = new ChatModelSettings({ ...fixture(), env: {} })
    expect(settings.read()).toEqual({ local: { baseUrl, model, key: localKey }, openRouterKey: routerKey })
  })

  it('ignores legacy preferences with a missing base URL and no vault', () => {
    const saved = fixture({ localModel: { model } })
    delete saved.files['chat-model-keys.json']
    const settings = new ChatModelSettings({ ...saved, env: {} })
    expect(settings.read()).toEqual({ local: null, openRouterKey: null })
  })

  it('scopes the vault key to its saved endpoint and ignores plaintext preference credentials', () => {
    const newUrl = 'https://example.invalid/v1'
    const settings = new ChatModelSettings({
      ...fixture({ localModel: { baseUrl: newUrl, model, key: localKey }, openRouterKey: 'plaintext' }),
      env: { OPENROUTER_API_KEY: 'fixture-environment-router' },
    })
    expect(settings.read()).toEqual({ local: { baseUrl: newUrl, model, key: null }, openRouterKey: 'fixture-environment-router' })
  })

  it('does not open keys with Electron basic_text storage and allows environment credentials', () => {
    safeStorage.decryptString.mockClear()
    const settings = new ChatModelSettings({
      ...fixture(), safeStorage: { ...safeStorage, getSelectedStorageBackend: () => 'basic_text' },
      env: { SCHOLARCAL_LOCAL_MODEL_API_KEY: 'fixture-environment-local' },
    })
    expect(settings.read()).toEqual({
      local: { baseUrl, model, key: 'fixture-environment-local' }, openRouterKey: null,
    })
    expect(safeStorage.decryptString).not.toHaveBeenCalled()
  })

  it('passes configured chat jobs through the companion runner using injected fetch', async () => {
    vi.stubEnv('SCHOLARCAL_LOCAL_MODEL_API_KEY', undefined)
    const { fs, profile } = fixture()
    const fetchImpl = vi.fn((_url: string, _request: RequestInit) =>
      Promise.resolve(Response.json({ choices: [{ message: {
        content: JSON.parse(String(_request.body)).max_tokens === 32 ? 'SCHOLARCAL_OK' : 'Reply',
      } }] })))
    const machine = new AgentMachine({
      fs, profile, electron: { safeStorage, ipcMain: { handle: vi.fn() } },
      origin: 'https://scholarcal.invalid', fetchImpl,
    })
    const message = { id: 'job', thread_id: 'thread', body: 'Hello', runtime: `local:${model}`, model }
    expect(await machine.runner.run(message)).toEqual({ ok: true, text: 'Reply', runtime: message.runtime })
    expect(fetchImpl).toHaveBeenCalledTimes(2)
    expect(JSON.parse(String(fetchImpl.mock.calls[1][1].body))).toMatchObject({ model, messages: [{ role: 'user', content: 'Hello' }] })
    expect(fetchImpl.mock.calls[1][0]).toBe(baseUrl + '/chat/completions')
    expect(new Headers(fetchImpl.mock.calls[0][1].headers).get('Authorization')).toBe(`Bearer ${localKey}`)
    expect(JSON.stringify(fs.appendFileSync.mock.calls)).not.toContain(localKey)
  })

  it('preserves the OpenRouter environment key for CLI jobs and removes the companion local key', () => {
    vi.stubEnv('OPENROUTER_API_KEY', routerKey)
    vi.stubEnv('SCHOLARCAL_LOCAL_MODEL_API_KEY', localKey)
    const { fs, profile } = fixture()
    const machine = new AgentMachine({
      fs, profile, electron: { safeStorage, ipcMain: { handle: vi.fn() } },
      origin: 'https://scholarcal.invalid',
    })
    expect(machine.runner.env).toHaveProperty('OPENROUTER_API_KEY', routerKey)
    expect(machine.runner.env).not.toHaveProperty('SCHOLARCAL_LOCAL_MODEL_API_KEY')
  })
})

describe('Models settings IPC (DEV-047)', () => {
  const newUrl = 'https://local.example.test/v1'
  const secret = 'new-test-credential'
  const channel = (name: string) => 'chat-models:' + name

  function ipcFixture({ available = true, backend = 'keychain' } = {}) {
    const { fs, profile, files } = fixture()
    const storage = {
      ...safeStorage,
      isEncryptionAvailable: () => available,
      getSelectedStorageBackend: () => backend,
      encryptString: vi.fn((value: string) => {
        expect(value).toBe(secret)
        return Buffer.from('sealed')
      }),
      decryptString: (bytes: Buffer) => bytes.toString() === 'sealed' ? secret : safeStorage.decryptString(bytes),
    }
    const handlers = new Map<string, (...args: any[]) => unknown>()
    const fetchImpl = vi.fn(async (_url: string, _request: RequestInit) =>
      Response.json({ choices: [{ message: { content: 'SCHOLARCAL_OK' } }] }))
    const webContents = Object.assign(new EventEmitter(), {
      mainFrame: { url: '' },
      setWindowOpenHandler: vi.fn(),
    })
    const BrowserWindow = class extends EventEmitter {
      webContents = webContents
      constructor(public options: { webPreferences: object }) { super() }
      isDestroyed() { return false }
      async loadFile(file: string) { webContents.mainFrame.url = pathToFileURL(file).href }
    }
    const machine = new AgentMachine({
      fs, profile,
      electron: { BrowserWindow, safeStorage: storage, ipcMain: { handle: handlers.set.bind(handlers) } },
      origin: 'https://scholarcal.invalid', fetchImpl,
    })
    machine.openModelSettings()
    const event = { sender: webContents, senderFrame: webContents.mainFrame }
    const invoke = async (name: string, ...args: unknown[]): Promise<any> => handlers.get(channel(name))?.(event, ...args)
    return { invoke, event, handlers, files, fs, storage, fetchImpl, machine }
  }

  it('only accepts the local settings main frame', async () => {
    const { invoke, event, handlers, fs, machine } = ipcFixture()
    expect(machine.modelsWindow.options.webPreferences).toMatchObject({
      preload: expect.stringMatching(/models-preload\.js$/), sandbox: true, contextIsolation: true,
    })
    expect(await handlers.get(channel('save-router'))?.({ ...event, senderFrame: { ...event.senderFrame } }, secret))
      .toMatchObject({ ok: false })
    event.senderFrame.url = 'file:///another-page.html'
    expect(await invoke('save-router', secret)).toMatchObject({ ok: false })
    expect(fs.writeFileSync).not.toHaveBeenCalled()
  })

  it('writes encrypted router and URL-bound local keys, preserves settings, and removes each independently', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', undefined)
    vi.stubEnv('SCHOLARCAL_LOCAL_MODEL_API_KEY', undefined)
    const { invoke, files, fs, fetchImpl, machine } = ipcFixture()
    files['agents.json'] = { ...files['agents.json'] as object, askFirst: true }
    expect(await invoke('save-router', secret)).toMatchObject({ ok: true })
    expect(await invoke('save-local', { baseUrl: newUrl, model, key: secret })).toMatchObject({ ok: true })
    const state = await invoke('state')
    expect(state).toMatchObject({ routerSaved: true, local: { baseUrl: newUrl, model }, localKeySaved: true })
    expect(JSON.stringify(state)).not.toContain(secret)
    expect(JSON.stringify(files)).not.toContain(secret)
    expect(files['agents.json']).toMatchObject({ askFirst: true, localModel: { baseUrl: newUrl, model } })
    machine.prefs.connection = false
    machine.savePrefs()
    expect(files['agents.json']).toMatchObject({ connection: false, localModel: { baseUrl: newUrl, model } })
    expect(files['chat-model-keys.json']).toMatchObject({
      openrouter: Buffer.from('sealed').toString('base64'),
      local: { baseUrl: newUrl, ciphertext: Buffer.from('sealed').toString('base64') },
    })
    expect(await invoke('save-local', { baseUrl: newUrl, model: 'second/model', key: '' })).toMatchObject({ ok: true })
    expect(await invoke('state')).toMatchObject({ localKeySaved: true })
    expect(await invoke('save-local', { baseUrl, model, key: '' })).toMatchObject({ ok: true })
    expect(await invoke('state')).toMatchObject({ localKeySaved: false })
    expect(files['chat-model-keys.json']).not.toHaveProperty('local')
    expect(await invoke('remove-local')).toMatchObject({ ok: true })
    expect(await invoke('state')).toMatchObject({ routerSaved: true, local: null })
    expect(await invoke('remove-router')).toMatchObject({ ok: true })
    expect(await invoke('state')).toMatchObject({ routerSaved: false })
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(fs.writeFileSync).toHaveBeenCalledWith(expect.stringContaining('chat-model-keys.json.tmp'), expect.any(String), { mode: 0o600 })
  })

  it.each([{ available: false }, { backend: 'basic_text' }])('refuses to store keys without protected storage (%j)', async options => {
    const { invoke, fs, storage } = ipcFixture(options)
    expect(await invoke('save-router', secret)).toMatchObject({ ok: false, error: expect.stringMatching(/secure storage/i) })
    expect(await invoke('save-local', { baseUrl, model, key: secret })).toMatchObject({ ok: false, error: expect.stringMatching(/secure storage/i) })
    expect(storage.encryptString).not.toHaveBeenCalled()
    expect(fs.writeFileSync).not.toHaveBeenCalled()
    expect(await invoke('save-local', { baseUrl: newUrl, model })).toMatchObject({ ok: true })
  })

  it('validates save and test inputs and reports fixed conformance results without echoing keys', async () => {
    vi.stubEnv('SCHOLARCAL_LOCAL_MODEL_API_KEY', localKey)
    const { invoke, fetchImpl, fs } = ipcFixture()
    for (const input of [
      { baseUrl: 'file:///tmp/server', model },
      { baseUrl: 'https://username:password@example.test/v1', model },
      { baseUrl: 'http://example.test/v1', model, key: secret },
      { baseUrl: newUrl, model: 'bad model' },
      { baseUrl: newUrl, model, key: 'bad key' },
    ]) {
      expect(await invoke('save-local', input)).toMatchObject({ ok: false })
      expect(await invoke('test-local', input)).toMatchObject({ ok: false })
    }
    expect(await invoke('save-router', 'bad key')).toMatchObject({ ok: false })
    expect(fs.writeFileSync).not.toHaveBeenCalled()
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(await invoke('test-local', { baseUrl: newUrl, model })).toEqual({ ok: true })
    expect(new Headers(fetchImpl.mock.calls[0][1].headers).get('Authorization')).toBeNull()
    fetchImpl.mockResolvedValueOnce(Response.json({ choices: [{ message: { content: secret } }] }))
    expect(await invoke('test-local', { baseUrl: newUrl, model, key: secret })).toMatchObject({
      ok: false, error: expect.stringMatching(/did not pass/i),
    })
    expect(fetchImpl.mock.calls[1][0]).toBe(newUrl + '/chat/completions')
    expect(new Headers(fetchImpl.mock.calls[1][1].headers).get('Authorization')).toBe('Bearer ' + secret)
    expect(JSON.parse(String(fetchImpl.mock.calls[1][1].body))).toMatchObject({ model, max_tokens: 32 })
    expect(fs.writeFileSync).not.toHaveBeenCalled()
    expect(await invoke('save-local', { baseUrl: newUrl, model })).toMatchObject({ ok: true })
    await invoke('test-local', { baseUrl: newUrl, model })
    expect(new Headers(fetchImpl.mock.calls[2][1].headers).get('Authorization')).toBeNull()
  })

  it('restores the previous vault if saving the endpoint fails', async () => {
    const { invoke, files, fs } = ipcFixture()
    const previousKeys = structuredClone(files['chat-model-keys.json'])
    fs.renameSync.mockImplementationOnce(fs.renameSync.getMockImplementation()!)
      .mockImplementationOnce(() => { throw new Error('Disk error') })
    expect(await invoke('save-local', { baseUrl: newUrl, model, key: secret })).toMatchObject({ ok: false })
    expect(files['chat-model-keys.json']).toEqual(previousKeys)
    expect(files['agents.json']).toMatchObject({ localModel: { baseUrl, model } })
  })
})
