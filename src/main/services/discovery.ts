import { lookup } from 'dns/promises'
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

    appLog('discovery', 'Starting', {
      addresses: network.addresses,
      primaryAddress: network.primaryAddress,
      port
    })

    const mdnsOptions: Record<string, string | boolean> = { disableIPv6: true }
    if (network.primaryAddress) {
      mdnsOptions.interface = network.primaryAddress
    }

    this.bonjour = new Bonjour(mdnsOptions, (err) => {
      appLog('discovery', 'mDNS error', { error: String(err) })
    })

    const publishHost = network.primaryAddress
    this.bonjour.publish({
      name: `${deviceName}-${fingerprint.slice(0, 6)}`,
      type: MDNS_SERVICE_TYPE,
      port,
      protocol: 'tcp',
      disableIPv6: true,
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
      if (peer) {
        this.addPeer(peer)
        return
      }
      void this.resolveAndAddPeer(service, source)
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

  private addPeer(peer: PeerInfo): void {
    if (peer.fingerprint === this.localFingerprint) return
    if (this.localAddresses.includes(peer.host)) return
    this.peers.set(peer.id, peer)
    this.emitUpdate()
  }

  private async resolveAndAddPeer(service: BonjourService, source: 'mdns'): Promise<void> {
    const host = await this.lookupHost(service)
    if (!host) {
      appLog('discovery', 'Could not resolve mDNS host', {
        name: service.name,
        host: service.host,
        addresses: service.addresses
      })
      return
    }

    const displayName =
      (typeof service.txt?.name === 'string' && service.txt.name) ||
      service.name.replace(/-[a-f0-9]{6}$/i, '')

    this.addPeer({
      id: `${host}:${service.port}`,
      name: displayName,
      host,
      port: service.port,
      fingerprint: typeof service.txt?.fingerprint === 'string' ? service.txt.fingerprint : undefined,
      source
    })
  }

  private async lookupHost(service: BonjourService): Promise<string | null> {
    const fromPacket = service.addresses?.find((a) => isPrivateIPv4(a))
    if (fromPacket) return fromPacket

    const normalized = this.normalizeHostToken(service.host ?? '')
    if (isPrivateIPv4(normalized)) return normalized

    if (!normalized) return null

    const candidates = normalized.includes('.')
      ? [normalized, `${normalized}.local`]
      : [`${normalized}.local`, normalized]

    for (const name of candidates) {
      try {
        const { address } = await lookup(name, { family: 4 })
        if (isPrivateIPv4(address)) return address
      } catch {
        // try next candidate
      }
    }

    return null
  }

  private async runScan(): Promise<void> {
    if (this.scanning || this.localAddresses.length === 0) return

    this.scanning = true
    const generation = ++this.scanGeneration

    try {
      for (const [id, peer] of this.peers) {
        if (peer.source === 'scan') this.peers.delete(id)
      }

      await scanLan(
        this.localAddresses,
        DEFAULT_PORT,
        (peer) => {
          if (generation !== this.scanGeneration) return
          this.addPeer(peer)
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
    const host = this.resolveHostSync(service)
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
    const host = this.resolveHostSync(service) || this.normalizeHostToken(service.host ?? '')
    return `${host}:${service.port}`
  }

  private resolveHostSync(service: BonjourService): string {
    const fromPacket = service.addresses?.find((a) => isPrivateIPv4(a))
    if (fromPacket) return fromPacket

    const normalized = this.normalizeHostToken(service.host ?? '')
    return isPrivateIPv4(normalized) ? normalized : ''
  }

  private normalizeHostToken(raw: string): string {
    return raw.replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/\.local\.?$/i, '').trim()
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
