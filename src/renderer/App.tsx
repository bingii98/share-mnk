import { useEffect, useState } from 'react'
import type { AppStatus, LayoutConfig, PeerInfo, SavedConfig } from '../shared/types'
import { LayoutEditor } from './screens/LayoutEditor'
import { Setup } from './screens/Setup'
import { StatusPanel } from './screens/Status'

type Tab = 'setup' | 'layout' | 'status'

const tabLabels: Record<Tab, string> = {
  setup: 'Connect',
  layout: 'Screen layout',
  status: 'Status'
}

export default function App() {
  const [tab, setTab] = useState<Tab>('setup')
  const [status, setStatus] = useState<AppStatus | null>(null)
  const [config, setConfig] = useState<SavedConfig | null>(null)
  const [peers, setPeers] = useState<PeerInfo[]>([])
  const [layout, setLayout] = useState<LayoutConfig | null>(null)

  useEffect(() => {
    window.shareMnK.getStatus().then(setStatus)
    window.shareMnK.getConfig().then((c) => {
      setConfig(c)
      setLayout(c.layout)
    })
    window.shareMnK.getPeers().then(setPeers)

    const unsubs = [
      window.shareMnK.onStatusUpdate(setStatus),
      window.shareMnK.onPeersUpdate(setPeers),
      window.shareMnK.onLayoutUpdate(setLayout)
    ]
    return () => unsubs.forEach((u) => u())
  }, [])

  if (!status || !config || !layout) {
    return <div className="loading">Loading...</div>
  }

  return (
    <div className="app">
      <header className="header">
        <div className="header-brand">
          <h1>Share MnK</h1>
          <p className="subtitle">Mouse & keyboard · macOS ↔ Windows</p>
        </div>
        <StatusPanel status={status} compact />
      </header>

      <nav className="tabs">
        <button className={tab === 'setup' ? 'active' : ''} onClick={() => setTab('setup')}>
          Connect
        </button>
        <button className={tab === 'layout' ? 'active' : ''} onClick={() => setTab('layout')}>
          Layout
        </button>
        <button className={tab === 'status' ? 'active' : ''} onClick={() => setTab('status')}>
          Status
        </button>
      </nav>

      <h2 className="page-title">{tabLabels[tab]}</h2>

      <main className="content">
        {tab === 'setup' && (
          <Setup
            status={status}
            config={config}
            peers={peers}
            onConfigChange={setConfig}
            onStatusChange={setStatus}
          />
        )}
        {tab === 'layout' && (
          <LayoutEditor
            layout={layout}
            deviceName={config.deviceName}
            onSave={async (next) => {
              const saved = await window.shareMnK.saveLayout(next)
              setLayout(saved)
            }}
          />
        )}
        {tab === 'status' && <StatusPanel status={status} />}
      </main>

      <footer className="footer">
        <span>
          Emergency shortcut: <kbd>Ctrl+Alt+Shift+R</kbd> (Mac: <kbd>⌘+Alt+Shift+R</kbd>) — return to
          local machine
        </span>
      </footer>
    </div>
  )
}
