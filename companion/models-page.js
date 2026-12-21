const $ = id => document.getElementById(id)
const models = window.chatModels

async function refresh({ loadLocal = true } = {}) {
  const state = await models.state()
  if (!state || state.ok === false) throw new Error('Models settings are unavailable.')
  $('storage').hidden = state.secureStorage
  $('router-key').disabled = !state.secureStorage
  $('router-save').disabled = !state.secureStorage
  $('router-remove').disabled = !state.routerSaved
  $('router-key-state').textContent = state.routerFromEnvironment
    ? 'This computer uses an OpenRouter key from its environment.'
    : state.routerSaved ? 'An OpenRouter key is saved.' : ''
  $('local-remove').disabled = !state.localConfigured
  $('local-key-state').textContent = state.localKeyFromEnvironment
    ? 'The saved URL uses a key from this computer’s environment.'
    : state.localKeySaved ? 'Leave blank to keep the key for the saved URL.' : ''
  if (loadLocal) {
    $('local-url').value = state.local?.baseUrl ?? ''
    $('local-model').value = state.local?.model ?? ''
  }
}

function localInput() {
  return { baseUrl: $('local-url').value, model: $('local-model').value, key: $('local-key').value }
}

async function run(section, action, success, options) {
  const fields = $(section + '-fields')
  const status = $(section + '-status')
  fields.disabled = true
  status.textContent = options?.pending ?? ''
  try {
    const result = await action()
    if (!result?.ok) {
      status.textContent = result?.error || 'Could not update model settings.'
      return
    }
    if (!options?.test) {
      $(section + '-key').value = ''
      await refresh({ loadLocal: section === 'local' })
    }
    status.textContent = success
  } catch {
    status.textContent = 'Could not reach the companion’s model settings.'
  } finally {
    fields.disabled = false
  }
}

$('router-form').addEventListener('submit', event => {
  event.preventDefault()
  void run('router', () => models.saveRouter($('router-key').value), 'OpenRouter key saved.')
})
$('router-remove').addEventListener('click', () => {
  void run('router', () => models.removeRouter(), 'Saved OpenRouter key removed.')
})
$('local-form').addEventListener('submit', event => {
  event.preventDefault()
  void run('local', () => models.saveLocal(localInput()), 'Local model saved.')
})
$('local-test').addEventListener('click', () => {
  if (!$('local-form').reportValidity()) return
  void run('local', () => models.testLocal(localInput()), 'The local model passed the test.', {
    test: true, pending: 'Testing the local model…',
  })
})
$('local-remove').addEventListener('click', () => {
  void run('local', () => models.removeLocal(), 'Local model removed.')
})
refresh().then(() => {
  $('router-fields').disabled = false
  $('local-fields').disabled = false
}).catch(() => { $('load-status').textContent = 'Could not load model settings.' })
