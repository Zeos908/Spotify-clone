'use strict'
const { app, BrowserWindow, Menu, nativeImage, protocol, screen, session, shell, ipcMain } = require('electron')
const path = require('node:path')
const fs = require('node:fs')

const APP_DIR = path.join(__dirname, 'app')
const ASSETS = path.join(__dirname, 'assets')
const ORIGIN = 'app://oto'

// Tests point this at a throwaway folder.
if (process.env.OTO_USER_DATA) app.setPath('userData', process.env.OTO_USER_DATA)

if (!app.requestSingleInstanceLock()) {
  app.quit()
  process.exit(0)
}

app.setAppUserModelId('com.oto.player')

// A private, secure origin for the app's pages so storage and blob: URLs behave
// like a normal website and nothing else can reach the files.
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }])

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
}

function serveApp() {
  protocol.handle('app', async (request) => {
    const url = new URL(request.url)
    if (url.host !== 'oto') return new Response('Not found', { status: 404 })
    const rel = decodeURIComponent(url.pathname).replace(/^\/+/, '') || 'index.html'
    const file = path.normalize(path.join(APP_DIR, rel))
    if (!file.startsWith(APP_DIR + path.sep)) return new Response('Not found', { status: 404 })
    try {
      const data = await fs.promises.readFile(file)
      return new Response(data, {
        headers: { 'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'x-content-type-options': 'nosniff' },
      })
    } catch {
      return new Response('Not found', { status: 404 })
    }
  })
}

// ---------------------------------------------------------------- window size and position
const stateFile = () => path.join(app.getPath('userData'), 'window-state.json')
function loadWindowState() {
  try {
    const s = JSON.parse(fs.readFileSync(stateFile(), 'utf8'))
    const visible = screen.getAllDisplays().some((d) => {
      const a = d.workArea
      return s.x < a.x + a.width - 100 && s.x + s.width > a.x + 100 && s.y >= a.y - 20 && s.y < a.y + a.height - 100
    })
    if (visible && s.width >= 800 && s.height >= 560) return s
  } catch {}
  return { width: 1280, height: 820, maximized: false }
}
function saveWindowState(win) {
  try {
    const b = win.getNormalBounds()
    fs.writeFileSync(stateFile(), JSON.stringify({ ...b, maximized: win.isMaximized() }))
  } catch {}
}

// ---------------------------------------------------------------- taskbar buttons (Windows)
const thumbIcon = (name) => nativeImage.createFromPath(path.join(ASSETS, 'thumbar', `${name}.png`))
function setThumbar(win, { playing = false, hasTrack = false } = {}) {
  if (process.platform !== 'win32' || win.isDestroyed()) return
  try {
    const flags = hasTrack ? [] : ['disabled']
    win.setThumbarButtons([
      { tooltip: 'Previous', icon: thumbIcon('prev'), flags, click: () => win.webContents.send('command', 'prev') },
      { tooltip: playing ? 'Pause' : 'Play', icon: thumbIcon(playing ? 'pause' : 'play'), flags, click: () => win.webContents.send('command', 'play-pause') },
      { tooltip: 'Next', icon: thumbIcon('next'), flags, click: () => win.webContents.send('command', 'next') },
    ])
  } catch {}
}

// ---------------------------------------------------------------- main window
let win = null

function createWindow() {
  const state = loadWindowState()
  win = new BrowserWindow({
    x: state.x,
    y: state.y,
    width: state.width,
    height: state.height,
    minWidth: 800,
    minHeight: 560,
    title: 'Oto',
    backgroundColor: '#000000',
    show: false,
    icon: path.join(ASSETS, process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#000000', symbolColor: '#b3b3b3', height: 40 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
      autoplayPolicy: 'no-user-gesture-required',
    },
  })
  if (state.maximized) win.maximize()

  win.once('ready-to-show', () => {
    win.show()
    setThumbar(win)
  })
  win.on('close', () => saveWindowState(win))
  win.on('closed', () => (win = null))

  // Only ever show the app itself.
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(ORIGIN + '/')) e.preventDefault()
  })
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })

  win.loadURL(`${ORIGIN}/index.html`)
}

ipcMain.on('playback', (e, state) => {
  const w = BrowserWindow.fromWebContents(e.sender)
  if (w) setThumbar(w, state)
})

app.on('second-instance', () => {
  if (!win) return
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
})

app.on('web-contents-created', (_e, contents) => {
  contents.on('will-attach-webview', (e) => e.preventDefault())
})

app.whenReady().then(() => {
  Menu.setApplicationMenu(null)
  session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => cb(['persistent-storage', 'fullscreen', 'clipboard-sanitized-write'].includes(permission)))
  serveApp()
  createWindow()
  app.on('activate', () => BrowserWindow.getAllWindows().length === 0 && createWindow())
})

app.on('window-all-closed', () => app.quit())
