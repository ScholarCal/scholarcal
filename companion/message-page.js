// Runs in the "Message an agent" window; message-preload.js exposes window.agentMessages.
const api = window.agentMessages
const $ = id => document.getElementById(id)
const RUNTIME = { 'claude-code': 'Claude Code', codex: 'Codex', openrouter: 'OpenRouter', ollama: 'Ollama', local: 'Local' }
const STATUS = { queued: 'Waiting for the computer', delivered: 'Working…', answered: 'Answered', failed: 'Could not finish', expired: 'Expired, never picked up' }
let state = { devices: [], recent: [], error: null, busy: false, chats: {} }
let thread = null // { id, to, name }

function option(value, label) {
  const el = document.createElement('option')
  el.value = value
  el.textContent = label
  return el
}

function renderTargets() {
  const to = $('to')
  const chosen = to.value
  to.replaceChildren(...state.devices.map(d => option(d.id, d.name + (d.this_device ? ' (this computer)' : '') + (d.online ? '' : ' (offline)'))))
  if (state.devices.some(d => d.id === chosen)) to.value = chosen
  else {
    // Another computer that is online first, since that is the usual ask.
    const first = state.devices.find(d => d.online && !d.this_device) || state.devices[0]
    if (first) to.value = first.id
  }
  renderRuntimes(to.value === chosen ? undefined : null)
}

function runtimeLabel(runtime, includeModel = true) {
  const [provider, model] = /^(ollama|local):(.+)$/.exec(runtime)?.slice(1) ?? [runtime]
  if (!Object.hasOwn(RUNTIME, provider)) return ''
  return model && includeModel ? `${RUNTIME[provider]} · ${model}` : RUNTIME[provider]
}

function syncModelField() {
  const runtime = $('runtime').value
  const field = $('model')
  const local = /^(ollama|local):(.+)$/.exec(runtime)
  if (local) field.value = local[2]
  else if (field.readOnly) field.value = ''
  field.readOnly = Boolean(local)
  field.required = runtime === 'openrouter'
  field.placeholder = field.required ? 'provider/model' : 'Agent default'
  $('send').disabled = !$('to').value || !runtime
}

function renderRuntimes(preferred) {
  const device = state.devices.find(d => d.id === $('to').value)
  const runtime = $('runtime')
  const chosen = preferred === undefined ? runtime.value : preferred
  const agents = (device?.runtimes || []).filter(r => runtimeLabel(r))
  const options = agents.map(r => option(r, runtimeLabel(r)))
  if (!options.length) options.push(option('', 'No agent found on that computer'))
  else if (chosen !== null && !agents.includes(chosen)) options.unshift(option('', 'Choose an available agent'))
  runtime.replaceChildren(...options)
  if (agents.includes(chosen)) runtime.value = chosen
  syncModelField()
  const hint = !device ? 'Add your computers first: open ScholarCal on each one and choose Add this computer.'
    : !agents.length ? `Set up an agent or chat model on ${device.name} to send a message.`
      : !device.online ? `${device.name} is offline. It starts on your message when it is back on, if that is within 24 hours.`
        : 'The agent on the computer you pick starts on your message right away.'
  $('hint').textContent = hint
}

function renderList() {
  const me = state.devices.find(d => d.this_device)?.id
  const items = state.recent.map(message => {
    const li = document.createElement('li')
    const meta = document.createElement('div')
    meta.className = 'meta'
    const who = document.createElement('strong')
    const incoming = message.to.device_id === me && message.from.device_id !== me
    who.textContent = incoming ? `From ${message.from.name}` : `To ${message.to.name}`
    const when = document.createElement('span')
    when.textContent = new Date(message.created_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    const badge = document.createElement('span')
    badge.className = 'badge ' + message.status
    badge.textContent = STATUS[message.status] || message.status
    meta.append(who, when)
    if (message.runtime || message.model) {
      const agent = document.createElement('span')
      agent.textContent = [runtimeLabel(message.runtime, !message.model) || message.runtime, message.model].filter(Boolean).join(' · ')
      meta.append(agent)
    }
    meta.append(badge)
    const text = document.createElement('p')
    text.className = 'text'
    text.textContent = message.body
    li.append(meta, text)
    if (message.reply) {
      const reply = document.createElement('p')
      reply.className = 'reply ' + message.status
      reply.textContent = message.reply
      li.append(reply)
    }
    const actions = document.createElement('div')
    actions.className = 'item-actions'
    // DEV-038: a job that ran on this computer is a chat in the agent's own app.
    const app = state.chats?.[message.id]
    if (app && message.to.device_id === me) {
      const open = document.createElement('button')
      open.type = 'button'
      open.className = 'link'
      open.textContent = `Open chat in ${app}`
      open.addEventListener('click', async () => {
        const result = await api.openChat(message.id)
        $('status').textContent = result?.ok ? '' : (result?.error || 'Could not open the chat.')
      })
      actions.append(open)
    }
    if (!incoming && message.status === 'answered') {
      const more = document.createElement('button')
      more.type = 'button'
      more.className = 'link'
      more.textContent = 'Continue this conversation'
      more.addEventListener('click', () => {
        thread = { id: message.thread_id, to: message.to.device_id, name: message.to.name }
        $('to').value = message.to.device_id
        $('model').value = ''
        renderRuntimes(message.runtime)
        renderThread()
        $('body').focus()
      })
      actions.append(more)
    }
    if (actions.childElementCount) li.append(actions)
    return li
  })
  $('list').replaceChildren(...items)
  $('empty').hidden = items.length > 0
}

function renderThread() {
  $('thread').hidden = !thread
  if (thread) $('thread-text').textContent = `Continuing your conversation with ${thread.name}.`
}

function render(next) {
  state = next || state
  renderTargets()
  renderList()
  renderThread()
  $('stop').hidden = !state.busy
  if (state.error) $('status').textContent = state.error
}

$('to').addEventListener('change', () => { if (thread && thread.to !== $('to').value) thread = null; $('model').value = ''; renderRuntimes(null); renderThread() })
$('runtime').addEventListener('change', () => { $('model').value = ''; syncModelField() })
$('thread-clear').addEventListener('click', () => { thread = null; renderThread() })
$('stop').addEventListener('click', () => api.stop())
$('body').addEventListener('keydown', event => {
  if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) $('form').requestSubmit()
})
$('form').addEventListener('submit', async event => {
  event.preventDefault()
  const body = $('body').value.trim()
  if (!body || !$('runtime').value) return
  const model = $('model').value
  if ($('model').required && !model) {
    $('status').textContent = 'Choose an OpenRouter model.'
    $('model').focus()
    return
  }
  if (model && !/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/.test(model)) {
    $('status').textContent = 'Use a model ID of up to 128 letters, digits, dots, underscores, colons, slashes or hyphens, starting with a letter or digit.'
    $('model').focus()
    return
  }
  $('send').disabled = true
  $('status').textContent = 'Sending…'
  const to = $('to').value
  const result = await api.send({
    to, body, runtime: $('runtime').value || undefined, model: model || undefined,
    threadId: thread?.to === to ? thread.id : undefined,
  })
  $('status').textContent = result.ok ? '' : result.error
  if (result.ok) {
    $('body').value = ''
    $('model').value = ''
  }
  renderRuntimes()
})
api.onState(render)
api.state().then(render)
