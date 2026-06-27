import type { ScreenConfig } from './types'

export interface ClusterBounds {
  minX: number
  minY: number
  maxX: number
  maxY: number
  w: number
  h: number
}

export function clusterBounds(screens: ScreenConfig[]): ClusterBounds {
  if (screens.length === 0) {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0, w: 0, h: 0 }
  }

  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity

  for (const s of screens) {
    minX = Math.min(minX, s.bounds.x)
    minY = Math.min(minY, s.bounds.y)
    maxX = Math.max(maxX, s.bounds.x + s.bounds.w)
    maxY = Math.max(maxY, s.bounds.y + s.bounds.h)
  }

  return { minX, minY, maxX, maxY, w: maxX - minX, h: maxY - minY }
}

function rangesOverlap(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd && bStart < aEnd
}

/** Rebuild edge links when screens touch (same logic as KVM tools). */
export function autoLinkAdjacentScreens(screens: ScreenConfig[], threshold = 5): void {
  for (const a of screens) {
    a.links = {}
    for (const b of screens) {
      if (a.id === b.id) continue

      const aRight = a.bounds.x + a.bounds.w
      const bRight = b.bounds.x + b.bounds.w
      const aBottom = a.bounds.y + a.bounds.h
      const bBottom = b.bounds.y + b.bounds.h

      if (
        Math.abs(aRight - b.bounds.x) <= threshold &&
        rangesOverlap(a.bounds.y, aBottom, b.bounds.y, bBottom)
      ) {
        a.links.right = b.id
      }
      if (
        Math.abs(bRight - a.bounds.x) <= threshold &&
        rangesOverlap(a.bounds.y, aBottom, b.bounds.y, bBottom)
      ) {
        a.links.left = b.id
      }
      if (
        Math.abs(aBottom - b.bounds.y) <= threshold &&
        rangesOverlap(a.bounds.x, aRight, b.bounds.x, bRight)
      ) {
        a.links.bottom = b.id
      }
      if (
        Math.abs(bBottom - a.bounds.y) <= threshold &&
        rangesOverlap(a.bounds.x, aRight, b.bounds.x, bRight)
      ) {
        a.links.top = b.id
      }
    }
  }
}

export type PlacementSide = 'right' | 'left' | 'bottom' | 'top'

/** Score how well two clusters align when placed on a given side (higher = better). */
function alignmentScore(localBox: ClusterBounds, remoteBox: ClusterBounds, side: PlacementSide): number {
  switch (side) {
    case 'right':
    case 'left':
      return Math.min(localBox.h, remoteBox.h)
    case 'bottom':
    case 'top':
      return Math.min(localBox.w, remoteBox.w)
  }
}

function offsetForSide(
  localBox: ClusterBounds,
  remoteBox: ClusterBounds,
  side: PlacementSide,
  gap: number
): { x: number; y: number } {
  switch (side) {
    case 'right':
      return {
        x: localBox.maxX + gap - remoteBox.minX,
        y: localBox.minY - remoteBox.minY
      }
    case 'left':
      return {
        x: localBox.minX - gap - remoteBox.maxX,
        y: localBox.minY - remoteBox.minY
      }
    case 'bottom':
      return {
        x: localBox.minX - remoteBox.minX,
        y: localBox.maxY + gap - remoteBox.minY
      }
    case 'top':
      return {
        x: localBox.minX - remoteBox.minX,
        y: localBox.minY - gap - remoteBox.maxY
      }
  }
}

function pickBestSide(localBox: ClusterBounds, remoteBox: ClusterBounds): PlacementSide {
  const sides: PlacementSide[] = ['right', 'left', 'bottom', 'top']
  let best: PlacementSide = 'right'
  let bestScore = -1

  for (const side of sides) {
    const score = alignmentScore(localBox, remoteBox, side)
    if (score > bestScore) {
      bestScore = score
      best = side
    }
  }

  return best
}

/**
 * Place remote screens next to local cluster, preserving each machine's internal layout.
 * Picks the side (right/left/bottom/top) with the best edge overlap for mouse crossing.
 */
export function placeRemoteCluster(
  localScreens: ScreenConfig[],
  remoteScreens: ScreenConfig[],
  gap = 0,
  preferredSide?: PlacementSide
): ScreenConfig[] {
  if (remoteScreens.length === 0) return localScreens.map((s) => ({ ...s }))
  if (localScreens.length === 0) return remoteScreens.map((s) => ({ ...s }))

  const localBox = clusterBounds(localScreens)
  const remoteBox = clusterBounds(remoteScreens)
  const side = preferredSide ?? pickBestSide(localBox, remoteBox)
  const { x: dx, y: dy } = offsetForSide(localBox, remoteBox, side, gap)

  const placedRemote = remoteScreens.map((s) => ({
    ...s,
    bounds: {
      x: s.bounds.x + dx,
      y: s.bounds.y + dy,
      w: s.bounds.w,
      h: s.bounds.h
    }
  }))

  return [...localScreens.map((s) => ({ ...s })), ...placedRemote]
}

/** Match remote screens from saved layout by host + resolution when reconnecting. */
export function remapRemoteScreens(
  detected: ScreenConfig[],
  savedRemote: ScreenConfig[],
  remoteHost: string
): ScreenConfig[] {
  if (savedRemote.length === 0) return detected

  const used = new Set<string>()
  return detected.map((screen) => {
    const match = savedRemote.find(
      (s) =>
        !used.has(s.id) &&
        s.host === remoteHost &&
        s.bounds.w === screen.bounds.w &&
        s.bounds.h === screen.bounds.h
    )
    if (match) {
      used.add(match.id)
      return { ...screen, name: match.name }
    }
    return screen
  })
}
