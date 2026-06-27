import { utilityProcess, type UtilityProcess } from 'electron'
import { MessageType, type ProtocolMessage } from '../../shared/protocol'
import type { LayoutConfig } from '../../shared/types'

type InputWorkerEvent =
  | { type: 'ready' }
  | { type: 'error'; message: string }
  | { type: 'input'; event: InputEventPayload }
  | { type: 'edge-hit'; edge: string; targetScreenId: string; x: number; y: number }
  | { type: 'remote-edge-hit'; edge: string; targetScreenId: string }
  | { type: 'focus-changed'; focus: 'local' | 'remote' }

interface InputEventPayload {
  kind: 'mouse-move' | 'mouse-btn' | 'key-down' | 'key-up'
  dx?: number
  dy?: number
  button?: number
  down?: boolean
  hid?: number
  modifiers?: number
}

export class InputManager {
  private process: UtilityProcess | null = null
  private workerReady = false
  private pendingCommands: Array<() => void> = []
  private onForwardInput?: (event: InputEventPayload) => void
  private onEdgeHit?: (edge: string, targetScreenId: string, x: number, y: number) => void
  private onRemoteEdgeHit?: (edge: string, targetScreenId: string) => void
  private onFocusChanged?: (focus: 'local' | 'remote') => void
  private onError?: (message: string) => void

  start(
    workerPath: string,
    platform: NodeJS.Platform,
    layout: LayoutConfig,
    callbacks: {
      onForwardInput?: (event: InputEventPayload) => void
      onEdgeHit?: (edge: string, targetScreenId: string, x: number, y: number) => void
      onRemoteEdgeHit?: (edge: string, targetScreenId: string) => void
      onFocusChanged?: (focus: 'local' | 'remote') => void
      onError?: (message: string) => void
    }
  ): void {
    this.onForwardInput = callbacks.onForwardInput
    this.onEdgeHit = callbacks.onEdgeHit
    this.onRemoteEdgeHit = callbacks.onRemoteEdgeHit
    this.onFocusChanged = callbacks.onFocusChanged
    this.onError = callbacks.onError
    this.workerReady = false
    this.pendingCommands = []

    this.process = utilityProcess.fork(workerPath, [], {
      serviceName: 'sharemnk-input'
    })

    this.process.on('message', (event: InputWorkerEvent) => {
      if (event.type === 'ready') {
        this.workerReady = true
        this.flushPending()
        return
      }

      switch (event.type) {
        case 'input':
          this.onForwardInput?.(event.event)
          break
        case 'edge-hit':
          this.onEdgeHit?.(event.edge, event.targetScreenId, event.x, event.y)
          break
        case 'remote-edge-hit':
          this.onRemoteEdgeHit?.(event.edge, event.targetScreenId)
          break
        case 'focus-changed':
          this.onFocusChanged?.(event.focus)
          break
        case 'error':
          this.onError?.(event.message)
          break
      }
    })

    const postInit = (): void => {
      this.process?.postMessage({ type: 'init', platform, layout })
    }

    this.process.on('spawn', postInit)
    if (this.process.pid) {
      postInit()
    }
  }

  private enqueue(fn: () => void): void {
    if (this.workerReady) fn()
    else this.pendingCommands.push(fn)
  }

  private flushPending(): void {
    for (const fn of this.pendingCommands) fn()
    this.pendingCommands = []
  }

  private post(message: unknown): void {
    this.enqueue(() => this.process?.postMessage(message))
  }

  startCapture(): void {
    this.post({ type: 'start-capture' })
  }

  stopCapture(): void {
    this.post({ type: 'stop-capture' })
  }

  setFocusLocal(): void {
    this.post({ type: 'set-focus', focus: 'local' })
  }

  setFocusRemote(remoteScreenId: string, entryEdge: string): void {
    this.post({
      type: 'set-focus',
      focus: 'remote',
      remoteScreenId,
      entryEdge
    })
  }

  updateLayout(layout: LayoutConfig): void {
    this.post({ type: 'update-layout', layout })
  }

  handleNetworkMessage(message: ProtocolMessage): void {
    switch (message.type) {
      case MessageType.MOUSE_MOVE: {
        const { dx, dy } = message.payload as { dx: number; dy: number }
        this.post({ type: 'inject-mouse-move', dx, dy })
        break
      }
      case MessageType.MOUSE_BTN: {
        const { button, down } = message.payload as { button: number; down: boolean }
        this.post({ type: 'inject-mouse-btn', button, down })
        break
      }
      case MessageType.KEY_DOWN: {
        const { hid, modifiers } = message.payload as { hid: number; modifiers: number }
        this.post({ type: 'inject-key', hid, modifiers, down: true })
        break
      }
      case MessageType.KEY_UP: {
        const { hid, modifiers } = message.payload as { hid: number; modifiers: number }
        this.post({ type: 'inject-key', hid, modifiers, down: false })
        break
      }
    }
  }

  flushModifiers(): void {
    this.post({ type: 'flush-modifiers' })
  }

  shutdown(): void {
    this.workerReady = false
    this.pendingCommands = []
    const proc = this.process
    this.process = null
    if (proc) {
      try {
        proc.kill()
      } catch {
        // ignore
      }
    }
  }
}

export function buildInputForwardMessage(event: InputEventPayload): ProtocolMessage | null {
  switch (event.kind) {
    case 'mouse-move':
      if (event.dx === undefined || event.dy === undefined) return null
      return { type: MessageType.MOUSE_MOVE, payload: { dx: event.dx, dy: event.dy } }
    case 'mouse-btn':
      return {
        type: MessageType.MOUSE_BTN,
        payload: { button: event.button ?? 0, down: event.down ?? true }
      }
    case 'key-down':
      return {
        type: MessageType.KEY_DOWN,
        payload: { hid: event.hid ?? 0, modifiers: event.modifiers ?? 0 }
      }
    case 'key-up':
      return {
        type: MessageType.KEY_UP,
        payload: { hid: event.hid ?? 0, modifiers: event.modifiers ?? 0 }
      }
    default:
      return null
  }
}

export type { InputEventPayload }
