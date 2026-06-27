import type { LayoutConfig, ScreenConfig, ScreenEdge } from '../../shared/types'
import { EDGE_THRESHOLD_PX } from '../../shared/types'

export function mergeRemoteScreens(
  layout: LayoutConfig,
  remoteScreens: ScreenConfig[],
  remoteHost: string
): LayoutConfig {
  const localScreens = layout.screens.filter((s) => s.isLocal)
  const remote = remoteScreens.map((s) => ({
    ...s,
    host: remoteHost,
    isLocal: false
  }))

  const screens = [...localScreens, ...remote]
  autoLinkAdjacentScreens(screens)
  return { ...layout, screens }
}

export function autoLinkAdjacentScreens(screens: ScreenConfig[]): void {
  for (const a of screens) {
    a.links = {}
    for (const b of screens) {
      if (a.id === b.id) continue

      const aRight = a.bounds.x + a.bounds.w
      const bRight = b.bounds.x + b.bounds.w
      const aBottom = a.bounds.y + a.bounds.h
      const bBottom = b.bounds.y + b.bounds.h

      if (Math.abs(aRight - b.bounds.x) <= 5 && rangesOverlap(a.bounds.y, aBottom, b.bounds.y, bBottom)) {
        a.links.right = b.id
      }
      if (Math.abs(bRight - a.bounds.x) <= 5 && rangesOverlap(a.bounds.y, aBottom, b.bounds.y, bBottom)) {
        a.links.left = b.id
      }
      if (Math.abs(aBottom - b.bounds.y) <= 5 && rangesOverlap(a.bounds.x, aRight, b.bounds.x, bRight)) {
        a.links.bottom = b.id
      }
      if (Math.abs(bBottom - a.bounds.y) <= 5 && rangesOverlap(a.bounds.x, aRight, b.bounds.x, bRight)) {
        a.links.top = b.id
      }
    }
  }
}

function rangesOverlap(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd && bStart < aEnd
}

export function getScreenById(layout: LayoutConfig, id: string): ScreenConfig | undefined {
  return layout.screens.find((s) => s.id === id)
}

export function getLocalScreen(layout: LayoutConfig): ScreenConfig | undefined {
  return getScreenById(layout, layout.localScreenId)
}

export function detectEdgeHit(
  layout: LayoutConfig,
  screenId: string,
  x: number,
  y: number
): { edge: ScreenEdge; targetScreenId: string } | null {
  const scr = getScreenById(layout, screenId)
  if (!scr?.links) return null

  const relX = x - scr.bounds.x
  const relY = y - scr.bounds.y

  if (relX <= EDGE_THRESHOLD_PX && scr.links.left) {
    return { edge: 'left', targetScreenId: scr.links.left }
  }
  if (relX >= scr.bounds.w - EDGE_THRESHOLD_PX && scr.links.right) {
    return { edge: 'right', targetScreenId: scr.links.right }
  }
  if (relY <= EDGE_THRESHOLD_PX && scr.links.top) {
    return { edge: 'top', targetScreenId: scr.links.top }
  }
  if (relY >= scr.bounds.h - EDGE_THRESHOLD_PX && scr.links.bottom) {
    return { edge: 'bottom', targetScreenId: scr.links.bottom }
  }

  return null
}

export function getOppositeEdge(edge: ScreenEdge): ScreenEdge {
  switch (edge) {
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

export function getEntryPosition(
  targetScreen: ScreenConfig,
  entryEdge: ScreenEdge,
  sourceY?: number,
  sourceX?: number
): { x: number; y: number } {
  const centerX = targetScreen.bounds.x + Math.floor(targetScreen.bounds.w / 2)
  const centerY = targetScreen.bounds.y + Math.floor(targetScreen.bounds.h / 2)

  switch (entryEdge) {
    case 'left':
      return {
        x: targetScreen.bounds.x + EDGE_THRESHOLD_PX + 1,
        y: sourceY ?? centerY
      }
    case 'right':
      return {
        x: targetScreen.bounds.x + targetScreen.bounds.w - EDGE_THRESHOLD_PX - 1,
        y: sourceY ?? centerY
      }
    case 'top':
      return {
        x: sourceX ?? centerX,
        y: targetScreen.bounds.y + EDGE_THRESHOLD_PX + 1
      }
    case 'bottom':
      return {
        x: sourceX ?? centerX,
        y: targetScreen.bounds.y + targetScreen.bounds.h - EDGE_THRESHOLD_PX - 1
      }
  }
}

export function getScreenCenter(screenConfig: ScreenConfig): { x: number; y: number } {
  return {
    x: screenConfig.bounds.x + Math.floor(screenConfig.bounds.w / 2),
    y: screenConfig.bounds.y + Math.floor(screenConfig.bounds.h / 2)
  }
}

export function layoutToSyncPayload(layout: LayoutConfig) {
  return {
    layout: {
      screens: layout.screens.map((s) => ({
        id: s.id,
        name: s.name,
        host: s.host,
        bounds: { ...s.bounds },
        links: s.links ? { ...s.links } : undefined
      })),
      localScreenId: layout.localScreenId
    }
  }
}
