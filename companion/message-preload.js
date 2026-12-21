const { contextBridge, ipcRenderer } = require('electron')
// DEV-027: the "Message an agent" window talks only to the companion's main
// process, which signs with this computer's key. The page never sees a key.
contextBridge.exposeInMainWorld('agentMessages', {
  state: () => ipcRenderer.invoke('agent-messages:state'),
  send: message => ipcRenderer.invoke('agent-messages:send', message),
  openChat: messageId => ipcRenderer.invoke('agent-messages:open-chat', messageId),
  stop: () => ipcRenderer.invoke('agent-messages:stop'),
  onState: callback => {
    const listener = (_event, state) => callback(state)
    ipcRenderer.on('agent-messages:state', listener)
    return () => ipcRenderer.off('agent-messages:state', listener)
  },
})
