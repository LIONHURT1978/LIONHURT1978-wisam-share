const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('wisam', {
  selectFiles: () => ipcRenderer.invoke('select-files'),
  selectFolder: () => ipcRenderer.invoke('select-folder')
});
