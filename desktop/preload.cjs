const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("cloud", {
  request: (method, args) => ipcRenderer.invoke("cloud", method, args),
});
