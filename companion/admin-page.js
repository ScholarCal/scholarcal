// Runs in the "Allow admin steps" window; admin-preload.js exposes window.adminSteps.
const $ = id => document.getElementById(id)
$('cancel').addEventListener('click', () => window.adminSteps.close())
$('form').addEventListener('submit', async event => {
  event.preventDefault()
  const field = $('password')
  $('allow').disabled = true
  $('status').textContent = 'Checking…'
  const result = await window.adminSteps.allow(field.value)
  field.value = ''
  if (result?.ok) return window.adminSteps.close()
  $('status').textContent = result?.error || 'That did not work. Try again.'
  $('allow').disabled = false
  field.focus()
})
$('password').focus()
