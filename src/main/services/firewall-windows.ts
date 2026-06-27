import { execFile } from 'child_process'
import { promisify } from 'util'
import { DEFAULT_PORT } from '../../shared/types'
import { appLog } from './app-log'

const execFileAsync = promisify(execFile)

async function addRule(args: string[]): Promise<boolean> {
  try {
    await execFileAsync('netsh', args, { windowsHide: true })
    return true
  } catch (err) {
    appLog('firewall', 'Failed to add Windows Firewall rule', {
      args: args.join(' '),
      error: String(err)
    })
    return false
  }
}

/** Allow LAN discovery (mDNS) and inbound Share MnK connections on Windows. */
export async function ensureWindowsFirewallRules(appExePath: string): Promise<void> {
  if (process.platform !== 'win32') return

  appLog('firewall', 'Ensuring Windows Firewall rules', { appExePath })

  await addRule([
    'advfirewall',
    'firewall',
    'add',
    'rule',
    'name=Share MnK (App)',
    'dir=in',
    'action=allow',
    `program=${appExePath}`,
    'profile=private,public',
    'enable=yes'
  ])

  await addRule([
    'advfirewall',
    'firewall',
    'add',
    'rule',
    'name=Share MnK (TCP)',
    'dir=in',
    'action=allow',
    'protocol=TCP',
    `localport=${DEFAULT_PORT}`,
    'profile=private,public',
    'enable=yes'
  ])

  await addRule([
    'advfirewall',
    'firewall',
    'add',
    'rule',
    'name=Share MnK (mDNS)',
    'dir=in',
    'action=allow',
    'protocol=UDP',
    'localport=5353',
    'profile=private,public',
    'enable=yes'
  ])
}
