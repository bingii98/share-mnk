/// <reference types="node" />

declare const process: NodeJS.Process & {
  parentPort: { postMessage: (msg: unknown) => void; on: (event: string, cb: (msg: unknown) => void) => void }
}

import { connect as tlsConnect, createServer as createTlsServer, type TLSSocket } from 'tls'
import { createFrameDecoder, encodeMessage } from '../../shared/codec'
import {
  MessageType,
  type ProtocolMessage,
  type HelloPayload,
  type HelloAckPayload,
  type PairPayload,
  type PairAckPayload
} from '../../shared/protocol'
import { PROTOCOL_VERSION, HEARTBEAT_INTERVAL_MS, DEFAULT_PORT } from '../../shared/types'
import { createHash, randomInt } from 'crypto'
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'fs'
import { join } from 'path'
import selfsigned from 'selfsigned'

type NetCommand =
  | { type: 'init'; role: 'server' | 'client'; deviceName: string; platform: string; userDataPath?: string; pinnedFingerprints?: string[] }
  | { type: 'listen'; port?: number }
  | { type: 'connect'; host: string; port?: number }
  | { type: 'send'; message: ProtocolMessage }
  | { type: 'disconnect-peer' }
  | { type: 'shutdown' }

type NetEvent =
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

let deviceName = 'ShareMnK'
let platform = process.platform
let socket: TLSSocket | null = null
let server: ReturnType<typeof createTlsServer> | null = null
let heartbeatTimer: ReturnType<typeof setInterval> | null = null
let connectTimer: ReturnType<typeof setTimeout> | null = null
let pairingCode: string | null = null
let pairingCodeHash: string | null = null
let paired = false
let peerName = ''
let pinnedFingerprints: string[] = []
let tlsCreds: { key: string; cert: string; fingerprint: string } | null = null
let outbound = false

const CONNECT_TIMEOUT_MS = 10000

function log(message: string, data?: unknown): void {
  const extra = data !== undefined ? ` ${JSON.stringify(data)}` : ''
  console.log(`[network-worker] ${message}${extra}`)
}

function getCertDir(): string {
  return join(process.env.SHAREMNK_USER_DATA ?? process.cwd(), 'certs')
}

function ensureCertDir(): string {
  const certDir = getCertDir()
  if (!existsSync(certDir)) mkdirSync(certDir, { recursive: true })
  return certDir
}

function generatePairingCode(): string {
  return String(randomInt(100000, 999999))
}

function hashPairingCode(code: string): string {
  return createHash('sha256').update(code).digest('hex')
}

function certFingerprint(certPem: string): string {
  const body = certPem.replace(/-----[^-]+-----/g, '').replace(/\s/g, '')
  return createHash('sha256').update(Buffer.from(body, 'base64')).digest('hex').slice(0, 16)
}

function ensureTlsCredentials(): { key: string; cert: string; fingerprint: string } {
  const certDir = ensureCertDir()
  const keyPath = join(certDir, 'server.key')
  const certPath = join(certDir, 'server.crt')

  if (existsSync(keyPath) && existsSync(certPath)) {
    const cert = readFileSync(certPath, 'utf-8')
    return { key: readFileSync(keyPath, 'utf-8'), cert, fingerprint: certFingerprint(cert) }
  }

  const attrs = [{ name: 'commonName', value: 'Share MnK' }]
  const pems = selfsigned.generate(attrs, { keySize: 2048, days: 3650, algorithm: 'sha256' })
  writeFileSync(keyPath, pems.private, 'utf-8')
  writeFileSync(certPath, pems.cert, 'utf-8')
  return { key: pems.private, cert: pems.cert, fingerprint: certFingerprint(pems.cert) }
}

function getTlsCreds(): { key: string; cert: string; fingerprint: string } {
  if (!tlsCreds) tlsCreds = ensureTlsCredentials()
  return tlsCreds
}

function post(event: NetEvent): void {
  process.parentPort?.postMessage(event)
}

function send(message: ProtocolMessage): void {
  if (!socket || socket.destroyed) return
  socket.write(encodeMessage(message))
}

function clearConnectTimer(): void {
  if (connectTimer) {
    clearTimeout(connectTimer)
    connectTimer = null
  }
}

function startHeartbeat(): void {
  stopHeartbeat()
  heartbeatTimer = setInterval(() => {
    send({ type: MessageType.HEARTBEAT, payload: {} })
  }, HEARTBEAT_INTERVAL_MS)
}

function stopHeartbeat(): void {
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer)
    heartbeatTimer = null
  }
}

function handleMessage(message: ProtocolMessage, inbound: boolean): void {
  log('message', { type: message.type, inbound })

  switch (message.type) {
    case MessageType.HELLO: {
      const payload = message.payload as HelloPayload
      peerName = payload.deviceName
      if (inbound && !paired) {
        pairingCode = generatePairingCode()
        pairingCodeHash = hashPairingCode(pairingCode)
        post({ type: 'pairing-required', code: pairingCode })
      }
      send({
        type: MessageType.HELLO_ACK,
        payload: {
          version: PROTOCOL_VERSION,
          deviceName,
          platform,
          requiresPairing: !paired
        } satisfies HelloAckPayload
      })
      break
    }
    case MessageType.HELLO_ACK: {
      clearConnectTimer()
      const payload = message.payload as HelloAckPayload
      peerName = payload.deviceName
      log('hello_ack', payload)
      if (payload.requiresPairing) {
        post({ type: 'awaiting-pair-code' })
      } else {
        paired = true
        post({ type: 'connected', peerName, fingerprint: getTlsCreds().fingerprint })
        startHeartbeat()
      }
      break
    }
    case MessageType.PAIR: {
      const { code } = message.payload as PairPayload
      if (pairingCodeHash && hashPairingCode(code) === pairingCodeHash) {
        paired = true
        pairingCode = null
        pairingCodeHash = null
        send({
          type: MessageType.PAIR_ACK,
          payload: { fingerprint: getTlsCreds().fingerprint } satisfies PairAckPayload
        })
        post({ type: 'pairing-success', fingerprint: getTlsCreds().fingerprint })
        post({ type: 'connected', peerName, fingerprint: getTlsCreds().fingerprint })
        startHeartbeat()
      } else {
        send({ type: MessageType.PAIR_REJECT, payload: { reason: 'Invalid code' } })
        post({ type: 'pairing-failed', reason: 'Invalid pairing code' })
      }
      break
    }
    case MessageType.PAIR_ACK: {
      clearConnectTimer()
      const payload = message.payload as PairAckPayload
      paired = true
      post({ type: 'pairing-success', fingerprint: payload.fingerprint })
      post({ type: 'connected', peerName, fingerprint: payload.fingerprint })
      startHeartbeat()
      break
    }
    case MessageType.PAIR_REJECT:
      clearConnectTimer()
      post({ type: 'pairing-failed', reason: 'Pairing rejected' })
      break
    case MessageType.HEARTBEAT:
      break
    default:
      post({ type: 'message', message })
  }
}

function attachSocket(sock: TLSSocket, isOutbound: boolean): void {
  if (socket && !socket.destroyed) {
    socket.destroy()
  }

  socket = sock
  outbound = isOutbound
  const decoder = createFrameDecoder()

  sock.on('data', (chunk) => {
    const messages = decoder.push(chunk)
    for (const msg of messages) {
      handleMessage(msg, !isOutbound)
    }
  })

  sock.on('close', () => {
    clearConnectTimer()
    stopHeartbeat()
    paired = false
    post({ type: 'disconnected' })
    socket = null
    outbound = false
  })

  sock.on('error', (err) => {
    clearConnectTimer()
    log('socket error', err.message)
    post({ type: 'error', message: err.message })
  })

  if (isOutbound) {
    send({
      type: MessageType.HELLO,
      payload: {
        version: PROTOCOL_VERSION,
        deviceName,
        platform
      } satisfies HelloPayload
    })
  }
}

function listen(port = DEFAULT_PORT): void {
  if (server) {
    log('already listening', { port })
    return
  }

  const creds = getTlsCreds()
  server = createTlsServer(
    { key: creds.key, cert: creds.cert, minVersion: 'TLSv1.2' },
    (sock) => {
      log('inbound connection')
      attachSocket(sock, false)
    }
  )

  server.listen(port, '0.0.0.0', () => {
    log('listening', { port })
    post({ type: 'listening', port })
  })

  server.on('error', (err) => {
    log('server error', err.message)
    post({ type: 'error', message: err.message })
  })
}

function connect(host: string, port = DEFAULT_PORT): void {
  if (socket && !socket.destroyed) {
    log('closing existing peer connection before reconnect')
    socket.destroy()
    socket = null
  }

  log('connecting', { host, port })
  post({ type: 'connecting', host, port })

  clearConnectTimer()
  connectTimer = setTimeout(() => {
    post({ type: 'error', message: `Connection timeout (${host}:${port})` })
    socket?.destroy()
  }, CONNECT_TIMEOUT_MS)

  const sock = tlsConnect(
    {
      host,
      port,
      rejectUnauthorized: false,
      minVersion: 'TLSv1.2'
    },
    () => {
      log('tls connected', { host, port })
      attachSocket(sock, true)
    }
  )

  sock.on('error', (err) => {
    clearConnectTimer()
    log('connect error', err.message)
    post({ type: 'error', message: `${err.message} (${host}:${port})` })
  })
}

function unwrapCommand(raw: unknown): NetCommand | null {
  if (!raw || typeof raw !== 'object') return null
  if ('data' in raw && raw.data && typeof raw.data === 'object' && 'type' in (raw.data as object)) {
    return raw.data as NetCommand
  }
  if ('type' in raw) return raw as NetCommand
  return null
}

function handleCommand(cmd: NetCommand): void {
  log('command', cmd.type)

  switch (cmd.type) {
    case 'init':
      deviceName = cmd.deviceName
      platform = cmd.platform
      if (cmd.userDataPath) process.env.SHAREMNK_USER_DATA = cmd.userDataPath
      pinnedFingerprints = cmd.pinnedFingerprints ?? []
      tlsCreds = ensureTlsCredentials()
      post({ type: 'ready' })
      break
    case 'listen':
      listen(cmd.port ?? DEFAULT_PORT)
      break
    case 'connect':
      connect(cmd.host, cmd.port ?? DEFAULT_PORT)
      break
    case 'send':
      send(cmd.message)
      break
    case 'disconnect-peer':
      socket?.destroy()
      socket = null
      stopHeartbeat()
      paired = false
      outbound = false
      break
    case 'shutdown':
      socket?.destroy()
      server?.close()
      stopHeartbeat()
      clearConnectTimer()
      process.exit(0)
  }
}

process.parentPort?.on('message', (raw: unknown) => {
  const cmd = unwrapCommand(raw)
  if (cmd) handleCommand(cmd)
  else log('invalid message', raw)
})
