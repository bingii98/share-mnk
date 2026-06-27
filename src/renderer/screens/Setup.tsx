import { useEffect, useState } from 'react'
import type { AppStatus, LocalNetworkInfo, PeerInfo, SavedConfig } from '../../shared/types'

interface SetupProps {
  status: AppStatus
  config: SavedConfig
  peers: PeerInfo[]
  onConfigChange: (config: SavedConfig) => void
  onStatusChange: (status: AppStatus) => void
}

export function Setup({ status, config, peers, onConfigChange, onStatusChange }: SetupProps) {
  const [deviceName, setDeviceName] = useState(config.deviceName)
  const [manualHost, setManualHost] = useState('')
  const [pairCode, setPairCode] = useState('')
  const [permissions, setPermissions] = useState({ accessibility: true, inputMonitoring: true })
  const [platform, setPlatform] = useState('win32')
  const [networkInfo, setNetworkInfo] = useState<LocalNetworkInfo | null>(null)
  const [scanning, setScanning] = useState(true)
  const [copiedIp, setCopiedIp] = useState<string | null>(null)

  useEffect(() => {
    window.shareMnK.getPlatform().then(setPlatform)
    window.shareMnK.checkPermissions().then(setPermissions)
    window.shareMnK.getNetworkInfo().then(setNetworkInfo)

    const unsubPermissions = window.shareMnK.onPermissionsUpdate(setPermissions)
    return () => unsubPermissions()
  }, [])

  useEffect(() => {
    setScanning(peers.length === 0)
    const timer = setTimeout(() => setScanning(false), 8000)
    return () => clearTimeout(timer)
  }, [peers.length])

  const copyIp = async (ip: string): Promise<void> => {
    await navigator.clipboard.writeText(ip)
    setCopiedIp(ip)
    setTimeout(() => setCopiedIp(null), 2000)
  }

  const rescan = async (): Promise<void> => {
    setScanning(true)
    await window.shareMnK.rescanPeers()
    setTimeout(() => setScanning(false), 6000)
  }

  const saveDeviceName = async (): Promise<void> => {
    const saved = await window.shareMnK.saveConfig({ deviceName })
    onConfigChange(saved)
  }

  const [connectError, setConnectError] = useState<string | null>(null)
  const [isConnecting, setIsConnecting] = useState(false)

  useEffect(() => {
    setConnectError(status.error ?? null)
    if (status.connectionState !== 'connecting') {
      setIsConnecting(false)
    }
  }, [status.connectionState, status.error])

  const connectTo = async (host: string, port?: number): Promise<void> => {
    const cleanHost = host.replace(/[\u200B-\u200D\uFEFF]/g, '').trim()
    if (!cleanHost) {
      setConnectError('Please enter an IP address or hostname')
      return
    }

    setConnectError(null)
    setIsConnecting(true)
    try {
      const nextStatus = await window.shareMnK.connect(cleanHost, port)
      if (nextStatus) {
        onStatusChange(nextStatus)
        setConnectError(nextStatus.error ?? null)
      }
    } catch (err) {
      setConnectError(String(err))
    } finally {
      setIsConnecting(false)
    }
  }

  const submitPair = async (): Promise<void> => {
    await window.shareMnK.pair(pairCode)
    setPairCode('')
  }

  const permissionsReady = permissions.accessibility && permissions.inputMonitoring

  return (
    <div className="setup">
      {platform === 'darwin' && !permissionsReady && (
        <section className="card">
          <h2>Permissions (macOS)</h2>
          <div className="permission-box">
            <p>
              Grant both permissions once for <strong>Share MnK</strong> (not Share MnK Helper).
              The app will not re-prompt after they are enabled.
            </p>
            <ul className="permission-status">
              <li className={permissions.accessibility ? 'ok' : 'warn'}>
                Accessibility {permissions.accessibility ? '✓' : '— required'}
              </li>
              <li className={permissions.inputMonitoring ? 'ok' : 'warn'}>
                Input Monitoring {permissions.inputMonitoring ? '✓' : '— required'}
              </li>
            </ul>
            <div className="row permission-actions">
              {!permissions.accessibility && (
                <button type="button" onClick={() => window.shareMnK.requestAccessibility()}>
                  Open Accessibility settings
                </button>
              )}
              {!permissions.inputMonitoring && (
                <button type="button" onClick={() => window.shareMnK.requestInputMonitoring()}>
                  Open Input Monitoring settings
                </button>
              )}
              <button type="button" className="small" onClick={() => window.shareMnK.checkPermissions().then(setPermissions)}>
                Refresh status
              </button>
            </div>
          </div>
        </section>
      )}

      {platform === 'darwin' && permissionsReady && (
        <section className="card">
          <p className="ok">macOS permissions are ready.</p>
        </section>
      )}

      {platform !== 'darwin' && (
        <section className="card">
          <p className="ok">Permissions are ready on Windows.</p>
        </section>
      )}

      <section className="card highlight">
        <h2>This machine</h2>
        {networkInfo && networkInfo.addresses.length > 0 ? (
          <>
            <p className="muted">
              Share this IP with the other computer. Both machines must be on the same LAN. Port{' '}
              <strong>{networkInfo.port}</strong>.
            </p>
            <ul className="local-ip-list">
              {networkInfo.addresses.map((ip) => (
                <li key={ip}>
                  <code className="ip-address">{ip}</code>
                  <button type="button" className="small" onClick={() => copyIp(ip)}>
                    {copiedIp === ip ? 'Copied' : 'Copy'}
                  </button>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className="warn">No LAN address found. Connect to Wi‑Fi or Ethernet, then restart the app.</p>
        )}
      </section>

      <section className="card">
        <h2>Device name</h2>
        <div className="row">
          <input
            value={deviceName}
            onChange={(e) => setDeviceName(e.target.value)}
            placeholder="Your machine name"
          />
          <button onClick={saveDeviceName}>Save</button>
        </div>
      </section>

      <section className="card">
        <div className="section-header">
          <h2>Discovered on network</h2>
          <button type="button" className="small" onClick={rescan} disabled={scanning}>
            {scanning ? 'Scanning…' : 'Rescan'}
          </button>
        </div>
        {peers.length === 0 ? (
          <p className="muted">
            {scanning
              ? 'Scanning LAN (mDNS + port scan)… Enter an IP manually below if nothing appears.'
              : 'No machines found. Check firewall, same Wi‑Fi/LAN, and that Share MnK is running on the other PC.'}
          </p>
        ) : (
          <ul className="peer-list">
            {peers.map((peer) => (
              <li key={peer.id}>
                <div>
                  <strong>{peer.name}</strong>
                  <span className="muted">
                    {peer.host}:{peer.port}
                    {peer.source === 'scan' ? ' · detected via LAN scan' : ''}
                  </span>
                </div>
                <button
                  className="primary"
                  disabled={isConnecting || status.connectionState === 'connecting'}
                  onClick={() => connectTo(peer.host, peer.port)}
                >
                  {isConnecting ? 'Connecting...' : 'Connect'}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card">
        <h2>Manual connection</h2>
        <div className="row">
          <input
            value={manualHost}
            onChange={(e) => setManualHost(e.target.value)}
            placeholder="192.168.1.100"
          />
          <button
            className="primary"
            disabled={!manualHost || isConnecting || status.connectionState === 'connecting'}
            onClick={() => connectTo(manualHost.trim())}
          >
            {isConnecting ? 'Connecting...' : 'Connect'}
          </button>
        </div>
      </section>

      {status.connectionState === 'connecting' && (
        <section className="card highlight">
          <h2>Connecting...</h2>
          <p className="muted">
            Attempting to connect to <strong>{status.remotePeer?.host}</strong>. Make sure Share MnK
            is running on the target machine.
          </p>
        </section>
      )}

      {(connectError || status.error) && status.connectionState !== 'connected' && (
        <section className="card error">
          <p>{connectError ?? status.error}</p>
        </section>
      )}

      {status.connectionState === 'pairing' && (
        <section className="card highlight">
          {status.pairingCode ? (
            <>
              <h2>Pairing code (host)</h2>
              <p className="pair-code">{status.pairingCode}</p>
              <p className="muted">Enter this code on the machine connecting to you.</p>
            </>
          ) : (
            <>
              <h2>Enter pairing code</h2>
              <p className="muted">
                Look for the 6-digit code shown on the <strong>target machine</strong> (the one you
                are connecting to).
              </p>
              <div className="row">
                <input
                  value={pairCode}
                  onChange={(e) => setPairCode(e.target.value)}
                  placeholder="6 digits"
                  maxLength={6}
                />
                <button className="primary" onClick={submitPair} disabled={pairCode.length !== 6}>
                  Confirm
                </button>
              </div>
            </>
          )}
        </section>
      )}

      {status.connectionState === 'connected' && (
        <section className="card">
          <h2>Connected</h2>
          <p>
            Connected to <strong>{status.remotePeer?.name}</strong>. Move the mouse across a screen
            edge to switch to the other machine.
          </p>
          <button className="danger" onClick={() => window.shareMnK.disconnect()}>
            Disconnect
          </button>
        </section>
      )}

      {status.error && status.connectionState === 'connected' && (
        <section className="card error">
          <p>{status.error}</p>
        </section>
      )}

      <section className="card note">
        <h2>Note</h2>
        <p>
          In remote mode, mouse and keyboard events may still affect apps on the server machine
          (listen-only). Use the emergency shortcut to return to the local machine if needed.
        </p>
      </section>
    </div>
  )
}
