'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const invoke = (name, value) => ipcRenderer.invoke(`desk:${name}`, value);
contextBridge.exposeInMainWorld('doubaoDesktop', Object.freeze({
  getState: () => invoke('get-state'),
  createAccount: value => invoke('create-account', value),
  updateAccount: value => invoke('update-account', value),
  removeAccount: value => invoke('remove-account', value),
  setDensity: value => invoke('set-density', value),
  setTheme: value => invoke('set-theme', value),
  selectAccount: value => invoke('select-account', value),
  showWorkspace: value => invoke('show-workspace', value),
  hideWorkspace: () => invoke('hide-workspace'),
  reloadAccount: value => invoke('reload-account', value),
  openAccountWindow: value => invoke('open-account-window', value),
  clearAccountData: value => invoke('clear-account-data', value),
  chooseDownloadDirectory: () => invoke('choose-download-directory'),
  openDownloadsDirectory: () => invoke('open-downloads-directory'),
  openDataDirectory: () => invoke('open-data-directory'),
  revealDownload: value => invoke('reveal-download', value),
  subscribe: callback => {
    if (typeof callback !== 'function') throw new TypeError('Expected a callback');
    const listener = (_event, value) => callback(value);
    ipcRenderer.on('desk:changed', listener);
    return () => ipcRenderer.removeListener('desk:changed', listener);
  }
}));
