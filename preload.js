const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('studioAPI', {
  listMedia: () => ipcRenderer.invoke('media:list'),

  onMediaChanged: (callback) => {
    if (typeof callback !== 'function') {
      return () => {};
    }
    const listener = (_event, payload) => {
      callback(payload);
    };
    ipcRenderer.on('media:changed', listener);
    return () => {
      ipcRenderer.removeListener('media:changed', listener);
    };
  },

  saveExport: (filename, arrayBuffer) => {
    return ipcRenderer.invoke('media:saveExport', filename, arrayBuffer);
  }
});
