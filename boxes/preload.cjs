const { contextBridge, ipcRenderer } = require('electron')
contextBridge.exposeInMainWorld('yhwhDesktop', {
  call: (method, args) => ipcRenderer.invoke('box', method, args),
  listen: (callback) => ipcRenderer.on('sync', (_, event) => callback(event)),
  beforeClose: (callback) =>
    ipcRenderer.on('save', async () => {
      try {
        await callback()
        ipcRenderer.send('safe-to-close')
      } catch {}
    }),
})
