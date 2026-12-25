const path = require('node:path')
const { ContractDispatcher } = require('./contract-dispatcher')
const { requestContract } = require('./contract-worker')
const { SYNC_MS } = require('./messages')

const labels = { codex: 'Codex', 'claude-code': 'Claude Code' }

// Keep the dispatcher independent of the owner's device job, reminder and calendar settings.
class ContractPickup {
  constructor(machine) {
    this.machine = machine
    const { membership, runner, profile } = machine
    this.dispatcher = new ContractDispatcher({
      profile, runner,
      settings: () => this.settings(),
      request: (name, args, device) => requestContract(membership, name, args, device),
      notify: async (id, kind, current, revision, device) => {
        if (this.settings().deviceId !== device) throw Error('Device changed')
        const response = await membership.signedPost('/api/devices/messages/contract-notice', {
          id, kind, revision, current: current?.slice(0, 100),
        })
        if (!response.ok && response.status !== 409) throw Error('Notice unavailable')
      },
      busy: runtime => {
        for (const id of runner.running.keys()) {
          if (this.dispatcher.running.has(id)) continue
          const job = machine.messages.state.recent.find(m => m.id === id)
          if (job?.runtime && job.runtime !== runtime) continue
          return job?.body?.split(/\r?\n/)[0]?.trim().slice(0, 100) || 'the current job'
        }
        return null
      },
      onChange: () => machine.pushState(),
    })
  }

  start() {
    if (this.timer) return
    void this.dispatcher.poll()
    this.timer = setInterval(() => void this.dispatcher.poll(), SYNC_MS)
    this.timer.unref?.()
  }

  settings() {
    const { membership, prefs, profile, signedInAs } = this.machine
    const account = signedInAs()
    const deviceId = membership.enrolled && (!account || account === membership.state.userId)
      ? membership.state.deviceId : null
    const saved = deviceId && prefs.contractPickup?.deviceId === deviceId ? prefs.contractPickup : {}
    return {
      deviceId, enabled: saved.enabled === true,
      root: saved.root || path.join(profile, 'contracts'),
      runtime: saved.runtime,
      maxConcurrent: saved.maxConcurrent || 1,
    }
  }

  update(deviceId, changes) {
    const cfg = this.settings()
    if (!deviceId || cfg.deviceId !== deviceId) return
    const next = { ...cfg, ...changes }
    const { chatSettings, prefs } = this.machine
    try {
      chatSettings.writeFile('agents.json', { ...chatSettings.readFile('agents.json'), contractPickup: next })
      prefs.contractPickup = next
    } catch {
      if (!next.enabled) prefs.contractPickup = next
      void this.machine.say('Could not save contract pickup settings', 'Check free space and try again before restarting Companion.')
    }
    void this.dispatcher.poll()
  }

  menuItems() {
    const { machine, dispatcher } = this
    const cfg = this.settings()
    const available = machine.runner.available().filter(id => Object.hasOwn(labels, id))
    const runtime = cfg.runtime || (available.includes('codex') ? 'codex' : available[0])
    const update = changes => this.update(cfg.deviceId, changes)
    const canRun = !!cfg.deviceId && available.includes(runtime)
    return [
      { type: 'checkbox', label: 'Pick up accepted contracts automatically', checked: cfg.enabled,
        enabled: cfg.enabled || canRun, click: item => update({ enabled: item.checked, runtime }) },
      { label: 'Contract dispatcher', enabled: !!cfg.deviceId, submenu: [
        { label: 'Agent', submenu: Object.entries(labels).map(([id, name]) => ({
          label: name, type: 'radio', checked: id === runtime, enabled: available.includes(id),
          click: () => update({ runtime: id }),
        })) },
        { label: 'Work folder…', click: async () => {
          const result = await machine.electron.dialog.showOpenDialog({
            title: 'Choose a dedicated folder outside other projects', defaultPath: cfg.root,
            properties: ['openDirectory', 'createDirectory'],
          })
          if (result.canceled || !result.filePaths[0]) return
          const root = machine.fs.realpathSync(result.filePaths[0])
          for (let p = root; ; p = path.dirname(p)) {
            if (machine.fs.existsSync(path.join(p, '.git'))) {
              return machine.say('Choose a folder outside Git repositories', 'Contract work needs its own folder.')
            }
            if (p === path.dirname(p)) break
          }
          update({ root })
        } },
        { label: cfg.root, enabled: false },
        { label: 'Maximum active contracts', submenu: [1, 2, 3].map(n => ({
          label: String(n), type: 'radio', checked: cfg.maxConcurrent === n, click: () => update({ maxConcurrent: n }),
        })) },
        ...dispatcher.active().map(({ id, title }) => ({
          label: 'Stop contract · ' + title, click: () => dispatcher.pause(id),
        })),
        ...dispatcher.paused().map(({ id, title }) => ({
          label: 'Resume contract · ' + title, enabled: cfg.enabled, click: () => { dispatcher.resume(id); void dispatcher.poll() },
        })),
      ] },
    ]
  }
}

module.exports = { ContractPickup }
