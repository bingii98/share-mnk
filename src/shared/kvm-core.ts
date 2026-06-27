import type { LayoutConfig, ScreenConfig, ScreenEdge } from './types'

/** Barrier uses 1px jump zones on Windows; small zone avoids accidental switches. */
export const JUMP_ZONE_SIZE = 1

export type Direction = ScreenEdge

export function oppositeDirection(dir: Direction): Direction {
  switch (dir) {
    case 'left':
      return 'right'
    case 'right':
      return 'left'
    case 'top':
      return 'bottom'
    case 'bottom':
      return 'top'
  }
}

/** Map cursor position to fraction [0,1] along the shared edge (Barrier mapToFraction). */
export function mapToFraction(screen: ScreenConfig, dir: Direction, x: number, y: number): number {
  const b = screen.bounds
  switch (dir) {
    case 'left':
    case 'right':
      return (y - b.y + 0.5) / b.h
    case 'top':
    case 'bottom':
      return (x - b.x + 0.5) / b.w
  }
}

/** Map fraction to pixel on entry edge of target screen (Barrier mapToPixel + avoidJumpZone). */
export function mapToPixelOnEdge(
  screen: ScreenConfig,
  entryEdge: Direction,
  t: number,
  zone = JUMP_ZONE_SIZE
): { x: number; y: number } {
  const b = screen.bounds
  const clampedT = Math.max(0, Math.min(1, t))

  switch (entryEdge) {
    case 'left':
      return {
        x: b.x + zone,
        y: Math.round(clampedT * b.h - 0.5) + b.y
      }
    case 'right':
      return {
        x: b.x + b.w - 1 - zone,
        y: Math.round(clampedT * b.h - 0.5) + b.y
      }
    case 'top':
      return {
        x: Math.round(clampedT * b.w - 0.5) + b.x,
        y: b.y + zone
      }
    case 'bottom':
      return {
        x: Math.round(clampedT * b.w - 0.5) + b.x,
        y: b.y + b.h - 1 - zone
      }
  }
}

export function getScreenById(layout: LayoutConfig, id: string): ScreenConfig | undefined {
  return layout.screens.find((s) => s.id === id)
}

export function findScreenAt(layout: LayoutConfig, x: number, y: number): ScreenConfig | undefined {
  return layout.screens.find(
    (s) =>
      x >= s.bounds.x &&
      x < s.bounds.x + s.bounds.w &&
      y >= s.bounds.y &&
      y < s.bounds.y + s.bounds.h
  )
}

export function findLocalScreenAt(layout: LayoutConfig, x: number, y: number): ScreenConfig | undefined {
  const hit = findScreenAt(layout, x, y)
  return hit?.isLocal ? hit : undefined
}

/** Find linked neighbor when exiting `dir` (Barrier getNeighbor + mapToPixel). */
export function getNeighborAtEdge(
  layout: LayoutConfig,
  srcId: string,
  dir: Direction,
  x: number,
  y: number
): { screen: ScreenConfig; x: number; y: number } | null {
  const src = getScreenById(layout, srcId)
  if (!src?.links) return null

  const neighborId = src.links[dir]
  if (!neighborId) return null

  const dst = getScreenById(layout, neighborId)
  if (!dst) return null

  const t = mapToFraction(src, dir, x, y)
  const entryEdge = oppositeDirection(dir)
  const pos = mapToPixelOnEdge(dst, entryEdge, t)
  return { screen: dst, x: pos.x, y: pos.y }
}

/** Directions to test when cursor is in a jump zone (Barrier onMouseMovePrimary). */
export function jumpDirections(
  screen: ScreenConfig,
  x: number,
  y: number,
  zone = JUMP_ZONE_SIZE
): Array<{ dir: Direction; probeX: number; probeY: number }> {
  const b = screen.bounds
  const results: Array<{ dir: Direction; probeX: number; probeY: number }> = []

  if (x < b.x + zone) {
    results.push({ dir: 'left', probeX: x - zone, probeY: y })
  } else if (x >= b.x + b.w - zone) {
    results.push({ dir: 'right', probeX: x + zone, probeY: y })
  }

  if (y < b.y + zone) {
    results.push({ dir: 'top', probeX: x, probeY: y - zone })
  } else if (y >= b.y + b.h - zone) {
    results.push({ dir: 'bottom', probeX: x, probeY: y + zone })
  }

  return results
}

export function clampToScreen(screen: ScreenConfig, x: number, y: number): { x: number; y: number } {
  const b = screen.bounds
  return {
    x: Math.max(b.x, Math.min(b.x + b.w - 1, x)),
    y: Math.max(b.y, Math.min(b.y + b.h - 1, y))
  }
}

export function screenCenter(screen: ScreenConfig): { x: number; y: number } {
  return {
    x: screen.bounds.x + Math.floor(screen.bounds.w / 2),
    y: screen.bounds.y + Math.floor(screen.bounds.h / 2)
  }
}

/** Cursor position relative to screen top-left (portable to peer with matching resolution). */
export function toScreenRelative(
  screen: ScreenConfig,
  x: number,
  y: number
): { relX: number; relY: number; w: number; h: number } {
  return {
    relX: x - screen.bounds.x,
    relY: y - screen.bounds.y,
    w: screen.bounds.w,
    h: screen.bounds.h
  }
}

export type KvmSwitchEvent = {
  type: 'switch'
  target: ScreenConfig
  x: number
  y: number
  anchorLocalScreenId?: string
}

export type KvmMoveEvent = {
  type: 'move'
  target: ScreenConfig
  x: number
  y: number
}

export type KvmEvent = KvmSwitchEvent | KvmMoveEvent

/**
 * Barrier-style cursor: single (x,y) in shared layout space, active screen id.
 * @see https://github.com/debauchee/barrier Server::onMouseMovePrimary / onMouseMoveSecondary
 */
export class KvmCursor {
  x = 0
  y = 0
  activeScreenId: string | null = null
  /** Local screen to warp mouse to while controlling a remote screen. */
  anchorLocalScreenId: string | null = null

  resetToLocal(layout: LayoutConfig, osX: number, osY: number): void {
    const local = findLocalScreenAt(layout, osX, osY)
    if (local) {
      this.activeScreenId = local.id
      this.x = osX
      this.y = osY
      this.anchorLocalScreenId = null
    }
  }

  /** Mouse on local (primary) screen — absolute OS coordinates. */
  onPrimaryMove(layout: LayoutConfig, osX: number, osY: number): KvmEvent | null {
    const local = findLocalScreenAt(layout, osX, osY)
    if (!local) return null

    this.activeScreenId = local.id
    this.x = osX
    this.y = osY
    this.anchorLocalScreenId = null

    const jumps = jumpDirections(local, osX, osY)
    if (jumps.length === 0) return null

    for (const { dir } of jumps) {
      const neighbor = getNeighborAtEdge(layout, local.id, dir, osX, osY)
      if (!neighbor) continue

      this.activeScreenId = neighbor.screen.id
      this.x = neighbor.x
      this.y = neighbor.y
      if (neighbor.screen.isLocal) {
        this.anchorLocalScreenId = null
      } else {
        this.anchorLocalScreenId = local.id
      }

      return {
        type: 'switch',
        target: neighbor.screen,
        x: neighbor.x,
        y: neighbor.y,
        anchorLocalScreenId: this.anchorLocalScreenId ?? undefined
      }
    }

    return null
  }

  /** Mouse on remote (secondary) screen — relative deltas accumulated (Barrier onMouseMoveSecondary). */
  onSecondaryMove(layout: LayoutConfig, dx: number, dy: number): KvmEvent | null {
    if (!this.activeScreenId) return null

    const active = getScreenById(layout, this.activeScreenId)
    if (!active) return null

    const xOld = this.x
    const yOld = this.y
    this.x += dx
    this.y += dy

    const b = active.bounds
    let dir: Direction | null = null
    if (this.x < b.x) dir = 'left'
    else if (this.x > b.x + b.w - 1) dir = 'right'
    else if (this.y < b.y) dir = 'top'
    else if (this.y > b.y + b.h - 1) dir = 'bottom'

    if (!dir) {
      return { type: 'move', target: active, x: this.x, y: this.y }
    }

    const neighbor = getNeighborAtEdge(layout, active.id, dir, this.x, this.y)
    if (neighbor) {
      this.activeScreenId = neighbor.screen.id
      this.x = neighbor.x
      this.y = neighbor.y
      if (neighbor.screen.isLocal) {
        this.anchorLocalScreenId = null
      }

      return {
        type: 'switch',
        target: neighbor.screen,
        x: neighbor.x,
        y: neighbor.y,
        anchorLocalScreenId: this.anchorLocalScreenId ?? undefined
      }
    }

    const clamped = clampToScreen(active, xOld + dx, yOld + dy)
    this.x = clamped.x
    this.y = clamped.y
    return { type: 'move', target: active, x: this.x, y: this.y }
  }

  warpAnchor(layout: LayoutConfig): { x: number; y: number } | null {
    const anchorId = this.anchorLocalScreenId ?? layout.localScreenId
    const anchor = getScreenById(layout, anchorId)
    if (!anchor) return null
    return screenCenter(anchor)
  }
}
