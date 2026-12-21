const crypto = require('node:crypto')
const os = require('node:os')
const path = require('node:path')
const { ChatRuntimes } = require('./chat-runtimes')
const { discoverCliModels } = require('./model-discovery')

/**
 * DEV-001/023: this computer's one device key and its place in the owner's
 * list of verified machines.
 *
 * The Ed25519 key is generated here and its private half is kept encrypted
 * by the OS keychain (Electron safeStorage: macOS Keychain, Windows DPAPI);
 * it never leaves the machine. The server stores only the public key. Every
 * request the companion makes for the machine is signed with it
 * (CLAW-PROOF-V1, the same canonical form as lib/claw/canonical.ts).
 */

const PROOF_VERSION = 'CLAW-PROOF-V1'
const AUTH_SCHEME = 'ScholarCal-Device'

function canonicalRequest({ method, pathWithQuery, timestamp, nonce, bodySha256 }) {
  return [PROOF_VERSION, method.toUpperCase(), pathWithQuery, String(timestamp), nonce, bodySha256].join('\n')
}

function generateDeviceKeypair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519')
  return { publicKey: publicKey.export({ format: 'jwk' }).x, privateKey: privateKey.export({ format: 'jwk' }).d }
}

/** Signed request headers for the device key (verified by lib/devices/registry.ts). */
function signRequest({ keypair, method, url, body = '', deviceId, now = Date.now(), nonce = crypto.randomBytes(16).toString('base64url') }) {
  const target = new URL(url)
  const timestamp = Math.floor(now / 1000)
  const bodySha256 = crypto.createHash('sha256').update(body).digest('base64url')
  const key = crypto.createPrivateKey({ key: { kty: 'OKP', crv: 'Ed25519', x: keypair.publicKey, d: keypair.privateKey }, format: 'jwk' })
  const proof = crypto.sign(null, Buffer.from(canonicalRequest({ method, pathWithQuery: target.pathname + target.search, timestamp, nonce, bodySha256 })), key).toString('base64url')
  return {
    Authorization: `${AUTH_SCHEME} ${deviceId || 'enroll'}`,
    'X-Claw-Timestamp': String(timestamp),
    'X-Claw-Nonce': nonce,
    'X-Claw-Body-Sha256': bodySha256,
    'X-Claw-Proof': proof,
  }
}

function devicePlatform(platform = process.platform) {
  return platform === 'darwin' ? 'macos' : platform === 'win32' ? 'windows' : 'linux'
}

/** The computer's own name ("RXLA's MacBook Air"), as the default machine name. */
function defaultDeviceName({ platform = process.platform, execFileSync = require('node:child_process').execFileSync, hostname = os.hostname } = {}) {
  let name = ''
  if (platform === 'darwin') {
    try { name = String(execFileSync('scutil', ['--get', 'ComputerName'], { timeout: 2000 })).trim() } catch {}
  }
  if (!name) name = String(hostname() || '').replace(/\.local$/i, '')
  return name.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40) || 'My computer'
}

/**
 * The device file in the companion profile. Secrets are stored only as
 * safeStorage ciphertext; without OS encryption nothing is saved at all.
 */
class DeviceVault {
  constructor({ fs, profile, safeStorage }) {
    this.fs = fs
    this.file = path.join(profile, 'device.json')
    this.safeStorage = safeStorage
  }
  get available() {
    try { return Boolean(this.safeStorage?.isEncryptionAvailable()) } catch { return false }
  }
  read() {
    try {
      const saved = JSON.parse(this.fs.readFileSync(this.file, 'utf8'))
      const open = value => value ? this.safeStorage.decryptString(Buffer.from(value, 'base64')) : null
      return {
        deviceId: saved.deviceId || null,
        userId: saved.userId || null,
        name: saved.name || null,
        declined: Boolean(saved.declined),
        keypair: saved.publicKey && saved.privateKey ? { publicKey: saved.publicKey, privateKey: open(saved.privateKey) } : null,
        mcpKey: open(saved.mcpKey),
      }
    } catch { return { deviceId: null, userId: null, name: null, declined: false, keypair: null, mcpKey: null } }
  }
  write(state) {
    if (!this.available) return false
    const seal = value => value ? this.safeStorage.encryptString(value).toString('base64') : null
    const saved = {
      deviceId: state.deviceId || null, userId: state.userId || null, name: state.name || null, declined: Boolean(state.declined),
      publicKey: state.keypair?.publicKey || null, privateKey: seal(state.keypair?.privateKey), mcpKey: seal(state.mcpKey),
    }
    try {
      this.fs.writeFileSync(this.file + '.tmp', JSON.stringify(saved), { mode: 0o600 })
      this.fs.renameSync(this.file + '.tmp', this.file)
      return true
    } catch { return false }
  }
  clear() { try { this.fs.rmSync(this.file, { force: true }) } catch {} }
}

const HEARTBEAT_MS = 60_000

/**
 * The machine's membership in the owner's list: enrollment (after the
 * owner's one tap), the per-device check-in, and the machine's one ScholarCal
 * key for the local MCP bridge (DEV-025).
 */
class DeviceMembership {
  constructor({ vault, origin, fetchImpl = fetch, detectRuntimes = async () => [], detectPresence = async () => ({ runtimes: await detectRuntimes() }), platform = process.platform, now = () => Date.now(), onChange = () => {} }) {
    this.vault = vault
    this.origin = origin
    this.fetch = fetchImpl
    this.detectPresence = detectPresence
    this.platform = platform
    this.now = now
    this.onChange = onChange
    this.state = vault.read()
    this.pendingCode = null
    this.timer = null
    this.online = false
  }

  get enrolled() { return Boolean(this.state.deviceId && this.state.keypair) }
  get declined() { return this.state.declined }
  get mcpKey() { return this.state.mcpKey }
  get name() { return this.state.name }

  save(patch) {
    this.state = { ...this.state, ...patch }
    this.vault.write(this.state)
    this.onChange(this)
  }

  /** Keep a code from the desktop app for the owner's Add tap (now or later from the menu). */
  offerCode(code, userId) {
    if (typeof code !== 'string') return false
    if (this.enrolled && this.state.userId === userId) return false
    this.pendingCode = { code, userId }
    return true
  }
  get canEnroll() { return Boolean(this.pendingCode) && !this.enrolled }

  async signedPost(pathname, payload) {
    const body = JSON.stringify(payload ?? {})
    const url = this.origin + pathname
    const headers = signRequest({ keypair: this.state.keypair, method: 'POST', url, body, deviceId: this.state.deviceId, now: this.now() })
    return this.fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body })
  }

  /** The owner tapped Add: register this machine's key (signed with it). */
  async enroll(name) {
    if (!this.pendingCode) return { ok: false, reason: 'no-code' }
    if (!this.vault.available) return { ok: false, reason: 'no-keychain' }
    const { code, userId } = this.pendingCode
    // A different account on this computer gets a fresh key.
    const keypair = this.state.keypair && this.state.userId === userId ? this.state.keypair : generateDeviceKeypair()
    this.state = { ...this.state, keypair, deviceId: null, userId, mcpKey: null }
    const res = await this.signedPost('/api/devices', {
      code, public_key: keypair.publicKey, name, platform: devicePlatform(this.platform), runtimes: (await this.detectPresence()).runtimes,
    }).catch(() => null)
    if (!res) return { ok: false, reason: 'offline' }
    const payload = await res.json().catch(() => ({}))
    if (!res.ok) {
      if (res.status === 401) this.pendingCode = null
      return { ok: false, reason: payload?.code === 'CODE_EXPIRED' ? 'expired' : 'refused', message: payload?.error }
    }
    this.pendingCode = null
    this.save({ deviceId: payload.device.id, name: payload.device.name, declined: false })
    await this.refreshMcpKey()
    this.start()
    return { ok: true }
  }

  decline() { this.save({ declined: true }) }

  async refreshMcpKey() {
    const res = await this.signedPost('/api/devices/mcp-key', {}).catch(() => null)
    if (!res?.ok) { if (res) await this.handleRefusal(res); return false }
    const payload = await res.json().catch(() => ({}))
    if (typeof payload.key !== 'string') return false
    this.save({ mcpKey: payload.key })
    return true
  }

  async handleRefusal(res) {
    // DEV-023: removed from the owner's list on another device. Forget the key.
    if (res.status === 410) {
      this.stop()
      this.save({ deviceId: null, mcpKey: null, keypair: null, userId: null, declined: false })
      this.online = false
    }
  }

  async heartbeat() {
    if (!this.enrolled) return
    const res = await this.detectPresence()
      .then(presence => this.signedPost('/api/devices/heartbeat', presence))
      .catch(() => null)
    this.online = Boolean(res?.ok)
    if (res?.ok) {
      const payload = await res.json().catch(() => ({}))
      if (payload?.device?.name && payload.device.name !== this.state.name) this.save({ name: payload.device.name })
      if (!this.state.mcpKey) await this.refreshMcpKey()
    } else if (res) await this.handleRefusal(res)
  }

  start() {
    if (this.timer || !this.enrolled) return
    void this.heartbeat()
    this.timer = setInterval(() => void this.heartbeat(), HEARTBEAT_MS)
    this.timer.unref?.()
  }
  stop() { clearInterval(this.timer); this.timer = null }
}

/** Find CLI tools without starting them and append the chat targets verified by DEV-010. */
async function detectModelPresence({
  fs = require('node:fs'), env = process.env, platform = process.platform, home = os.homedir(), fetchImpl = fetch,
  chatRuntimes = new ChatRuntimes({ fetchImpl, readSettings: () => ({ openRouterKey: env.OPENROUTER_API_KEY }) }),
} = {}) {
  const found = []
  const reports = []
  // The same lookup the job runner uses, so a machine never offers an agent it cannot start.
  const has = require('./agent-connect').findCommandIn({ fs, env, platform, home })
  for (const [bin, runtime] of [['claude', 'claude-code'], ['codex', 'codex']]) {
    if (!has(bin)) continue
    found.push(runtime)
    reports.push(discoverCliModels(runtime, { fs, env, home }))
  }
  for (const runtime of await chatRuntimes.discover().catch(() => [])) {
    found.push(runtime)
    if (runtime !== 'openrouter') reports.push({ runtime, models: [runtime.slice(runtime.indexOf(':') + 1)] })
  }
  return { runtimes: found, runtime_models: reports }
}

async function detectRuntimes(options) {
  return (await detectModelPresence(options)).runtimes
}

module.exports = { AUTH_SCHEME, DeviceMembership, DeviceVault, HEARTBEAT_MS, canonicalRequest, defaultDeviceName, detectRuntimes, detectModelPresence, devicePlatform, generateDeviceKeypair, signRequest }
