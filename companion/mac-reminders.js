// Retain delivered notifications so clicks still work after the banner disappears.
function macReminders(Notification, open) {
  const delivered = new Map()

  function show(card) {
    if (!Notification?.isSupported() || !['event', 'task'].includes(card?.kind) ||
        typeof card.id !== 'string' || !card.id || typeof card.title !== 'string' ||
        !card.title.trim() || !Number.isFinite(card.starts)) return
    const date = new Date(card.starts)
    if (!Number.isFinite(date.getTime()) || card.starts < Date.now() - 60_000) return
    const task = card.kind === 'task'
    const key = card.kind + ':' + card.id
    const schedule = date.toLocaleString(undefined, {
      weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
    })
    post(key, (task ? '🎒 ' : '🗓️ ') + card.title, (task ? 'Due ' : '') + schedule, card)
  }

  function post(key, title, body, card) {
    const alert = new Notification({ title, body, silent: true })
    const forget = () => { if (delivered.get(key) === alert) delivered.delete(key) }
    alert.once('failed', forget)
    alert.once('close', forget)
    alert.once('click', () => {
      if (delivered.get(key) === alert) open(card)
      forget()
    })
    delivered.get(key)?.close()
    delivered.set(key, alert)
    alert.show()
  }

  function clear() {
    const alerts = [...delivered.values()]
    delivered.clear()
    for (const alert of alerts) alert.close()
  }
  function test() {
    if (Notification?.isSupported()) post('test', 'ScholarCal test', '🤖 Your Mac can show calendar reminders here.')
  }
  return { show, test, clear }
}
module.exports = { macReminders }
