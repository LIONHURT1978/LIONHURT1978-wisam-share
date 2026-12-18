const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('wisam', {
  selectFiles: () => ipcRenderer.invoke('select-files'),
  readFileChunk: (details) => ipcRenderer.invoke('read-file-chunk', details),
  beginReceivedFile: (details) => ipcRenderer.invoke('begin-received-file', details),
  appendReceivedFile: (details) => ipcRenderer.invoke('append-received-file', details),
  finishReceivedFile: (details) => ipcRenderer.invoke('finish-received-file', details)
});
