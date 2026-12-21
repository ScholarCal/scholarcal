const { contextBridge, ipcRenderer } = require('electron')
contextBridge.exposeInMainWorld('scholarcal', {
  companion: {
    macCountdown: process.platform === 'darwin',
    state: state => ipcRenderer.send('companion:state', state),
    bubble: (kind, text, card) => ipcRenderer.send('companion:bubble', kind, text, card),
    onReminderOpen: callback => {
      const listener = (_event, card) => callback(card)
      ipcRenderer.on('companion:open-reminder', listener)
      return () => ipcRenderer.off('companion:open-reminder', listener)
    },
    speaking: active => ipcRenderer.send('companion:speaking', active),
    caption: text => ipcRenderer.send('companion:caption', text),
    requestRecording: request => ipcRenderer.send('companion:request-record', request),
    // CMP-008: the panel's "Record this meeting" goes through the same consent dialog as the tray.
    record: requestId => ipcRenderer.send('companion:record', requestId),
    hide: () => ipcRenderer.send('companion:hide'),
    openModels: () => ipcRenderer.send('companion:open-models'),
    resize: height => ipcRenderer.send('companion:resize', height),
    // CMP-023: the chat's file picker takes focus; the panel stays open meanwhile.
    holdOpen: active => ipcRenderer.send('companion:hold-open', Boolean(active)),
    onView: callback => {
      const listener = (_event, view, id) => callback(view, id)
      ipcRenderer.on('companion:view', listener)
      return () => ipcRenderer.off('companion:view', listener)
    },
    // STD-007: flashcards on the robot. The page sends the card to show; the
    // robot reports flips, next and close back through onStudy.
    studyCard: card => ipcRenderer.send('companion:study-card', card),
    onStudy: callback => {
      const listener = (_event, action, flipped, index) => callback(action, flipped, index)
      ipcRenderer.on('companion:study', listener)
      return () => ipcRenderer.off('companion:study', listener)
    },
    onAction: callback => {
      const listener = (_event, action, text) => callback(action, text)
      ipcRenderer.on('companion:action', listener)
      return () => ipcRenderer.off('companion:action', listener)
    },
  },
  // CMP-012: buttons on the local Reconnect page (main checks the sender is that page).
  reconnect: {
    openDesktop: () => ipcRenderer.send('companion:reconnect', 'open'),
    close: () => ipcRenderer.send('companion:reconnect', 'close'),
    resize: height => ipcRenderer.send('companion:reconnect', 'resize', height),
  },
  recording: {
    begin: () => ipcRenderer.send('recording:begin'),
    end: () => ipcRenderer.send('recording:end'),
  },
})
