const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { DeviceMembership, DeviceVault, defaultDeviceName, detectModelPresence } = require('./device')
const { McpBridge } = require('./mcp-bridge')
const { AgentConnector, describeResults } = require('./agent-connect')
const { ContractPickup } = require('./contract-pickup')
const { AgentRunner } = require('./agent-runtimes')
const { ChatRuntimes } = require('./chat-runtimes')
const { ChatModelSettings } = require('./local-models')
const { AdminSteps, AdminVault } = require('./admin-steps')
const { MachineMessages, MessageJournal } = require('./messages')

/**
 * Verified machines and the default agent connection (DEV-001, DEV-022..026).
 *
 * Runs in the companion's main process on every plan, Free included: it needs
 * no web session, only the device key. The owner approves this computer once
 * (the Add tap); after that the companion checks in, keeps the machine's one
 * ScholarCal key and serves the local MCP connection every chat here uses.
 *
 * Wiring (left to the tray owners, like ./updates):
 *   template: ...require('./agents').menuItems()
 */

const MODELS_PAGE = path.join(__dirname, 'models.html')
let current = null

class AgentMachine {
  constructor({ electron, fs = require('node:fs'), profile, origin, fetchImpl = fetch, openDesktopApp = () => {}, signedInAs = () => undefined, execFile = require('node:child_process').execFile }) {
    this.electron = electron
    this.fs = fs
    this.prefsFile = path.join(profile, 'agents.json')
    this.prefs = { connection: true, askFirst: false }
    this.profile = profile
    try { Object.assign(this.prefs, JSON.parse(fs.readFileSync(this.prefsFile, 'utf8'))) } catch {}
    this.openDesktopApp = openDesktopApp
    this.signedInAs = signedInAs
    this.askedNotes = new Map() // approval id -> its notification
    this.chatSettings = new ChatModelSettings({ fs, profile, safeStorage: electron.safeStorage })
    this.chatRuntimes = new ChatRuntimes({ fetchImpl, readSettings: () => this.chatSettings.read() })
    this.membership = new DeviceMembership({
      vault: new DeviceVault({ fs, profile, safeStorage: electron.safeStorage }),
      origin, fetchImpl, detectPresence: () => detectModelPresence({ fs, chatRuntimes: this.chatRuntimes }),
      onChange: () => {
        // DEV-040: a machine taken off the owner's list keeps no admin password.
        if (this.admin && !this.membership.enrolled && this.admin.vault.owner) this.admin.disable()
        this.listeners.forEach(fn => fn())
      },
    })
    this.bridge = new McpBridge({ origin, membership: this.membership, fetchImpl })
    this.connector = new AgentConnector({ fs, execFile })
    this.listeners = new Set()
    this.asking = false
    // DEV-027..031: messages between the owner's machines.
    // DEV-040: admin commands in jobs, each confirmed by the owner.
    this.admin = new AdminSteps({ fs, profile, origin, fetchImpl, membership: this.membership, vault: new AdminVault({ fs, profile, safeStorage: electron.safeStorage }) })
    this.adminWindow = null
    this.modelsWindow = null
    this.runner = new AgentRunner({ fs, profile, admin: this.admin, chatRuntimes: this.chatRuntimes, env: this.chatSettings.cliEnv() })
    this.messages = new MachineMessages({
      membership: this.membership, runner: this.runner,
      journal: new MessageJournal({ fs, profile }),
      notify: note => this.notify(note),
      askOwner: note => this.askOwner(note),
      settleAsked: ids => this.settleAsked(ids),
      confirm: message => this.confirmJob(message),
      onChange: () => this.pushState(),
    })
    this.pickup = new ContractPickup(this)
    this.window = null
    this.registerIpc()
  }

  notify({ title, body }) {
    const { Notification } = this.electron
    try {
      if (!Notification?.isSupported()) return
      const note = new Notification({ title, body: String(body || '').slice(0, 180), silent: true })
      note.on('click', () => this.openMessages())
      note.show()
    } catch {}
  }

  /**
   * DEV-039: a waiting approval is announced here; a click opens ScholarCal,
   * where it is answered. Nothing is shown while a different account is
   * signed in to ScholarCal on this computer: the request is not theirs to see.
   */
  askOwner({ id, title, body }) {
    const { Notification } = this.electron
    try {
      const account = this.signedInAs()
      if (account && account !== this.membership.state.userId) return
      if (!Notification?.isSupported()) return
      const note = new Notification({ title, body: `${String(body || '').slice(0, 160)}\nClick to answer in ScholarCal.` })
      // Kept until it is closed or clicked, so a click from notification history still opens ScholarCal.
      const forget = () => { if (this.askedNotes.get(id) === note) this.askedNotes.delete(id) }
      note.once('failed', forget)
      note.once('close', forget)
      note.once('click', () => { forget(); this.openDesktopApp() })
      this.askedNotes.get(id)?.close()
      this.askedNotes.set(id, note)
      note.show()
    } catch {}
  }
  /** Requests no longer waiting take their notifications with them. */
  settleAsked(waitingIds) {
    for (const [id, note] of this.askedNotes) {
      if (waitingIds.has(id)) continue
      this.askedNotes.delete(id)
      try { note.close() } catch {}
    }
  }

  /** The per-computer "ask me first" switch (off by default, DEV-031). */
  async confirmJob(message) {
    if (!this.prefs.askFirst) return true
    this.electron.app?.focus?.({ steal: true })
    const { response } = await this.electron.dialog.showMessageBox({
      type: 'question', message: `Run this job from ${message.from?.name || 'your other computer'}?`,
      detail: String(message.body).slice(0, 600), buttons: ['Run', 'Decline'], defaultId: 0, cancelId: 1,
    })
    return response === 0
  }

  /** DEV-038: which of the listed jobs have a chat saved on this computer, and in which app. */
  messageState() {
    const chats = {}
    for (const message of this.messages.state.recent || []) {
      const chat = this.runner.chat(message.id)
      if (chat) chats[message.id] = chat.app
    }
    return { ...this.messages.state, busy: this.runner.busy, chats }
  }

  /** Opens the job's chat in its own app. The link is built here, from this computer's record only. */
  async openChat(messageId) {
    const chat = typeof messageId === 'string' ? this.runner.chat(messageId) : null
    if (!chat) return { ok: false, error: 'That chat is not on this computer.' }
    try { await this.electron.shell.openExternal(chat.url); return { ok: true } }
    catch { return { ok: false, error: `Could not open ${chat.app}. Check the ${chat.app} app is installed on this computer.` } }
  }

  stopJobs() {
    const dispatcher = this.pickup.dispatcher
    for (const { id } of dispatcher.active()) dispatcher.pause(id)
    for (const [id, child] of this.runner.running) {
      if (!dispatcher.running.has(id)) this.runner.terminate(child)
    }
  }

  pushState() {
    if (this.window && !this.window.isDestroyed()) this.window.webContents.send('agent-messages:state', this.messageState())
  }

  registerIpc() {
    const { ipcMain } = this.electron
    if (!ipcMain?.handle) return
    // Only the local "Message an agent" page may call these.
    const fromWindow = event => Boolean(this.window) && !this.window.isDestroyed() && event.sender === this.window.webContents &&
      event.senderFrame === this.window.webContents.mainFrame && event.senderFrame.url.startsWith('file:')
    ipcMain.handle('agent-messages:state', event => (fromWindow(event) ? this.messageState() : null))
    ipcMain.handle('agent-messages:send', (event, message) => {
      if (!fromWindow(event) || typeof message?.to !== 'string' || typeof message?.body !== 'string') return { ok: false, error: 'Not sent.' }
      return this.messages.send({
        to: message.to,
        body: message.body,
        runtime: typeof message.runtime === 'string' ? message.runtime : undefined,
        threadId: typeof message.threadId === 'string' ? message.threadId : undefined,
        model: message.model,
      })
    })
    ipcMain.handle('agent-messages:open-chat', (event, messageId) => (fromWindow(event) ? this.openChat(messageId) : { ok: false, error: 'Not opened.' }))
    const fromAdmin = event => Boolean(this.adminWindow) && !this.adminWindow.isDestroyed() && event.sender === this.adminWindow.webContents &&
      event.senderFrame === this.adminWindow.webContents.mainFrame && event.senderFrame.url.startsWith('file:')
    ipcMain.handle('admin-steps:allow', async (event, password) => {
      if (!fromAdmin(event)) return { ok: false, error: 'Not allowed.' }
      const result = await this.admin.setup(password)
      if (result.ok) this.listeners.forEach(fn => fn())
      return result
    })
    ipcMain.handle('admin-steps:close', event => { if (fromAdmin(event)) this.adminWindow.close() })
    ipcMain.handle('agent-messages:stop', event => { if (fromWindow(event)) this.stopJobs() })
    // Only the packaged Models page receives the credential IPC methods.
    const fromModels = event => Boolean(this.modelsWindow) && !this.modelsWindow.isDestroyed() &&
      event.sender === this.modelsWindow.webContents && event.senderFrame === this.modelsWindow.webContents.mainFrame &&
      event.senderFrame?.url === pathToFileURL(MODELS_PAGE).href
    const modelHandlers = {
      state: () => this.chatSettings.state(),
      'save-router': key => this.chatSettings.saveRouter(key),
      'remove-router': () => this.chatSettings.removeRouter(),
      'save-local': input => this.chatSettings.saveLocal(input),
      'remove-local': () => this.chatSettings.removeLocal(),
      'test-local': input => this.chatSettings.testLocal(input, this.chatRuntimes),
    }
    for (const [name, handler] of Object.entries(modelHandlers)) {
      ipcMain.handle('chat-models:' + name, (event, input) => (
        fromModels(event) ? handler(input) : { ok: false, error: 'Open Models in the companion settings.' }
      ))
    }

  }

  /** DEV-027: "Message an agent…" in the robot's menu. */
  openMessages() {
    if (this.window && !this.window.isDestroyed()) { this.window.show(); this.window.focus(); return }
    const { BrowserWindow, shell } = this.electron
    this.window = new BrowserWindow({
      title: 'Message an agent', width: 400, height: 560, minWidth: 340, minHeight: 380,
      backgroundColor: '#0b1020', fullscreenable: false, maximizable: false, show: false,
      webPreferences: { preload: path.join(__dirname, 'message-preload.js'), sandbox: true, contextIsolation: true },
    })
    const contents = this.window.webContents
    // A local page only: nothing navigates it away, and links open in the browser.
    contents.on('will-navigate', event => event.preventDefault())
    contents.setWindowOpenHandler(({ url }) => {
      try { if (new URL(url).protocol === 'https:') void shell.openExternal(url) } catch {}
      return { action: 'deny' }
    })
    this.window.once('ready-to-show', () => { this.window.show(); this.window.focus() })
    this.window.on('closed', () => { this.window = null })
    void this.window.loadFile(path.join(__dirname, 'message.html'))
    void this.messages.sync()
  }

  openModelSettings() {
    if (this.modelsWindow && !this.modelsWindow.isDestroyed()) {
      this.modelsWindow.show()
      this.modelsWindow.focus()
      return
    }
    const { BrowserWindow } = this.electron
    const window = new BrowserWindow({
      title: 'Models', width: 440, height: 565, minWidth: 350, minHeight: 400,
      fullscreenable: false, maximizable: false, backgroundColor: '#0b1020', show: false,
      webPreferences: { preload: path.join(__dirname, 'models-preload.js'), sandbox: true, contextIsolation: true },
    })
    this.modelsWindow = window
    window.webContents.on('will-navigate', event => event.preventDefault())
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    window.once('ready-to-show', () => {
      this.electron.app?.focus?.({ steal: true })
      window.show()
      window.focus()
    })
    window.on('closed', () => { this.modelsWindow = null })
    void window.loadFile(MODELS_PAGE)
  }

  /** DEV-040: the one-time step where the owner types this computer's admin password. */
  openAdminSetup() {
    if (this.adminWindow && !this.adminWindow.isDestroyed()) { this.adminWindow.show(); this.adminWindow.focus(); return }
    const { BrowserWindow } = this.electron
    this.adminWindow = new BrowserWindow({
      title: 'Allow admin steps', width: 420, height: 330, resizable: false, fullscreenable: false, maximizable: false, minimizable: false,
      backgroundColor: '#0b1020', show: false,
      webPreferences: { preload: path.join(__dirname, 'admin-preload.js'), sandbox: true, contextIsolation: true },
    })
    const contents = this.adminWindow.webContents
    contents.on('will-navigate', event => event.preventDefault())
    contents.setWindowOpenHandler(() => ({ action: 'deny' }))
    this.adminWindow.once('ready-to-show', () => { this.electron.app?.focus?.({ steal: true }); this.adminWindow.show(); this.adminWindow.focus() })
    this.adminWindow.on('closed', () => { this.adminWindow = null })
    void this.adminWindow.loadFile(path.join(__dirname, 'admin.html'))
  }

  async stopAdminSteps() {
    this.electron.app?.focus?.({ steal: true })
    const { response } = await this.electron.dialog.showMessageBox({
      type: 'question', message: 'Stop allowing admin steps on this computer?',
      detail: 'The saved admin password is removed from this computer. Jobs here go back to failing at admin commands.',
      buttons: ['Stop allowing', 'Keep'], defaultId: 1, cancelId: 1,
    })
    if (response !== 0) return
    this.admin.disable()
    this.listeners.forEach(fn => fn())
  }

  savePrefs() {
    const { connection, askFirst } = this.prefs
    const file = path.basename(this.prefsFile)
    try { this.chatSettings.writeFile(file, { ...this.chatSettings.readFile(file), connection, askFirst }) } catch {}
  }
  onChange(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn) }

  /** On launch: a machine already on the list checks in and serves its agents. */
  async start() {
    if (!this.membership.enrolled) return
    this.membership.start()
    this.messages.start()
    this.pickup.start()
    this.admin.start()
    if (this.prefs.connection) await this.serveAgents({ quiet: true })
  }

  /** DEV-025: on by default; every agent app found here gets the connection. */
  async serveAgents({ quiet }) {
    const port = await this.bridge.start()
    if (!port) return quiet ? null : this.say('ScholarCal could not open its agent connection on this computer.', 'Another app is using ports 47821 to 47830. Quit it, then choose Connect agents on this computer again.')
    const results = await this.connector.connectAll({ url: this.bridge.url, port, execPath: process.execPath })
    if (!quiet) await this.say('Agents on this computer', describeResults(results))
    return results
  }

  async say(message, detail) {
    await this.electron.dialog?.showMessageBox({ type: 'info', message, detail, buttons: ['OK'] })
  }

  /**
   * The desktop app signed in on this computer and handed over a code. The
   * owner is asked once; "Not now" is remembered, and the menu still offers it.
   */
  async offer({ code, userId }) {
    if (!this.membership.offerCode(code, userId)) return
    if (this.membership.declined || this.asking) return
    await this.askToAdd()
  }

  async askToAdd() {
    if (this.asking) return
    if (!this.membership.canEnroll) {
      this.openDesktopApp()
      return this.say('Open ScholarCal on this computer', 'Sign in to the ScholarCal app on this computer, then choose Add this computer to my machines again from the robot\'s menu.')
    }
    this.asking = true
    try {
      const name = defaultDeviceName()
      // The robot has no Dock icon, so its dialog would open behind other
      // windows unless the app is brought forward first.
      this.electron.app?.focus?.({ steal: true })
      const { response } = await this.electron.dialog.showMessageBox({
        type: 'question',
        message: 'Add this computer to your ScholarCal machines?',
        detail: `It will be listed as "${name}". Your agents on your other computers can then see it, and every chat on this computer can use ScholarCal without setting up a key. You can rename or remove it in ScholarCal Settings, under Your machines.`,
        buttons: ['Add this computer', 'Not now'], defaultId: 0, cancelId: 1,
      })
      if (response !== 0) { this.membership.decline(); return }
      const result = await this.membership.enroll(name)
      if (!result.ok) {
        const detail = result.reason === 'no-keychain' ? 'This computer has no keychain ScholarCal can use to keep the machine key safe.'
          : result.reason === 'expired' ? 'The sign-in code ran out. Open ScholarCal on this computer, then choose Add this computer to my machines from the robot\'s menu.'
            : result.reason === 'offline' ? 'ScholarCal could not be reached. Check the internet connection, then choose Add this computer to my machines from the robot\'s menu.'
              : (result.message || 'ScholarCal could not add this computer.')
        return this.say('This computer was not added', detail)
      }
      this.messages.start()
      this.pickup.start()
      if (this.prefs.connection) await this.serveAgents({ quiet: true })
    } finally { this.asking = false }
  }

  async setConnection(on) {
    this.prefs.connection = on
    this.savePrefs()
    if (on) await this.serveAgents({ quiet: true })
    else { await this.connector.disconnectAll(); this.bridge.stop() }
    this.listeners.forEach(fn => fn())
  }

  menuItems() {
    const m = this.membership
    const models = { label: 'Models…', click: () => this.openModelSettings() }
    if (!m.enrolled) return [{ label: 'Add this computer to my machines…', click: () => void this.askToAdd() }, models]
    return [
      { label: 'Message an agent…', click: () => this.openMessages() },
      models,
      ...this.pickup.menuItems(),
      ...(this.runner.busy ? [{ label: 'Stop agent jobs on this computer', click: () => this.stopJobs() }] : []),
      { label: `This computer: ${m.name || 'added'}`, enabled: false },
      { label: 'Ask me before a job starts here', type: 'checkbox', checked: Boolean(this.prefs.askFirst),
        click: item => { this.prefs.askFirst = item.checked; this.savePrefs() } },
      ...(!this.admin.supported ? [] : this.admin.enabled
        ? [{ label: 'Admin steps allowed on this computer', type: 'checkbox', checked: true, click: () => void this.stopAdminSteps() }]
        : [{ label: 'Allow admin steps on this computer…', click: () => this.openAdminSetup() }]),
      { label: 'ScholarCal for agents on this computer', type: 'checkbox', checked: this.prefs.connection, click: item => void this.setConnection(item.checked) },
      { label: 'Connect agents on this computer', enabled: this.prefs.connection, click: () => void this.serveAgents({ quiet: false }) },
    ]
  }
}

let waiting = null
function install(machine) {
  current = machine
  // A code that arrived while the companion was still starting.
  if (waiting) { const payload = waiting; waiting = null; void machine.offer(payload) }
  return machine
}
/** Tray template entries; empty until main.js installs the machine. */
function menuItems() { return current ? [...current.menuItems(), { type: 'separator' }] : [] }
function offer(payload) {
  if (current) return current.offer(payload)
  waiting = payload
}

function openModelSettings() { current?.openModelSettings() }

module.exports = { AgentMachine, install, menuItems, offer, openModelSettings }
