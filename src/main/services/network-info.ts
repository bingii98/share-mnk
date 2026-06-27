import { networkInterfaces } from 'os'
import { DEFAULT_PORT } from '../../shared/types'

export interface LocalNetworkInfo {
  addresses: string[]
  primaryAddress?: string
  port: number
}

export function isPrivateIPv4(ip: string): boolean {
  if (ip.startsWith('127.') || ip.startsWith('169.254.')) return false
  const parts = ip.split('.').map(Number)
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return false
  if (parts[0] === 10) return true
  if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true
  if (parts[0] === 192 && parts[1] === 168) return true
  return false
}

/** Prefer typical home LAN (192.168.x) over virtual/Hyper-V adapters (172.x). */
function addressPriority(ip: string): number {
  const parts = ip.split('.').map(Number)
  if (parts[0] === 192 && parts[1] === 168) return 300
  if (parts[0] === 10) return 200
  if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return 100
  return 0
}

export function getLocalNetworkInfo(port = DEFAULT_PORT): LocalNetworkInfo {
  const addresses: string[] = []

  for (const ifaces of Object.values(networkInterfaces())) {
    if (!ifaces) continue
    for (const iface of ifaces) {
      const isV4 = iface.family === 'IPv4' || iface.family === 4
      if (!isV4 || iface.internal) continue
      if (!isPrivateIPv4(iface.address)) continue
      addresses.push(iface.address)
    }
  }

  const unique = [...new Set(addresses)].sort((a, b) => addressPriority(b) - addressPriority(a))
  return {
    addresses: unique,
    primaryAddress: unique[0],
    port
  }
}
