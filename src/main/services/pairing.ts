import { createHash, generateKeyPairSync, randomInt } from 'crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import selfsigned from 'selfsigned'
import { app } from 'electron'
import type { SavedConfig } from '../../shared/types'
import { createDefaultLayout } from './layout'

const CONFIG_FILE = 'sharemnk-config.json'

export function getConfigPath(): string {
  return join(app.getPath('userData'), CONFIG_FILE)
}

export function getCertDir(): string {
  const dir = join(app.getPath('userData'), 'certs')
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  return dir
}

export function loadConfig(): SavedConfig {
  const path = getConfigPath()
  if (existsSync(path)) {
    try {
      return JSON.parse(readFileSync(path, 'utf-8')) as SavedConfig
    } catch {
      // fall through
    }
  }

  const deviceName = require('os').hostname()
  return {
    deviceName,
    layout: createDefaultLayout(deviceName),
    pinnedPeers: [],
    autoStart: false
  }
}

export function saveConfig(config: SavedConfig): void {
  writeFileSync(getConfigPath(), JSON.stringify(config, null, 2), 'utf-8')
}

export function generatePairingCode(): string {
  return String(randomInt(100000, 999999))
}

export function hashPairingCode(code: string): string {
  return createHash('sha256').update(code).digest('hex')
}

export interface TlsCredentials {
  key: string
  cert: string
  fingerprint: string
}

export function ensureTlsCredentials(): TlsCredentials {
  const certDir = getCertDir()
  const keyPath = join(certDir, 'server.key')
  const certPath = join(certDir, 'server.crt')

  if (existsSync(keyPath) && existsSync(certPath)) {
    const cert = readFileSync(certPath, 'utf-8')
    return {
      key: readFileSync(keyPath, 'utf-8'),
      cert,
      fingerprint: certFingerprint(cert)
    }
  }

  const attrs = [{ name: 'commonName', value: 'Share MnK' }]
  const pems = selfsigned.generate(attrs, {
    keySize: 2048,
    days: 3650,
    algorithm: 'sha256'
  })

  writeFileSync(keyPath, pems.private, 'utf-8')
  writeFileSync(certPath, pems.cert, 'utf-8')

  return {
    key: pems.private,
    cert: pems.cert,
    fingerprint: certFingerprint(pems.cert)
  }
}

function certFingerprint(certPem: string): string {
  const body = certPem.replace(/-----[^-]+-----/g, '').replace(/\s/g, '')
  return createHash('sha256').update(Buffer.from(body, 'base64')).digest('hex').slice(0, 16)
}

export function isPeerPinned(config: SavedConfig, fingerprint: string): boolean {
  return config.pinnedPeers.some((p) => p.fingerprint === fingerprint)
}

export function pinPeer(config: SavedConfig, id: string, fingerprint: string, name: string): SavedConfig {
  const filtered = config.pinnedPeers.filter((p) => p.id !== id)
  return {
    ...config,
    pinnedPeers: [...filtered, { id, fingerprint, name }]
  }
}

export function hashClipboard(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 16)
}

/** Generate TLS credentials for utilityProcess (no Electron app dependency) */
export function ensureTlsCredentialsAt(userDataPath: string): TlsCredentials {
  const certDir = join(userDataPath, 'certs')
  if (!existsSync(certDir)) mkdirSync(certDir, { recursive: true })

  const keyPath = join(certDir, 'server.key')
  const certPath = join(certDir, 'server.crt')

  if (existsSync(keyPath) && existsSync(certPath)) {
    const cert = readFileSync(certPath, 'utf-8')
    return {
      key: readFileSync(keyPath, 'utf-8'),
      cert,
      fingerprint: certFingerprint(cert)
    }
  }

  const attrs = [{ name: 'commonName', value: 'Share MnK' }]
  const pems = selfsigned.generate(attrs, { keySize: 2048, days: 3650, algorithm: 'sha256' })
  writeFileSync(keyPath, pems.private, 'utf-8')
  writeFileSync(certPath, pems.cert, 'utf-8')
  return { key: pems.private, cert: pems.cert, fingerprint: certFingerprint(pems.cert) }
}
