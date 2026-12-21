// CMP-015: the menu-bar reminder bubble. Main sends the line; a click opens the companion.
const { ipcRenderer } = require('electron')

ipcRenderer.on('tray-bubble:text', (_event, text) => {
  const button = document.getElementById('bubble')
  if (button && typeof text === 'string') button.textContent = text
})
window.addEventListener('DOMContentLoaded', () => {
  document.getElementById('bubble')?.addEventListener('click', () => ipcRenderer.send('companion:tray-bubble-click'))
})
