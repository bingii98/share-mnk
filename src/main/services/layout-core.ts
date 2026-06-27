import type { LayoutConfig, ScreenConfig, ScreenEdge } from '../../shared/types'
import { EDGE_THRESHOLD_PX } from '../../shared/types'
import { autoLinkAdjacentScreens, placeRemoteCluster } from '../../shared/layout-smart'

export { autoLinkAdjacentScreens, placeRemoteCluster, clusterBounds } from '../../shared/layout-smart'

export function mergeRemoteScreens(
  layout: LayoutConfig,
  remoteScreens: ScreenConfig[],
  remoteHost: string
): LayoutConfig {
  const localScreens = layout.screens.filter((s) => s.isLocal)
  const remote = remoteScreens.map((s) => ({
    ...s,
    host: remoteHost,
    isLocal: false as const
  }))

  const screens = placeRemoteCluster(localScreens, remote)
  autoLinkAdjacentScreens(screens)
  return { ...layout, screens }
}

export function getScreenById(layout: LayoutConfig, id: string): ScreenConfig | undefined {
  return layout.screens.find((s) => s.id === id)
}

export function getLocalScreen(layout: LayoutConfig): ScreenConfig | undefined {
  return getScreenById(layout, layout.localScreenId)
}

/** Which local monitor contains the given global point (from uIOhook). */
export function findLocalScreenAt(
  layout: LayoutConfig,
  x: number,
  y: number
): ScreenConfig | undefined {
  return layout.screens.find(
    (s) =>
      s.isLocal &&
      x >= s.bounds.x &&
      x < s.bounds.x + s.bounds.w &&
      y >= s.bounds.y &&
      y < s.bounds.y + s.bounds.h
  )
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
