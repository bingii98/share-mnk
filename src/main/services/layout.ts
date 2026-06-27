import { screen } from 'electron'
import type { LayoutConfig, ScreenConfig } from '../../shared/types'

export * from './layout-core'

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
  return {
    screens,
    localScreenId: screens[0]?.id ?? 'local-0'
  }
}
