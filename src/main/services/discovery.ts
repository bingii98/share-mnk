import Bonjour from 'bonjour-service'
import type { PeerInfo } from '../../shared/types'
import { DEFAULT_PORT, MDNS_SERVICE_TYPE } from '../../shared/types'

export class DiscoveryService {
  private bonjour: InstanceType<typeof Bonjour> | null = null
  private browser: ReturnType<InstanceType<typeof Bonjour>['find']> | null = null
  private peers = new Map<string, PeerInfo>()
  private onUpdate?: (peers: PeerInfo[]) => void

  start(deviceName: string, fingerprint: string, port = DEFAULT_PORT): void {
    this.stop()
    this.bonjour = new Bonjour()

    this.bonjour.publish({
      name: `${deviceName}-${fingerprint.slice(0, 6)}`,
      type: MDNS_SERVICE_TYPE,
      port,
      txt: {
        version: '1',
        name: deviceName,
        fingerprint
      }
    })

    this.browser = this.bonjour.find({ type: MDNS_SERVICE_TYPE })

    this.browser.on('up', (service) => {
      const ipv4 = service.addresses?.find((a) => a.includes('.') && !a.startsWith('127.'))
      const rawHost = ipv4 ?? service.addresses?.[0] ?? service.host ?? ''
      const host = rawHost.replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/\.local\.?$/i, '').trim()
      if (!host) return

      const id = `${host}:${service.port}`
      const peer: PeerInfo = {
        id,
        name: service.name,
        host,
        port: service.port,
        fingerprint: service.txt?.fingerprint as string | undefined
      }
      this.peers.set(id, peer)
      this.emitUpdate()
    })

    this.browser.on('down', (service) => {
      const host = service.addresses?.[0] ?? service.host
      const id = `${host}:${service.port}`
      this.peers.delete(id)
      this.emitUpdate()
    })
  }

  onPeersUpdate(callback: (peers: PeerInfo[]) => void): void {
    this.onUpdate = callback
  }

  getPeers(): PeerInfo[] {
    return Array.from(this.peers.values())
  }

  private emitUpdate(): void {
    this.onUpdate?.(this.getPeers())
  }

  stop(): void {
    this.browser?.stop()
    this.browser = null
    this.bonjour?.destroy()
    this.bonjour = null
    this.peers.clear()
  }
}
