import {
  autoLinkAdjacentScreens,
  clusterBounds,
  placeRemoteCluster,
  type PlacementSide
} from './layout-smart'
import type { ScreenBounds, ScreenConfig } from './types'

export interface LayoutViewport {
  minX: number
  minY: number
  scale: number
  pad: number
}

const SNAP_THRESHOLD_PX = 120

export function splitByLocality(screens: ScreenConfig[]): {
  local: ScreenConfig[]
  remote: ScreenConfig[]
} {
  return {
    local: screens.filter((s) => s.isLocal),
    remote: screens.filter((s) => !s.isLocal)
  }
}

export function computeViewport(
  screens: ScreenConfig[],
  width: number,
  height: number,
  pad = 36
): LayoutViewport {
  const box = clusterBounds(screens)
  const totalW = box.w || 1
  const totalH = box.h || 1
  const scale = Math.min((width - pad * 2) / totalW, (height - pad * 2) / totalH)

  return { minX: box.minX, minY: box.minY, scale, pad }
}

export function screenToCanvas(
  screen: ScreenConfig,
  view: LayoutViewport
): { sx: number; sy: number; sw: number; sh: number } {
  return {
    sx: (screen.bounds.x - view.minX) * view.scale + view.pad,
    sy: (screen.bounds.y - view.minY) * view.scale + view.pad,
    sw: screen.bounds.w * view.scale,
    sh: screen.bounds.h * view.scale
  }
}

export function moveRemoteCluster(
  screens: ScreenConfig[],
  dx: number,
  dy: number
): ScreenConfig[] {
  return screens.map((s) =>
    s.isLocal
      ? s
      : {
          ...s,
          bounds: {
            ...s.bounds,
            x: Math.round(s.bounds.x + dx),
            y: Math.round(s.bounds.y + dy)
          }
        }
  )
}

function sideGap(localBox: ReturnType<typeof clusterBounds>, remoteBox: ReturnType<typeof clusterBounds>, side: PlacementSide): number {
  switch (side) {
    case 'right':
      return Math.abs(remoteBox.minX - localBox.maxX)
    case 'left':
      return Math.abs(localBox.minX - remoteBox.maxX)
    case 'bottom':
      return Math.abs(remoteBox.minY - localBox.maxY)
    case 'top':
      return Math.abs(localBox.minY - remoteBox.maxY)
  }
}

export function nearestSnapSide(
  localScreens: ScreenConfig[],
  remoteScreens: ScreenConfig[]
): PlacementSide | null {
  if (localScreens.length === 0 || remoteScreens.length === 0) return null

  const localBox = clusterBounds(localScreens)
  const remoteBox = clusterBounds(remoteScreens)
  const sides: PlacementSide[] = ['right', 'left', 'bottom', 'top']

  let best: PlacementSide | null = null
  let bestGap = Infinity

  for (const side of sides) {
    const gap = sideGap(localBox, remoteBox, side)
    if (gap < bestGap) {
      bestGap = gap
      best = side
    }
  }

  return bestGap <= SNAP_THRESHOLD_PX ? best : null
}

export function snapRemoteToLocals(
  screens: ScreenConfig[],
  preferredSide?: PlacementSide
): ScreenConfig[] {
  const { local, remote } = splitByLocality(screens)
  if (local.length === 0 || remote.length === 0) return screens

  const side = preferredSide ?? nearestSnapSide(local, remote)
  if (!side) return screens

  const merged = placeRemoteCluster(local, remote, 0, side)
  autoLinkAdjacentScreens(merged, 12)
  return merged
}

export function autoArrangeLayout(screens: ScreenConfig[]): ScreenConfig[] {
  const { local, remote } = splitByLocality(screens)
  if (local.length === 0) return screens
  if (remote.length === 0) {
    autoLinkAdjacentScreens(local, 12)
    return local
  }

  const merged = placeRemoteCluster(local, remote)
  autoLinkAdjacentScreens(merged, 12)
  return merged
}

export function rebuildLinks(screens: ScreenConfig[]): ScreenConfig[] {
  const next = screens.map((s) => ({ ...s, links: {} as ScreenConfig['links'] }))
  autoLinkAdjacentScreens(next, 12)
  return next
}

export function linkedEdges(screen: ScreenConfig): Set<string> {
  return new Set(Object.keys(screen.links ?? {}))
}

export function captureRemoteBounds(screens: ScreenConfig[]): Map<string, ScreenBounds> {
  const map = new Map<string, ScreenBounds>()
  for (const s of screens) {
    if (!s.isLocal) map.set(s.id, { ...s.bounds })
  }
  return map
}

export function applyRemoteBounds(
  screens: ScreenConfig[],
  baseline: Map<string, ScreenBounds>,
  dx: number,
  dy: number
): ScreenConfig[] {
  return screens.map((s) => {
    if (s.isLocal) return s
    const start = baseline.get(s.id)
    if (!start) return s
    return {
      ...s,
      bounds: {
        ...s.bounds,
        x: Math.round(start.x + dx),
        y: Math.round(start.y + dy)
      }
    }
  })
}
