const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('hnnsharePrompt', {
  options: () => ipcRenderer.invoke('prompt:options'),
  submit: value => ipcRenderer.invoke('prompt:submit', value),
})
