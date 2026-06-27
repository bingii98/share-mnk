import { connect } from 'net'
import type { PeerInfo } from '../../shared/types'
import { DEFAULT_PORT } from '../../shared/types'
import { isPrivateIPv4 } from './network-info'

const PROBE_TIMEOUT_MS = 350
const BATCH_SIZE = 40

function probePort(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host, port, timeout: PROBE_TIMEOUT_MS })
    const finish = (open: boolean): void => {
      socket.removeAllListeners()
      socket.destroy()
      resolve(open)
    }
    socket.once('connect', () => finish(true))
    socket.once('error', () => finish(false))
    socket.once('timeout', () => finish(false))
  })
}

function subnetHosts(localAddress: string): string[] {
  const parts = localAddress.split('.').map(Number)
  if (parts.length !== 4) return []
  const prefix = `${parts[0]}.${parts[1]}.${parts[2]}`
  const hosts: string[] = []
  for (let i = 1; i <= 254; i++) {
    const ip = `${prefix}.${i}`
    if (ip !== localAddress) hosts.push(ip)
  }
  return hosts
}

export async function scanLan(
  localAddresses: string[],
  port = DEFAULT_PORT,
  onFound?: (peer: PeerInfo) => void,
  shouldCancel?: () => boolean
): Promise<PeerInfo[]> {
  const self = new Set(localAddresses.filter(isPrivateIPv4))
  const targets = new Set<string>()

  for (const addr of self) {
    for (const host of subnetHosts(addr)) {
      targets.add(host)
    }
  }

  const found: PeerInfo[] = []
  const hostList = [...targets]

  for (let i = 0; i < hostList.length; i += BATCH_SIZE) {
    if (shouldCancel?.()) break

    const batch = hostList.slice(i, i + BATCH_SIZE)
    const results = await Promise.all(
      batch.map(async (host) => {
        const open = await probePort(host, port)
        return open ? host : null
      })
    )

    for (const host of results) {
      if (!host) continue
      const peer: PeerInfo = {
        id: `${host}:${port}`,
        name: host,
        host,
        port,
        source: 'scan'
      }
      found.push(peer)
      onFound?.(peer)
    }
  }

  return found
}
