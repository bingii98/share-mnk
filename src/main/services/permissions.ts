import { systemPreferences } from 'electron'

export interface MacPermissions {
  accessibility: boolean
  inputMonitoring: boolean
}

type AuthStatus = 'authorized' | 'denied' | 'not determined' | 'restricted' | 'unknown'

function getInputMonitoringStatus(): AuthStatus {
  try {
    const permissions = require('@nut-tree-fork/node-mac-permissions') as {
      getAuthStatus: (type: string) => AuthStatus
    }
    return permissions.getAuthStatus('input-monitoring')
  } catch {
    return 'unknown'
  }
}

export function checkMacPermissions(): MacPermissions {
  if (process.platform !== 'darwin') {
    return { accessibility: true, inputMonitoring: true }
  }

  const accessibility = systemPreferences.isTrustedAccessibilityClient(false)
  const inputMonitoring = getInputMonitoringStatus() === 'authorized'

  return { accessibility, inputMonitoring }
}

/** Open System Settings only when Accessibility is not granted yet. */
export function openAccessibilitySettings(): boolean {
  if (process.platform !== 'darwin') return true
  if (systemPreferences.isTrustedAccessibilityClient(false)) return true
  return systemPreferences.isTrustedAccessibilityClient(true)
}

/** Open Input Monitoring settings only when not granted yet. */
export function openInputMonitoringSettings(): boolean {
  if (process.platform !== 'darwin') return true
  if (getInputMonitoringStatus() === 'authorized') return true

  try {
    const permissions = require('@nut-tree-fork/node-mac-permissions') as {
      askForInputMonitoringAccess: () => void
      getAuthStatus: (type: string) => AuthStatus
    }
    permissions.askForInputMonitoringAccess()
    return permissions.getAuthStatus('input-monitoring') === 'authorized'
  } catch {
    return false
  }
}

export function macPermissionsReady(): boolean {
  const p = checkMacPermissions()
  return p.accessibility && p.inputMonitoring
}
