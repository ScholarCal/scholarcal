const { contextBridge, ipcRenderer } = require('electron')

window.addEventListener('DOMContentLoaded', () => {
  console.log('ScholarCal Electron Preload Loaded')
  reportTheme()
})

// DSK-015: tell the window which theme the page shows (the app's own
// Light/Dark setting adds or removes the "dark" class on <html>), so the
// window around the page matches it.
function reportTheme() {
  const root = document.documentElement
  let last = null
  const send = () => {
    // "System" hands the choice back to the computer's own setting.
    let setting = null
    try { setting = localStorage.getItem('theme') } catch {}
    const theme = setting === 'system' ? 'system' : root.classList.contains('dark') ? 'dark' : 'light'
    if (theme === last) return
    last = theme
    ipcRenderer.send('window:theme', theme)
  }
  send()
  new MutationObserver(send).observe(root, { attributes: true, attributeFilter: ['class'] })
}

contextBridge.exposeInMainWorld('scholarcal', {
  openWallet: (chain, ticket) => ipcRenderer.invoke('wallet:open', chain, ticket),
  accountChanged: userId => ipcRenderer.send('companion:account', userId),
  // DSK-011: Mac only. Opens OAuth sign-in in the person's browser, where Touch ID
  // passkeys work; the result comes back through a scholarcal-desktop:// link.
  ...(process.platform === 'darwin'
    ? { signInExternally: url => ipcRenderer.invoke('auth:open-external', url) }
    : {}),
  recording: {
    begin: () => ipcRenderer.send('recording:begin'),
    end: () => ipcRenderer.send('recording:end'),
  },
})
