export const PROTOCOL_VERSION = 1
export const DEFAULT_PORT = 24800
export const MDNS_SERVICE_TYPE = 'sharemnk'
export const CLIPBOARD_MAX_BYTES = 1024 * 1024
export const HEARTBEAT_INTERVAL_MS = 5000
export const CLIPBOARD_POLL_MS = 500
export const CLIPBOARD_DEBOUNCE_MS = 300
export const EDGE_THRESHOLD_PX = 2
export const MOUSE_THROTTLE_MS = 8

export type FocusState = 'local' | 'remote'

export type ScreenEdge = 'left' | 'right' | 'top' | 'bottom'

export interface ScreenBounds {
  x: number
  y: number
  w: number
  h: number
}

export interface ScreenLinks {
  left?: string
  right?: string
  top?: string
  bottom?: string
}

export interface ScreenConfig {
  id: string
  name: string
  host?: string
  bounds: ScreenBounds
  links?: ScreenLinks
  isLocal?: boolean
}

export interface LayoutConfig {
  screens: ScreenConfig[]
  localScreenId: string
}

export interface LocalNetworkInfo {
  addresses: string[]
  primaryAddress?: string
  port: number
}

export interface PeerInfo {
  id: string
  name: string
  host: string
  port: number
  fingerprint?: string
  source?: 'mdns' | 'scan'
}

export type ConnectionState =
  | 'disconnected'
  | 'connecting'
  | 'pairing'
  | 'connected'
  | 'error'

export interface AppStatus {
  connectionState: ConnectionState
  focusState: FocusState
  localScreenId: string
  remotePeer?: PeerInfo
  pairingCode?: string
  error?: string
  clipboardSynced?: boolean
}

export interface SavedConfig {
  deviceName: string
  layout: LayoutConfig
  pinnedPeers: Array<{ id: string; fingerprint: string; name: string }>
  autoStart: boolean
}
