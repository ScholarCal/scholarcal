const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('chatModels', {
  state: () => ipcRenderer.invoke('chat-models:state'),
  saveRouter: key => ipcRenderer.invoke('chat-models:save-router', key),
  removeRouter: () => ipcRenderer.invoke('chat-models:remove-router'),
  saveLocal: input => ipcRenderer.invoke('chat-models:save-local', input),
  removeLocal: () => ipcRenderer.invoke('chat-models:remove-local'),
  testLocal: input => ipcRenderer.invoke('chat-models:test-local', input),
})
