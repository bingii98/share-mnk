import { utilityProcess, type UtilityProcess } from 'electron'
import { MessageType, type ProtocolMessage } from '../../shared/protocol'
import type { LayoutConfig } from '../../shared/types'
import {
  createInputEngine,
  type InputEngineCommand,
  type InputEngineEvent,
  type InputEventPayload
} from './input-engine'

export type { InputEventPayload }

export interface KvmSwitchPayload {
  targetScreenId: string
  isLocal: boolean
  relX: number
  relY: number
  targetW: number
  targetH: number
}

export class InputManager {
  private process: UtilityProcess | null = null
  private engine: ReturnType<typeof createInputEngine> | null = null
  private readonly inProcess = process.platform === 'darwin'
  private workerReady = false
  private pendingCommands: Array<() => void> = []
  private onForwardInput?: (event: InputEventPayload) => void
  private onKvmSwitch?: (payload: KvmSwitchPayload) => void
  private onKvmMove?: (payload: Omit<KvmSwitchPayload, 'targetScreenId' | 'isLocal'>) => void
  private onFocusChanged?: (focus: 'local' | 'remote') => void
  private onError?: (message: string) => void

  start(
    workerPath: string,
    platform: NodeJS.Platform,
    layout: LayoutConfig,
    callbacks: {
      onForwardInput?: (event: InputEventPayload) => void
      onKvmSwitch?: (payload: KvmSwitchPayload) => void
      onKvmMove?: (payload: Omit<KvmSwitchPayload, 'targetScreenId' | 'isLocal'>) => void
      onFocusChanged?: (focus: 'local' | 'remote') => void
      onError?: (message: string) => void
    }
  ): void {
    this.onForwardInput = callbacks.onForwardInput
    this.onKvmSwitch = callbacks.onKvmSwitch
    this.onKvmMove = callbacks.onKvmMove
    this.onFocusChanged = callbacks.onFocusChanged
    this.onError = callbacks.onError
    this.workerReady = false
    this.pendingCommands = []

    if (this.inProcess) {
      this.engine = createInputEngine((event) => this.handleWorkerEvent(event))
      void this.engine.handleCommand({ type: 'init', platform, layout })
      return
    }

    this.process = utilityProcess.fork(workerPath, [], {
      serviceName: 'sharemnk-input'
    })

    this.process.on('message', (event: InputEngineEvent) => {
      this.handleWorkerEvent(event)
    })

    const postInit = (): void => {
      this.process?.postMessage({ type: 'init', platform, layout })
    }

    this.process.on('spawn', postInit)
    if (this.process.pid) {
      postInit()
    }
  }

  private handleWorkerEvent(event: InputEngineEvent): void {
    if (event.type === 'ready') {
      this.workerReady = true
      this.flushPending()
      return
    }

    switch (event.type) {
      case 'input':
        this.onForwardInput?.(event.event)
        break
      case 'kvm-switch':
        this.onKvmSwitch?.({
          targetScreenId: event.targetScreenId,
          isLocal: event.isLocal,
          relX: event.relX,
          relY: event.relY,
          targetW: event.targetW,
          targetH: event.targetH
        })
        break
      case 'kvm-move':
        this.onKvmMove?.({
          relX: event.relX,
          relY: event.relY,
          targetW: event.targetW,
          targetH: event.targetH
        })
        break
      case 'focus-changed':
        this.onFocusChanged?.(event.focus)
        break
      case 'error':
        this.onError?.(event.message)
        break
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

  private dispatch(message: InputEngineCommand): void {
    if (this.engine) {
      void this.engine.handleCommand(message)
      return
    }
    this.enqueue(() => this.process?.postMessage(message))
  }

  startCapture(): void {
    this.dispatch({ type: 'start-capture' })
  }

  stopCapture(): void {
    this.dispatch({ type: 'stop-capture' })
  }

  setFocusLocal(): void {
    this.dispatch({ type: 'set-focus', focus: 'local' })
  }

  injectMouseAbsolute(x: number, y: number): void {
    this.dispatch({ type: 'inject-mouse-abs', x, y })
  }

  updateLayout(layout: LayoutConfig): void {
    this.dispatch({ type: 'update-layout', layout })
  }

  handleNetworkMessage(message: ProtocolMessage): void {
    switch (message.type) {
      case MessageType.MOUSE_MOVE: {
        const { dx, dy } = message.payload as { dx: number; dy: number }
        this.dispatch({ type: 'inject-mouse-move', dx, dy })
        break
      }
      case MessageType.MOUSE_BTN: {
        const { button, down } = message.payload as { button: number; down: boolean }
        this.dispatch({ type: 'inject-mouse-btn', button, down })
        break
      }
      case MessageType.KEY_DOWN: {
        const { hid, modifiers } = message.payload as { hid: number; modifiers: number }
        this.dispatch({ type: 'inject-key', hid, modifiers, down: true })
        break
      }
      case MessageType.KEY_UP: {
        const { hid, modifiers } = message.payload as { hid: number; modifiers: number }
        this.dispatch({ type: 'inject-key', hid, modifiers, down: false })
        break
      }
    }
  }

  flushModifiers(): void {
    this.dispatch({ type: 'flush-modifiers' })
  }

  shutdown(): void {
    this.workerReady = false
    this.pendingCommands = []

    if (this.engine) {
      this.engine.shutdown()
      this.engine = null
      return
    }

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

export function buildMouseAbsMessage(payload: {
  relX: number
  relY: number
  targetW: number
  targetH: number
}): ProtocolMessage {
  return { type: MessageType.MOUSE_ABS, payload }
}
