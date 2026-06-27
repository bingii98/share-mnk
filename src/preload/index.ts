import { contextBridge, ipcRenderer } from 'electron'
import type { AppStatus, LayoutConfig, LocalNetworkInfo, PeerInfo, SavedConfig } from '../shared/types'

const api = {
  getStatus: (): Promise<AppStatus> => ipcRenderer.invoke('app:get-status'),
  getPlatform: (): Promise<string> => ipcRenderer.invoke('app:get-platform'),
  getConfig: (): Promise<SavedConfig> => ipcRenderer.invoke('app:get-config'),
  getPeers: (): Promise<PeerInfo[]> => ipcRenderer.invoke('app:get-peers'),
  getNetworkInfo: (): Promise<LocalNetworkInfo> => ipcRenderer.invoke('app:get-network-info'),
  rescanPeers: (): Promise<void> => ipcRenderer.invoke('discovery:rescan'),
  saveConfig: (partial: Partial<SavedConfig>): Promise<SavedConfig> =>
    ipcRenderer.invoke('app:save-config', partial),
  saveLayout: (layout: LayoutConfig): Promise<LayoutConfig> =>
    ipcRenderer.invoke('app:save-layout', layout),
  resetLayout: (): Promise<LayoutConfig> => ipcRenderer.invoke('layout:reset'),
  syncLocalLayout: (): Promise<LayoutConfig> => ipcRenderer.invoke('layout:sync-local'),
  checkPermissions: (): Promise<{ accessibility: boolean; inputMonitoring: boolean }> =>
    ipcRenderer.invoke('permissions:check'),
  requestAccessibility: (): Promise<boolean> => ipcRenderer.invoke('permissions:request-accessibility'),
  requestInputMonitoring: (): Promise<boolean> =>
    ipcRenderer.invoke('permissions:request-input-monitoring'),
  onPermissionsUpdate: (
    callback: (permissions: { accessibility: boolean; inputMonitoring: boolean }) => void
  ): (() => void) => {
    const handler = (_: unknown, permissions: { accessibility: boolean; inputMonitoring: boolean }) =>
      callback(permissions)
    ipcRenderer.on('permissions:update', handler)
    return () => ipcRenderer.removeListener('permissions:update', handler)
  },
  connect: (host: string, port?: number): Promise<AppStatus> =>
    ipcRenderer.invoke('network:connect', host, port),
  pair: (code: string): Promise<void> => ipcRenderer.invoke('network:pair', code),
  disconnect: (): Promise<void> => ipcRenderer.invoke('network:disconnect'),
  onStatusUpdate: (callback: (status: AppStatus) => void): (() => void) => {
    const handler = (_: unknown, status: AppStatus): void => callback(status)
    ipcRenderer.on('status:update', handler)
    return () => ipcRenderer.removeListener('status:update', handler)
  },
  onPeersUpdate: (callback: (peers: PeerInfo[]) => void): (() => void) => {
    const handler = (_: unknown, peers: PeerInfo[]) => callback(peers)
    ipcRenderer.on('discovery:peers', handler)
    return () => ipcRenderer.removeListener('discovery:peers', handler)
  },
  onLayoutUpdate: (callback: (layout: LayoutConfig) => void): (() => void) => {
    const handler = (_: unknown, layout: LayoutConfig) => callback(layout)
    ipcRenderer.on('layout:update', handler)
    return () => ipcRenderer.removeListener('layout:update', handler)
  },
  onError: (callback: (message: string) => void): (() => void) => {
    const handler = (_: unknown, message: string) => callback(message)
    ipcRenderer.on('app:error', handler)
    return () => ipcRenderer.removeListener('app:error', handler)
  }
}

contextBridge.exposeInMainWorld('shareMnK', api)

export type ShareMnKApi = typeof api
