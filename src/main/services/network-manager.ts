import { utilityProcess, type UtilityProcess } from 'electron'
import { MessageType, type ProtocolMessage } from '../../shared/protocol'
import { DEFAULT_PORT } from '../../shared/types'
import { debugLog } from './debug-log'

type NetworkWorkerEvent =
  | { type: 'ready' }
  | { type: 'listening'; port: number }
  | { type: 'connecting'; host: string; port: number }
  | { type: 'connected'; peerName: string; fingerprint?: string }
  | { type: 'disconnected'; reason?: string }
  | { type: 'message'; message: ProtocolMessage }
  | { type: 'pairing-required'; code: string }
  | { type: 'awaiting-pair-code' }
  | { type: 'pairing-success'; fingerprint: string }
  | { type: 'pairing-failed'; reason: string }
  | { type: 'error'; message: string }

export class NetworkManager {
  private process: UtilityProcess | null = null
  private connected = false
  private workerReady = false
  private spawned = false
  private pendingCommands: Array<() => void> = []
  private callbacks: {
    onConnected?: (peerName: string, fingerprint?: string) => void
    onDisconnected?: () => void
    onMessage?: (message: ProtocolMessage) => void
    onPairingRequired?: (code: string) => void
    onAwaitingPairCode?: () => void
    onPairingSuccess?: (fingerprint: string) => void
    onPairingFailed?: (reason: string) => void
    onListening?: (port: number) => void
    onConnecting?: (host: string, port: number) => void
    onError?: (message: string) => void
  } = {}

  start(
    workerPath: string,
    role: 'server' | 'client',
    deviceName: string,
    platform: string,
    callbacks: NetworkManager['callbacks'],
    options?: { userDataPath?: string; pinnedFingerprints?: string[] }
  ): void {
    this.callbacks = callbacks
    this.workerReady = false
    this.spawned = false
    this.pendingCommands = []
    this.connected = false

    debugLog('network', 'Starting worker', { workerPath, role, deviceName })

    this.process = utilityProcess.fork(workerPath, [], {
      serviceName: 'sharemnk-network',
      stdio: 'pipe'
    })

    this.process.stdout?.on('data', (chunk) => {
      debugLog('network-worker', chunk.toString().trim())
    })

    this.process.stderr?.on('data', (chunk) => {
      debugLog('network-worker-err', chunk.toString().trim())
    })

    this.process.on('message', (event: NetworkWorkerEvent) => {
      debugLog('network', 'Worker event', event)

      if (event.type === 'ready') {
        this.workerReady = true
        this.flushPending()
        return
      }

      switch (event.type) {
        case 'listening':
          this.callbacks.onListening?.(event.port)
          break
        case 'connecting':
          this.callbacks.onConnecting?.(event.host, event.port)
          break
        case 'connected':
          this.connected = true
          this.callbacks.onConnected?.(event.peerName, event.fingerprint)
          break
        case 'disconnected':
          this.connected = false
          this.callbacks.onDisconnected?.()
          break
        case 'message':
          this.callbacks.onMessage?.(event.message)
          break
        case 'pairing-required':
          this.callbacks.onPairingRequired?.(event.code)
          break
        case 'awaiting-pair-code':
          this.callbacks.onAwaitingPairCode?.()
          break
        case 'pairing-success':
          this.callbacks.onPairingSuccess?.(event.fingerprint)
          break
        case 'pairing-failed':
          this.callbacks.onPairingFailed?.(event.reason)
          break
        case 'error':
          this.callbacks.onError?.(event.message)
          break
      }
    })

    const postInit = (): void => {
      if (this.spawned) return
      debugLog('network', 'Worker spawned, sending init')
      this.spawned = true
      this.process?.postMessage({
        type: 'init',
        role,
        deviceName,
        platform,
        userDataPath: options?.userDataPath,
        pinnedFingerprints: options?.pinnedFingerprints
      })
    }

    this.process.once('spawn', postInit)

    if (this.process.pid) {
      postInit()
    }

    this.process.on('exit', (code) => {
      debugLog('network', 'Worker exited', { code })
      this.workerReady = false
      this.spawned = false
      if (code !== 0) {
        this.callbacks.onError?.(`Network worker exited (code ${code})`)
      }
    })
  }

  private enqueue(fn: () => void): void {
    if (this.workerReady) fn()
    else this.pendingCommands.push(fn)
  }

  private flushPending(): void {
    for (const fn of this.pendingCommands) fn()
    this.pendingCommands = []
  }

  listen(port = DEFAULT_PORT): void {
    debugLog('network', 'listen', { port })
    this.enqueue(() => this.process?.postMessage({ type: 'listen', port }))
  }

  connect(host: string, port = DEFAULT_PORT): void {
    debugLog('network', 'connect', { host, port })
    this.enqueue(() => this.process?.postMessage({ type: 'connect', host, port }))
  }

  send(message: ProtocolMessage): void {
    this.enqueue(() => this.process?.postMessage({ type: 'send', message }))
  }

  pair(code: string): void {
    debugLog('network', 'pair', { codeLength: code.length })
    this.send({ type: MessageType.PAIR, payload: { code } })
  }

  disconnectPeer(): void {
    this.connected = false
    if (this.workerReady) {
      this.process?.postMessage({ type: 'disconnect-peer' })
    }
  }

  isConnected(): boolean {
    return this.connected
  }

  shutdown(): void {
    debugLog('network', 'shutdown')
    this.workerReady = false
    this.spawned = false
    this.pendingCommands = []
    const proc = this.process
    this.process = null
    this.connected = false
    if (proc) {
      try {
        proc.kill()
      } catch {
        // ignore
      }
    }
  }
}
