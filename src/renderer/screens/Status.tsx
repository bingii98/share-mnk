import type { AppStatus } from '../../shared/types'

interface StatusPanelProps {
  status: AppStatus
  compact?: boolean
}

const stateLabels: Record<AppStatus['connectionState'], string> = {
  disconnected: 'Not connected',
  connecting: 'Connecting...',
  pairing: 'Pairing...',
  connected: 'Connected',
  error: 'Connection error'
}

const focusLabels = {
  local: 'Local (this machine)',
  remote: 'Remote (other machine)'
}

function connectionLabel(status: AppStatus): string {
  if (status.connectionState === 'error' && status.error) {
    return status.error
  }
  return stateLabels[status.connectionState]
}

export function StatusPanel({ status, compact }: StatusPanelProps) {
  const label = connectionLabel(status)

  if (compact) {
    return (
      <div className={`status-badge ${status.connectionState}`} title={label}>
        <span className="dot" />
        <span className="status-label">{label}</span>
        {status.connectionState === 'connected' && (
          <span className="focus">{focusLabels[status.focusState]}</span>
        )}
      </div>
    )
  }

  return (
    <div className="status-panel card">
      <dl>
        <dt>Connection</dt>
        <dd className={status.connectionState}>{label}</dd>

        <dt>Focus</dt>
        <dd>{focusLabels[status.focusState]}</dd>

        {status.remotePeer && (
          <>
            <dt>Remote peer</dt>
            <dd>{status.remotePeer.name}</dd>
          </>
        )}

        {status.pairingCode && (
          <>
            <dt>Pairing code</dt>
            <dd className="pair-code">{status.pairingCode}</dd>
          </>
        )}

        {status.clipboardSynced && (
          <>
            <dt>Clipboard</dt>
            <dd className="ok">Synced</dd>
          </>
        )}
      </dl>
    </div>
  )
}
