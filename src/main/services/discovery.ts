import Bonjour from 'bonjour-service'
import type { PeerInfo } from '../../shared/types'
import { DEFAULT_PORT, MDNS_SERVICE_TYPE } from '../../shared/types'
import { getLocalNetworkInfo, isPrivateIPv4 } from './network-info'
import { scanLan } from './lan-scan'
import { appLog } from './app-log'

type BonjourService = {
  name: string
  host?: string
  port: number
  addresses?: string[]
  txt?: Record<string, unknown>
}

const SCAN_INTERVAL_MS = 45_000

export class DiscoveryService {
  private bonjour: InstanceType<typeof Bonjour> | null = null
  private browser: ReturnType<InstanceType<typeof Bonjour>['find']> | null = null
  private peers = new Map<string, PeerInfo>()
  private onUpdate?: (peers: PeerInfo[]) => void
  private localFingerprint = ''
  private localAddresses: string[] = []
  private scanTimer: ReturnType<typeof setInterval> | null = null
  private scanGeneration = 0
  private scanning = false

  start(deviceName: string, fingerprint: string, port = DEFAULT_PORT): void {
    this.stop()
    this.localFingerprint = fingerprint
    const network = getLocalNetworkInfo(port)
    this.localAddresses = network.addresses

    this.bonjour = new Bonjour(undefined, (err) => {
      appLog('discovery', 'mDNS error', { error: String(err) })
    })

    const publishHost = network.primaryAddress
    this.bonjour.publish({
      name: `${deviceName}-${fingerprint.slice(0, 6)}`,
      type: MDNS_SERVICE_TYPE,
      port,
      protocol: 'tcp',
      ...(publishHost ? { host: publishHost } : {}),
      txt: {
        version: '1',
        name: deviceName,
        fingerprint
      }
    })

    this.browser = this.bonjour.find({ type: MDNS_SERVICE_TYPE, protocol: 'tcp' })

    const handleService = (service: BonjourService, source: 'mdns'): void => {
      const peer = this.serviceToPeer(service, source)
      if (!peer) return
      if (peer.fingerprint === this.localFingerprint) return
      this.peers.set(peer.id, peer)
      this.emitUpdate()
    }

    this.browser.on('up', (service) => handleService(service, 'mdns'))
    this.browser.on('update', (service) => handleService(service, 'mdns'))

    this.browser.on('down', (service) => {
      const id = this.peerId(service)
      const existing = this.peers.get(id)
      if (existing?.source === 'mdns') {
        this.peers.delete(id)
        this.emitUpdate()
      }
    })

    void this.runScan()
    this.scanTimer = setInterval(() => void this.runScan(), SCAN_INTERVAL_MS)
  }

  onPeersUpdate(callback: (peers: PeerInfo[]) => void): void {
    this.onUpdate = callback
  }

  getPeers(): PeerInfo[] {
    return Array.from(this.peers.values())
  }

  rescan(): void {
    void this.runScan()
  }

  private async runScan(): Promise<void> {
    if (this.scanning || this.localAddresses.length === 0) return

    this.scanning = true
    const generation = ++this.scanGeneration

    try {
      // Drop previous scan hits before refreshing.
      for (const [id, peer] of this.peers) {
        if (peer.source === 'scan') this.peers.delete(id)
      }

      await scanLan(
        this.localAddresses,
        DEFAULT_PORT,
        (peer) => {
          if (generation !== this.scanGeneration) return
          if (this.localAddresses.includes(peer.host)) return
          if (peer.fingerprint === this.localFingerprint) return
          this.peers.set(peer.id, peer)
          this.emitUpdate()
        },
        () => generation !== this.scanGeneration
      )
    } finally {
      if (generation === this.scanGeneration) {
        this.scanning = false
        this.emitUpdate()
      }
    }
  }

  private serviceToPeer(service: BonjourService, source: 'mdns'): PeerInfo | null {
    const host = this.resolveHost(service)
    if (!host || !isPrivateIPv4(host)) return null

    const displayName =
      (typeof service.txt?.name === 'string' && service.txt.name) ||
      service.name.replace(/-[a-f0-9]{6}$/i, '')

    return {
      id: `${host}:${service.port}`,
      name: displayName,
      host,
      port: service.port,
      fingerprint: typeof service.txt?.fingerprint === 'string' ? service.txt.fingerprint : undefined,
      source
    }
  }

  private peerId(service: BonjourService): string {
    const host = this.resolveHost(service) || service.host || ''
    return `${host}:${service.port}`
  }

  private resolveHost(service: BonjourService): string {
    const ipv4 =
      service.addresses?.find((a) => isPrivateIPv4(a)) ??
      service.addresses?.find((a) => a.includes('.') && !a.startsWith('127.'))
    const rawHost = ipv4 ?? service.host ?? ''
    return rawHost.replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/\.local\.?$/i, '').trim()
  }

  private emitUpdate(): void {
    const peers = this.getPeers().sort((a, b) => a.name.localeCompare(b.name))
    this.onUpdate?.(peers)
  }

  stop(): void {
    if (this.scanTimer) {
      clearInterval(this.scanTimer)
      this.scanTimer = null
    }
    this.scanGeneration++
    this.scanning = false
    this.browser?.stop()
    this.browser = null
    this.bonjour?.unpublishAll()
    this.bonjour?.destroy()
    this.bonjour = null
    this.peers.clear()
  }
}
