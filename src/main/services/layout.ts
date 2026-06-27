import { screen } from 'electron'
import type { LayoutConfig, ScreenConfig } from '../../shared/types'
import {
  autoLinkAdjacentScreens,
  placeRemoteCluster,
  remapRemoteScreens
} from '../../shared/layout-smart'

export * from './layout-core'
export {
  autoLinkAdjacentScreens,
  placeRemoteCluster,
  clusterBounds,
  remapRemoteScreens
} from '../../shared/layout-smart'

export function buildLocalScreens(deviceName: string): ScreenConfig[] {
  return screen.getAllDisplays().map((display, index) => ({
    id: `local-${display.id}`,
    name: index === 0 ? deviceName : `${deviceName} (${index + 1})`,
    bounds: {
      x: display.bounds.x,
      y: display.bounds.y,
      w: display.bounds.width,
      h: display.bounds.height
    },
    isLocal: true
  }))
}

export function createDefaultLayout(deviceName: string): LayoutConfig {
  const screens = buildLocalScreens(deviceName)
  autoLinkAdjacentScreens(screens)
  return {
    screens,
    localScreenId: screens[0]?.id ?? 'local-0'
  }
}

/** Refresh local screen count/positions from the OS; re-place remote cluster if present. */
export function refreshLocalScreens(deviceName: string, existing?: LayoutConfig): LayoutConfig {
  const localScreens = buildLocalScreens(deviceName)
  const savedRemote = existing?.screens.filter((s) => !s.isLocal) ?? []

  const screens =
    savedRemote.length === 0
      ? localScreens
      : placeRemoteCluster(
          localScreens,
          savedRemote.map((s) => ({ ...s, isLocal: false as const }))
        )

  autoLinkAdjacentScreens(screens)
  return {
    screens,
    localScreenId: localScreens[0]?.id ?? existing?.localScreenId ?? 'local-0'
  }
}

/** Merge peer screens detected over the network into a smart combined layout. */
export function smartMergeRemoteScreens(
  layout: LayoutConfig,
  deviceName: string,
  remoteScreens: Omit<ScreenConfig, 'isLocal'>[],
  remoteHost: string
): LayoutConfig {
  const localScreens = buildLocalScreens(deviceName)
  const savedRemote = layout.screens.filter((s) => !s.isLocal && s.host === remoteHost)

  const detected: ScreenConfig[] = remoteScreens.map((s) => ({
    ...s,
    id: s.id.includes(String(remoteHost)) ? s.id : `remote-${remoteHost}-${s.id}`,
    name: s.name,
    bounds: { ...s.bounds },
    isLocal: false,
    host: remoteHost
  }))

  const remotes = remapRemoteScreens(detected, savedRemote, remoteHost)
  const screens = placeRemoteCluster(localScreens, remotes)
  autoLinkAdjacentScreens(screens)

  return {
    screens,
    localScreenId: localScreens[0]?.id ?? layout.localScreenId
  }
}
