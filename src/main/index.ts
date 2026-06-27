import {
  app,
  BrowserWindow,
  ipcMain,
  globalShortcut,
  Tray,
  Menu,
  nativeImage,
  systemPreferences,
  screen
} from 'electron'
import { join } from 'path'
import { MessageType } from '../shared/protocol'
import type { AppStatus, LayoutConfig, PeerInfo, SavedConfig } from '../shared/types'
import { DEFAULT_PORT } from '../shared/types'
import { ClipboardService } from './services/clipboard'
import { DiscoveryService } from './services/discovery'
import { getLocalNetworkInfo } from './services/network-info'
import { getOppositeEdge } from './services/layout-core'
import {
  buildInputForwardMessage,
  InputManager
} from './services/input-manager'
import {
  createDefaultLayout,
  getScreenById,
  layoutToSyncPayload,
  mergeRemoteScreens,
  autoLinkAdjacentScreens
} from './services/layout'
import { NetworkManager } from './services/network-manager'
import {
  ensureTlsCredentials,
  loadConfig,
  pinPeer,
  saveConfig
} from './services/pairing'
import { debugLog } from './services/debug-log'
import { appLog, installGlobalErrorHandlers } from './services/app-log'
import { ensureWindowsFirewallRules } from './services/firewall-windows'

let mainWindow: BrowserWindow | null = null
let tray: Tray | null = null
let config: SavedConfig
let status: AppStatus
let inputManager: InputManager | null = null
let networkManager: NetworkManager | null = null
let discoveryService: DiscoveryService | null = null
let clipboardService: ClipboardService | null = null
let discoveredPeers: PeerInfo[] = []
let networkRole: 'server' | 'client' = 'server'
let localFingerprint = ''
let isQuitting = false

function workerPath(name: string): string {
  return join(__dirname, `${name}.js`)
}

function startServerNetwork(): void {
  networkManager?.shutdown()
  networkManager = new NetworkManager()
  networkRole = 'server'

  networkManager.start(
    workerPath('network-worker'),
    'server',
    config.deviceName,
    process.platform,
    {
      onListening: (port) => debugLog('main', 'Server listening', { port }),
      onConnecting: (host, port) => {
        setStatus({
          connectionState: 'connecting',
          error: undefined,
          pairingCode: undefined,
          remotePeer: { id: host, name: host, host, port }
        })
      },
      onConnected: handlePeerConnected,
      onDisconnected: handlePeerDisconnected,
      onPairingRequired: (code) => setStatus({ connectionState: 'pairing', pairingCode: code }),
      onAwaitingPairCode: () => setStatus({ connectionState: 'pairing', pairingCode: undefined }),
      onPairingFailed: (reason) => setStatus({ connectionState: 'error', error: reason }),
      onMessage: handleNetworkMessage,
      onError: (message) => setStatus({ connectionState: 'error', error: message })
    },
    {
      userDataPath: app.getPath('userData'),
      pinnedFingerprints: config.pinnedPeers.map((p) => p.fingerprint)
    }
  )

  networkManager.listen(DEFAULT_PORT)
}

function handlePeerConnected(peerName: string, fingerprint?: string, host = '', port = DEFAULT_PORT): void {
  if (fingerprint) {
    config = pinPeer(config, peerName, fingerprint, peerName)
    saveConfig(config)
  }
  setStatus({
    connectionState: 'connected',
    remotePeer: { id: peerName, name: peerName, host, port, fingerprint },
    pairingCode: undefined
  })
  syncLayoutToPeer()
  inputManager?.startCapture()
  clipboardService?.attach(networkManager!, () => {
    setStatus({ clipboardSynced: true })
    setTimeout(() => setStatus({ clipboardSynced: false }), 2000)
  })
  updateTrayMenu()
}

function handlePeerDisconnected(): void {
  inputManager?.setFocusLocal()
  inputManager?.flushModifiers()
  clipboardService?.detach()

  // Only reset when already connected — avoid overwriting error/connecting state
  if (status.connectionState === 'connected') {
    setStatus({
      connectionState: 'disconnected',
      focusState: 'local',
      remotePeer: undefined,
      pairingCode: undefined
    })
    updateTrayMenu()
  }

  if (networkRole === 'client') {
    networkRole = 'server'
  }
}

function broadcastStatus(): void {
  if (!mainWindow?.webContents || mainWindow.isDestroyed()) return
  if (mainWindow.webContents.isLoading()) {
    mainWindow.webContents.once('did-finish-load', () => broadcastStatus())
    return
  }
  mainWindow.webContents.send('status:update', status)
}

function sanitizeHost(host: string): string {
  return host.replace(/[\u200B-\u200D\uFEFF]/g, '').trim()
}

function setStatus(partial: Partial<AppStatus>): void {
  status = { ...status, ...partial }
  broadcastStatus()
}

function initStatus(): AppStatus {
  return {
    connectionState: 'disconnected',
    focusState: 'local',
    localScreenId: config.layout.localScreenId
  }
}

function quitApp(): void {
  if (isQuitting) return
  isQuitting = true
  appLog('main', 'Quitting application')

  shutdown()

  if (tray) {
    tray.destroy()
    tray = null
  }

  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.destroy()
  }

  // Force exit on Windows so installers/updaters can replace locked binaries.
  if (process.platform === 'win32') {
    app.exit(0)
  } else {
    app.quit()
  }
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 960,
    height: 720,
    minWidth: 800,
    minHeight: 600,
    title: 'Share MnK',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL)
    mainWindow.webContents.openDevTools({ mode: 'detach' })
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }

  mainWindow.on('close', (event) => {
    if (process.platform === 'win32' && !isQuitting) {
      event.preventDefault()
      quitApp()
    }
  })

  mainWindow.on('closed', () => {
    mainWindow = null
  })
}

function createTray(): void {
  // No tray on Windows — avoids hidden background processes blocking installers.
  if (process.platform === 'win32') return

  const icon = nativeImage.createEmpty()
  tray = new Tray(icon)
  tray.setToolTip('Share MnK')
  updateTrayMenu()
}

function updateTrayMenu(): void {
  if (!tray) return
  const menu = Menu.buildFromTemplate([
    {
      label: 'Show',
      click: () => mainWindow?.show()
    },
    {
      label: status.connectionState === 'connected' ? 'Disconnect' : 'Connect...',
      click: () => {
        if (status.connectionState === 'connected') {
          disconnect()
        } else {
          mainWindow?.show()
        }
      }
    },
    { type: 'separator' },
    {
      label: `Focus: ${status.focusState === 'local' ? 'Local' : 'Remote'}`,
      enabled: false
    },
    { type: 'separator' },
    {
      label: 'Quit',
      click: () => {
        shutdown()
        quitApp()
      }
    }
  ])
  tray.setContextMenu(menu)
}

function startWorkers(): void {
  try {
    inputManager = new InputManager()
    clipboardService = new ClipboardService()
    discoveryService = new DiscoveryService()
  } catch (err) {
    appLog('main', 'Failed to initialize services', { error: String(err) })
    setStatus({ connectionState: 'error', error: `Startup failed: ${String(err)}` })
    return
  }

  const tls = ensureTlsCredentials()

  discoveryService.onPeersUpdate((peers) => {
    const localIps = new Set(getLocalNetworkInfo(DEFAULT_PORT).addresses)
    discoveredPeers = peers.filter(
      (p) => p.fingerprint !== localFingerprint && !localIps.has(p.host)
    )
    mainWindow?.webContents.send('discovery:peers', discoveredPeers)
  })

  localFingerprint = tls.fingerprint
  discoveryService.start(config.deviceName, tls.fingerprint, DEFAULT_PORT)
  startServerNetwork()

  inputManager.start(workerPath('input-worker'), process.platform, config.layout, {
    onForwardInput: (event) => {
      if (status.focusState !== 'remote' || !networkManager?.isConnected()) return
      const msg = buildInputForwardMessage(event)
      if (msg) networkManager.send(msg)
    },
    onEdgeHit: (edge, targetScreenId, x, y) => {
      if (!networkManager?.isConnected()) return
      const target = getScreenById(config.layout, targetScreenId)
      if (!target || target.isLocal) {
        setStatus({ focusState: 'local' })
        inputManager?.setFocusLocal()
        return
      }

      const entryEdge = getOppositeEdge(edge as 'left' | 'right' | 'top' | 'bottom')
      inputManager?.setFocusRemote(targetScreenId, entryEdge)
      setStatus({ focusState: 'remote' })
      networkManager.send({
        type: MessageType.FOCUS_SWITCH,
        payload: { focus: 'remote', targetScreenId }
      })
      void x
      void y
    },
    onRemoteEdgeHit: (edge, targetScreenId) => {
      const target = getScreenById(config.layout, targetScreenId)
      if (target?.isLocal) {
        inputManager?.setFocusLocal()
        setStatus({ focusState: 'local' })
        networkManager?.send({
          type: MessageType.FOCUS_SWITCH,
          payload: { focus: 'local', targetScreenId: config.layout.localScreenId }
        })
      } else {
        const entryEdge = getOppositeEdge(edge as 'left' | 'right' | 'top' | 'bottom')
        inputManager?.setFocusRemote(targetScreenId, entryEdge)
      }
    },
    onFocusChanged: (focus) => {
      setStatus({ focusState: focus })
      updateTrayMenu()
    },
    onError: (message) => {
      mainWindow?.webContents.send('app:error', message)
    }
  })

  globalShortcut.register('CommandOrControl+Alt+Shift+R', () => {
    inputManager?.setFocusLocal()
    inputManager?.flushModifiers()
    setStatus({ focusState: 'local' })
    networkManager?.send({
      type: MessageType.FOCUS_SWITCH,
      payload: { focus: 'local', targetScreenId: config.layout.localScreenId }
    })
  })
}

function handleNetworkMessage(message: import('../shared/protocol').ProtocolMessage): void {
  switch (message.type) {
    case MessageType.SCREEN_INFO: {
      const payload = message.payload as { screens: Array<{ id: string; name: string; bounds: { x: number; y: number; w: number; h: number } }> }
      const remoteScreens = payload.screens.map((s) => ({
        ...s,
        bounds: s.bounds,
        isLocal: false
      }))
      config.layout = mergeRemoteScreens(config.layout, remoteScreens, status.remotePeer?.host ?? '')
      saveConfig(config)
      inputManager?.updateLayout(config.layout)
      mainWindow?.webContents.send('layout:update', config.layout)
      break
    }
    case MessageType.LAYOUT_SYNC: {
      const payload = message.payload as { layout: LayoutConfig }
      config.layout = payload.layout
      autoLinkAdjacentScreens(config.layout.screens)
      saveConfig(config)
      inputManager?.updateLayout(config.layout)
      mainWindow?.webContents.send('layout:update', config.layout)
      break
    }
    case MessageType.FOCUS_SWITCH: {
      const payload = message.payload as { focus: 'local' | 'remote'; targetScreenId: string }
      if (payload.focus === 'remote') {
        setStatus({ focusState: 'local' })
      } else {
        inputManager?.setFocusLocal()
        setStatus({ focusState: 'local' })
      }
      break
    }
    case MessageType.CLIPBOARD: {
      const payload = message.payload as { text: string; hash: string }
      clipboardService?.handleRemoteClipboard(payload.text, payload.hash)
      break
    }
    case MessageType.MOUSE_MOVE:
    case MessageType.MOUSE_BTN:
    case MessageType.KEY_DOWN:
    case MessageType.KEY_UP:
      inputManager?.handleNetworkMessage(message)
      break
  }
}

function syncLayoutToPeer(): void {
  const screens = screen.getAllDisplays().map((display, index) => ({
    id: `local-${display.id}`,
    name: index === 0 ? config.deviceName : `${config.deviceName} (${index + 1})`,
    bounds: {
      x: display.bounds.x,
      y: display.bounds.y,
      w: display.bounds.width,
      h: display.bounds.height
    }
  }))

  networkManager?.send({
    type: MessageType.SCREEN_INFO,
    payload: { screens }
  })

  networkManager?.send({
    type: MessageType.LAYOUT_SYNC,
    payload: layoutToSyncPayload(config.layout)
  })
}

function disconnect(): void {
  networkManager?.disconnectPeer()
  inputManager?.setFocusLocal()
  clipboardService?.detach()
  setStatus({
    connectionState: 'disconnected',
    focusState: 'local',
    remotePeer: undefined,
    pairingCode: undefined,
    error: undefined
  })
}

function shutdown(): void {
  globalShortcut.unregisterAll()
  discoveryService?.stop()
  clipboardService?.detach()
  networkManager?.shutdown()
  inputManager?.shutdown()
  networkManager = null
  inputManager = null
}

function registerIpc(): void {
  ipcMain.handle('app:get-platform', () => process.platform)
  ipcMain.handle('app:get-status', () => status)
  ipcMain.handle('app:get-config', () => config)
  ipcMain.handle('app:get-peers', () => discoveredPeers)
  ipcMain.handle('app:get-network-info', () => getLocalNetworkInfo(DEFAULT_PORT))
  ipcMain.handle('discovery:rescan', () => {
    discoveryService?.rescan()
  })

  ipcMain.handle('app:save-config', (_e, partial: Partial<SavedConfig>) => {
    config = { ...config, ...partial }
    if (partial.layout) {
      inputManager?.updateLayout(config.layout)
    }
    saveConfig(config)
    return config
  })

  ipcMain.handle('app:save-layout', (_e, layout: LayoutConfig) => {
    config = { ...config, layout }
    autoLinkAdjacentScreens(config.layout.screens)
    saveConfig(config)
    inputManager?.updateLayout(config.layout)
    if (networkManager?.isConnected()) {
      networkManager.send({
        type: MessageType.LAYOUT_SYNC,
        payload: layoutToSyncPayload(config.layout)
      })
    }
    return config.layout
  })

  ipcMain.handle('permissions:check', () => {
    if (process.platform !== 'darwin') {
      return { accessibility: true, inputMonitoring: true }
    }
    return {
      accessibility: systemPreferences.isTrustedAccessibilityClient(false),
      inputMonitoring: systemPreferences.isTrustedAccessibilityClient(false)
    }
  })

  ipcMain.handle('permissions:request-accessibility', () => {
    if (process.platform !== 'darwin') return true
    return systemPreferences.isTrustedAccessibilityClient(true)
  })

  ipcMain.handle('network:connect', (_e, host: string, port = DEFAULT_PORT) => {
    debugLog('main', 'network:connect', { host, port })

    const targetHost = sanitizeHost(host)
    if (!targetHost) {
      setStatus({ connectionState: 'error', error: 'Please enter an IP address or hostname' })
      return status
    }

    if (!networkManager) {
      setStatus({ connectionState: 'error', error: 'Network worker not ready. Restart the app.' })
      return status
    }

    inputManager?.setFocusLocal()
    clipboardService?.detach()

    setStatus({
      connectionState: 'connecting',
      error: undefined,
      pairingCode: undefined,
      remotePeer: { id: targetHost, name: targetHost, host: targetHost, port }
    })
    updateTrayMenu()

    networkRole = 'client'
    networkManager.connect(targetHost, port)
    return status
  })

  ipcMain.handle('network:pair', (_e, code: string) => {
    networkManager?.pair(code)
  })

  ipcMain.handle('network:disconnect', () => {
    disconnect()
  })

  ipcMain.handle('layout:reset', () => {
    config.layout = createDefaultLayout(config.deviceName)
    saveConfig(config)
    inputManager?.updateLayout(config.layout)
    return config.layout
  })
}

app.whenReady().then(() => {
  installGlobalErrorHandlers()
  appLog('main', 'App starting', { platform: process.platform, arch: process.arch })

  config = loadConfig()
  status = initStatus()
  createWindow()
  createTray()
  registerIpc()

  void ensureWindowsFirewallRules(process.execPath)

  try {
    startWorkers()
  } catch (err) {
    appLog('main', 'startWorkers failed', { error: String(err) })
    setStatus({ connectionState: 'error', error: `Startup failed: ${String(err)}` })
  }

  broadcastStatus()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    quitApp()
  }
})

app.on('before-quit', () => {
  if (!isQuitting) isQuitting = true
  shutdown()
  if (tray) {
    tray.destroy()
    tray = null
  }
})
