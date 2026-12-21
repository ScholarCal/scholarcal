// Each window owns its Touch Bar. The menu bar remains available in other apps.
function attachMacCountdown(win, tray, TouchBar, toggleRecording) {
  let label, button, timer
  if (TouchBar && win.setTouchBar) {
    label = new TouchBar.TouchBarLabel({ label: 'ScholarCal', textColor: '#C9D5EF' })
    button = new TouchBar.TouchBarButton({ label: 'Record meeting…', click: toggleRecording })
    win.setTouchBar(new TouchBar({ items: [label, button] }))
  }

  // CMP-022: while a meeting records, the menu bar and Touch Bar show how long
  // it has run instead of the next-event countdown.
  let recordingSince = 0

  function showRecording(event, busy) {
    const minutes = Math.floor((Date.now() - recordingSince) / 60_000)
    const length = minutes < 1 ? 'REC' : minutes + 'm'
    tray.setTitle?.('● ' + length, { fontType: 'monospacedDigit' })
    tray.setToolTip('ScholarCal is recording · started ' + new Date(recordingSince).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }))
    if (label) {
      label.label = minutes < 1 ? '● Recording' : '● Recording · ' + length
      label.accessibilityLabel = 'ScholarCal is recording, ' + minutes + (minutes === 1 ? ' minute' : ' minutes')
      label.textColor = '#FF8A8A'
      button.label = 'Stop recording'
      button.enabled = !busy
    }
    timer = setTimeout(() => update(event, true, busy), 60_000 - ((Date.now() - recordingSince) % 60_000))
  }

  function update(event, recording, busy) {
    clearTimeout(timer)
    if (recording) {
      if (!recordingSince) recordingSince = Date.now()
      return showRecording(event, busy)
    }
    recordingSince = 0
    const remaining = event?.starts - Date.now()
    const show = typeof event?.title === 'string' && remaining > 0 && remaining <= 3600_000
    const minutes = Math.ceil(remaining / 60_000)
    const countdown = show ? minutes + 'm' : ''
    const title = show ? event.title : ''
    tray.setTitle?.(countdown, { fontType: 'monospacedDigit' })
    tray.setToolTip(show ? title + ' · ' + new Date(event.starts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : 'ScholarCal companion')
    if (label) {
      const characters = Array.from(title)
      const shortTitle = characters.length > 30 ? characters.slice(0, 29).join('') + '…' : title
      label.label = show ? '🗓️ ' + countdown + ' · ' + shortTitle : 'ScholarCal'
      label.accessibilityLabel = show ? title + ', in ' + minutes + (minutes === 1 ? ' minute' : ' minutes') : 'ScholarCal'
      label.textColor = show && minutes <= 5 ? '#CDBBFF' : '#C9D5EF'
      button.label = recording ? 'Stop recording' : 'Record meeting…'
      button.enabled = !busy
    }
    if (show) timer = setTimeout(() => update(event, recording, busy), remaining % 60_000 || 60_000)
  }

  function dispose() {
    clearTimeout(timer)
    if (label && !win.isDestroyed()) win.setTouchBar(null)
  }
  return { update, dispose }
}
module.exports = { attachMacCountdown }
