export enum MessageType {
  HELLO = 1,
  HELLO_ACK = 2,
  PAIR = 3,
  PAIR_ACK = 4,
  PAIR_REJECT = 5,
  SCREEN_INFO = 6,
  LAYOUT_SYNC = 7,
  MOUSE_MOVE = 10,
  MOUSE_BTN = 11,
  MOUSE_ABS = 18,
  KEY_DOWN = 12,
  KEY_UP = 13,
  CLIPBOARD = 14,
  FOCUS_SWITCH = 15,
  HEARTBEAT = 16,
  DISCONNECT = 17
}

export interface HelloPayload {
  version: number
  deviceName: string
  platform: string
}

export interface HelloAckPayload {
  version: number
  deviceName: string
  platform: string
  requiresPairing: boolean
}

export interface PairPayload {
  code: string
}

export interface PairAckPayload {
  fingerprint: string
}

export interface ScreenInfoPayload {
  screens: Array<{
    id: string
    name: string
    bounds: { x: number; y: number; w: number; h: number }
  }>
}

export interface LayoutSyncPayload {
  layout: {
    screens: Array<{
      id: string
      name: string
      host?: string
      bounds: { x: number; y: number; w: number; h: number }
      links?: Record<string, string>
    }>
    localScreenId: string
  }
}

export interface MouseMovePayload {
  dx: number
  dy: number
}

export interface MouseAbsPayload {
  relX: number
  relY: number
  targetW: number
  targetH: number
}

export interface MouseBtnPayload {
  button: number
  down: boolean
}

export interface KeyPayload {
  hid: number
  modifiers: number
}

export interface ClipboardPayload {
  text: string
  mime: string
  hash: string
}

export interface FocusSwitchPayload {
  focus: 'local' | 'remote'
  targetScreenId: string
  /** Cursor position relative to the target screen's top-left (portable across peers). */
  cursorRelX?: number
  cursorRelY?: number
  targetW?: number
  targetH?: number
}

export type MessagePayload =
  | HelloPayload
  | HelloAckPayload
  | PairPayload
  | PairAckPayload
  | ScreenInfoPayload
  | LayoutSyncPayload
  | MouseMovePayload
  | MouseBtnPayload
  | KeyPayload
  | ClipboardPayload
  | FocusSwitchPayload
  | Record<string, never>

export interface ProtocolMessage {
  type: MessageType
  payload: MessagePayload
}

export const Modifier = {
  Shift: 1 << 0,
  Ctrl: 1 << 1,
  Alt: 1 << 2,
  Meta: 1 << 3
} as const
