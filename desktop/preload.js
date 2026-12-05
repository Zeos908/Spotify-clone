'use strict'
// The only bridge between the page and Electron: taskbar play/pause buttons.
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('oto', {
  setPlayback: (state) => ipcRenderer.send('playback', { playing: !!(state && state.playing), hasTrack: !!(state && state.hasTrack) }),
  onCommand: (cb) => {
    ipcRenderer.on('command', (_e, cmd) => {
      if (cmd === 'play-pause' || cmd === 'next' || cmd === 'prev') cb(cmd)
    })
  },
})
