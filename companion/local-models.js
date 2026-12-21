const path = require('node:path')
const { localTarget, usableKey, validModelId } = require('./chat-runtimes')

const PREFS_FILE = 'agents.json'
const KEYS_FILE = 'chat-model-keys.json'
const ROUTER_KEY_ENV = 'OPENROUTER_API_KEY'
const LOCAL_KEY_ENV = 'SCHOLARCAL_LOCAL_MODEL_API_KEY'
const STORAGE_ERROR = 'Secure storage is unavailable on this computer. The API key could not be saved.'
const LOCAL_ERROR = 'Enter a valid model and API base URL. A URL with an API key must use HTTPS or loopback HTTP.'
const WRITE_ERROR = 'Could not update model settings on this computer.'
const ok = { ok: true }
const fail = error => ({ ok: false, error })

/** Chat settings are device-only. Local vault keys are bound to their exact base URL. */
class ChatModelSettings {
  constructor({ fs, profile, safeStorage, env = process.env }) {
    Object.assign(this, { fs, profile, safeStorage, env })
  }

  readFile(name) {
    try { return JSON.parse(this.fs.readFileSync(path.join(this.profile, name), 'utf8')) } catch { return null }
  }

  writeFile(name, value) {
    const file = path.join(this.profile, name)
    const temp = file + '.tmp'
    try {
      this.fs.writeFileSync(temp, JSON.stringify(value), { mode: 0o600 })
      this.fs.renameSync(temp, file)
    } catch (error) {
      try { this.fs.rmSync(temp, { force: true }) } catch {}
      throw error
    }
  }

  get secureStorage() {
    try {
      return this.safeStorage?.isEncryptionAvailable() === true && this.safeStorage.getSelectedStorageBackend?.() !== 'basic_text'
    } catch { return false }
  }

  open(ciphertext) {
    if (typeof ciphertext !== 'string' || !ciphertext || !this.secureStorage) return null
    try { return this.safeStorage.decryptString(Buffer.from(ciphertext, 'base64')) } catch { return null }
  }

  localKey(config, keys) {
    if (config.useEnvironmentKey !== false && this.env[LOCAL_KEY_ENV]) return this.env[LOCAL_KEY_ENV]
    const saved = keys?.local
    return saved && saved.baseUrl === config.baseUrl ? this.open(saved.ciphertext) : null
  }

  read() {
    const config = this.readFile(PREFS_FILE)?.localModel
    const keys = this.readFile(KEYS_FILE)
    const local = config && { baseUrl: config.baseUrl, model: config.model, key: this.localKey(config, keys) }
    return {
      local: localTarget(local) ? local : null,
      openRouterKey: this.env[ROUTER_KEY_ENV] || this.open(keys?.openrouter),
    }
  }

  state() {
    const config = this.readFile(PREFS_FILE)?.localModel
    const keys = this.readFile(KEYS_FILE)
    const local = config && localTarget({ baseUrl: config.baseUrl, model: config.model })
      ? { baseUrl: config.baseUrl, model: config.model } : null
    return {
      local,
      localConfigured: Boolean(config || keys?.local),
      localKeySaved: Boolean(local && keys?.local?.baseUrl === local.baseUrl && keys.local.ciphertext),
      localKeyFromEnvironment: Boolean(local && config.useEnvironmentKey !== false && this.env[LOCAL_KEY_ENV]),
      routerSaved: Boolean(keys?.openrouter),
      routerFromEnvironment: Boolean(this.env[ROUTER_KEY_ENV]),
      secureStorage: this.secureStorage,
    }
  }

  saveRouter(key) {
    if (!usableKey(key)) return fail('Enter a valid OpenRouter API key.')
    if (!this.secureStorage) return fail(STORAGE_ERROR)
    try {
      const ciphertext = this.safeStorage.encryptString(key).toString('base64')
      this.writeFile(KEYS_FILE, { ...this.readFile(KEYS_FILE), openrouter: ciphertext })
      return ok
    } catch { return fail(WRITE_ERROR) }
  }

  removeRouter() {
    const keys = { ...this.readFile(KEYS_FILE) }
    delete keys.openrouter
    try {
      this.writeFile(KEYS_FILE, keys)
      return ok
    } catch { return fail(WRITE_ERROR) }
  }

  localInput(input, config, keys) {
    const baseUrl = typeof input?.baseUrl === 'string' ? input.baseUrl.trim() : null
    const model = input?.model
    const suppliedKey = input?.key === undefined || input.key === '' ? null : input.key
    if (!validModelId(model)) return { error: 'Enter a valid local model ID.' }
    if (suppliedKey !== null && !usableKey(suppliedKey)) return { error: 'Enter a valid local API key or leave it blank.' }
    // An environment key already used by legacy settings can stay on that URL.
    const useEnvironmentKey = suppliedKey === null && config?.baseUrl === baseUrl && config?.useEnvironmentKey !== false
    const next = { baseUrl, model, useEnvironmentKey }
    const local = { baseUrl, model, key: suppliedKey ?? this.localKey(next, keys) }
    if (!localTarget(local)) return { error: LOCAL_ERROR }
    return { next, local, suppliedKey }
  }

  saveLocal(input) {
    const prefs = { ...this.readFile(PREFS_FILE) }
    const keys = this.readFile(KEYS_FILE)
    const { next, suppliedKey, error } = this.localInput(input, prefs.localModel, keys)
    if (error) return fail(error)
    if (suppliedKey && !this.secureStorage) return fail(STORAGE_ERROR)
    try {
      const updatedKeys = { ...keys }
      if (suppliedKey) {
        updatedKeys.local = { baseUrl: next.baseUrl, ciphertext: this.safeStorage.encryptString(suppliedKey).toString('base64') }
      } else if (keys?.local?.baseUrl !== next.baseUrl) {
        delete updatedKeys.local
      }
      return this.writeLocal({ ...prefs, localModel: next }, keys, updatedKeys)
    } catch { return fail(WRITE_ERROR) }
  }

  removeLocal() {
    const prefs = { ...this.readFile(PREFS_FILE) }
    const keys = this.readFile(KEYS_FILE)
    const updatedKeys = { ...keys }
    delete prefs.localModel
    delete updatedKeys.local
    return this.writeLocal(prefs, keys, updatedKeys)
  }

  writeLocal(prefs, previousKeys, keys) {
    const keyChanged = previousKeys?.local !== keys.local
    try {
      if (keyChanged) this.writeFile(KEYS_FILE, keys)
      try { this.writeFile(PREFS_FILE, prefs) }
      catch (error) {
        if (keyChanged) this.writeFile(KEYS_FILE, previousKeys ?? {})
        throw error
      }
      return ok
    } catch { return fail(WRITE_ERROR) }
  }

  async testLocal(input, chatRuntimes) {
    const config = this.readFile(PREFS_FILE)?.localModel
    const { local, error } = this.localInput(input, config, this.readFile(KEYS_FILE))
    if (error) return fail(error)
    return await chatRuntimes.testLocal(local)
      ? ok
      : fail('The local model did not pass. Check the URL, model ID and API key, then try again.')
  }

  cliEnv() {
    return Object.fromEntries(Object.entries(this.env).filter(([name]) => name.toUpperCase() !== LOCAL_KEY_ENV))
  }
}

module.exports = { ChatModelSettings }
