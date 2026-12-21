const { contextBridge, ipcRenderer } = require('electron')
// DEV-040: the password goes straight to the companion's main process, which
// checks it with sudo and seals it in the keychain. The page keeps nothing.
contextBridge.exposeInMainWorld('adminSteps', {
  allow: password => ipcRenderer.invoke('admin-steps:allow', password),
  close: () => ipcRenderer.invoke('admin-steps:close'),
})
