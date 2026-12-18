const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('studioAPI', {
  listMedia: () => ipcRenderer.invoke('media:list'),

  onMediaChanged: (callback) => {
    if (typeof callback !== 'function') {
      return () => {};
    }
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('media:changed', listener);
    return () => ipcRenderer.removeListener('media:changed', listener);
  },

  importSprite: (filename, data) => ipcRenderer.invoke('media:importSprite', filename, data),
  downloadImage: (url, folder, baseName) => ipcRenderer.invoke('media:downloadImage', url, folder, baseName),
  pickAudio: () => ipcRenderer.invoke('dialog:pickAudio'),
  pickSprite: () => ipcRenderer.invoke('dialog:pickSprite'),
  pickVideo: () => ipcRenderer.invoke('dialog:pickVideo'),
  externalUrl: (fullPath) => ipcRenderer.invoke('media:externalUrl', fullPath),
  showInFolder: (fullPath) => ipcRenderer.invoke('shell:showItem', fullPath),
  openLink: (url) => ipcRenderer.invoke('shell:openLink', url),
  keepAwake: (on) => ipcRenderer.invoke('power:keepAwake', Boolean(on)),

  layouts: {
    list: () => ipcRenderer.invoke('layouts:list'),
    summaries: () => ipcRenderer.invoke('layouts:summaries'),
    read: (name) => ipcRenderer.invoke('layouts:read', name),
    write: (name, data) => ipcRenderer.invoke('layouts:write', name, data),
    remove: (name) => ipcRenderer.invoke('layouts:delete', name)
  },

  trackInfo: {
    readAll: () => ipcRenderer.invoke('trackInfo:readAll'),
    write: (key, info) => ipcRenderer.invoke('trackInfo:write', key, info)
  },

  queue: {
    read: () => ipcRenderer.invoke('queue:read'),
    write: (jobs) => ipcRenderer.invoke('queue:write', jobs)
  },

  exportFile: {
    begin: (filename) => ipcRenderer.invoke('export:begin', filename),
    write: (id, data, position) => ipcRenderer.invoke('export:write', id, data, position),
    end: (id) => ipcRenderer.invoke('export:end', id),
    abort: (id) => ipcRenderer.invoke('export:abort', id)
  }
});
