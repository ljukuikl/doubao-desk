'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const invoke = (name, value) => ipcRenderer.invoke(`desk:${name}`, value);
contextBridge.exposeInMainWorld('doubaoDesktop', Object.freeze({
  getState: () => invoke('get-state'),
  createAccount: value => invoke('create-account', value),
  updateAccount: value => invoke('update-account', value),
  removeAccount: value => invoke('remove-account', value),
  setDensity: value => invoke('set-density', value),
  setSortOrder: value => invoke('set-sort-order', value),
  setTheme: value => invoke('set-theme', value),
  selectAccount: value => invoke('select-account', value),
  setSecondaryAccount: value => invoke('set-secondary-account', value),
  setSplitConfig: value => invoke('set-split-config', value),
  swapSplitAccounts: () => invoke('swap-split-accounts'),
  showWorkspace: value => invoke('show-workspace', value),
  hideWorkspace: () => invoke('hide-workspace'),
  reloadAccount: value => invoke('reload-account', value),
  navigateAccount: value => invoke('navigate-account', value),
  setAccountZoom: value => invoke('set-account-zoom', value),
  hibernateAccount: value => invoke('hibernate-account', value),
  wakeAccount: value => invoke('wake-account', value),
  setMaxActiveViews: value => invoke('set-max-active-views', value),
  saveWorkspacePreset: value => invoke('save-workspace-preset', value),
  applyWorkspacePreset: value => invoke('apply-workspace-preset', value),
  removeWorkspacePreset: value => invoke('remove-workspace-preset', value),
  createBackup: () => invoke('create-backup'),
  restoreBackup: () => invoke('restore-backup'),
  undoRestore: () => invoke('undo-restore'),
  createAutomaticBackup: () => invoke('create-automatic-backup'),
  removeAutomaticBackup: value => invoke('remove-automatic-backup', value),
  openAutomaticBackupsDirectory: () => invoke('open-automatic-backups-directory'),
  restoreAutomaticBackup: value => invoke('restore-automatic-backup', value),
  copyText: value => invoke('copy-text', value),
  openAccountWindow: value => invoke('open-account-window', value),
  clearAccountData: value => invoke('clear-account-data', value),
  chooseDownloadDirectory: () => invoke('choose-download-directory'),
  openDownloadsDirectory: () => invoke('open-downloads-directory'),
  openDataDirectory: () => invoke('open-data-directory'),
  revealDownload: value => invoke('reveal-download', value),
  openDownload: value => invoke('open-download', value),
  retryDownload: value => invoke('retry-download', value),
  resumeDownload: value => invoke('resume-download', value),
  cancelDownload: value => invoke('cancel-download', value),
  removeDownload: value => invoke('remove-download', value),
  clearDownloads: value => invoke('clear-downloads', value),
  subscribe: callback => {
    if (typeof callback !== 'function') throw new TypeError('Expected a callback');
    const listener = (_event, value) => callback(value);
    ipcRenderer.on('desk:changed', listener);
    return () => ipcRenderer.removeListener('desk:changed', listener);
  },
  onShortcut: callback => {
    if (typeof callback !== 'function') throw new TypeError('Expected a callback');
    const listener = (_event, value) => callback(value);
    ipcRenderer.on('desk:shortcut', listener);
    return () => ipcRenderer.removeListener('desk:shortcut', listener);
  }
}));
