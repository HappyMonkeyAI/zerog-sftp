const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('sftp', {
  listProfiles: () => ipcRenderer.invoke('profiles:list'),
  localHome: () => ipcRenderer.invoke('local:home'),
  listLocal: (path) => ipcRenderer.invoke('local:list', path),
  mkdirLocal: (path) => ipcRenderer.invoke('local:mkdir', path),
  listDrives: () => ipcRenderer.invoke('local:drives'),
  platform: process.platform,
  listRemote: (target, path) => ipcRenderer.invoke('remote:list', target, path),
  loadFavourites: () => ipcRenderer.invoke('favourites:load'),
  saveFavourites: (file) => ipcRenderer.invoke('favourites:save', file),
  answerPrompt: (answer) => ipcRenderer.invoke('sftp:answer', answer),
  cancel: () => ipcRenderer.invoke('sftp:cancel'),
  onPrompt: (callback) => {
    const handler = (_event, prompt) => callback(prompt);
    ipcRenderer.on('sftp:prompt', handler);
    return () => ipcRenderer.removeListener('sftp:prompt', handler);
  },
  onProgress: (callback) => {
    const handler = (_event, progress) => callback(progress);
    ipcRenderer.on('sftp:progress', handler);
    return () => ipcRenderer.removeListener('sftp:progress', handler);
  },
  mkdir: (target, path) => ipcRenderer.invoke('remote:mkdir', target, path),
  rename: (target, from, to) => ipcRenderer.invoke('remote:rename', target, from, to),
  remove: (target, path, kind) => ipcRenderer.invoke('remote:remove', target, path, kind),
  upload: (target, localPath, remoteDir, kind) => ipcRenderer.invoke('remote:upload', target, localPath, remoteDir, kind),
  download: (target, remotePath, localDir, kind) => ipcRenderer.invoke('remote:download', target, remotePath, localDir, kind),
  downloadThumbnail: (target, remotePath, cacheDir, scope) => ipcRenderer.invoke('sftp:downloadThumbnail', target, remotePath, cacheDir, scope),
  cancelThumbnails: (scope) => ipcRenderer.invoke('sftp:cancelThumbnails', scope),
  localThumbnail: (localPath) => ipcRenderer.invoke('local:thumbnail', localPath),
  updateState: () => ipcRenderer.invoke('updates:state'),
  checkForUpdates: () => ipcRenderer.invoke('updates:check'),
  openReleasePage: () => ipcRenderer.invoke('updates:openRelease'),
  onUpdateState: (callback) => {
    const handler = (_event, state) => callback(state);
    ipcRenderer.on('updates:state', handler);
    return () => ipcRenderer.removeListener('updates:state', handler);
  },
});
