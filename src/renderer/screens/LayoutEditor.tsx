import { useEffect, useMemo, useRef, useState } from 'react'
import {
  applyRemoteBounds,
  autoArrangeLayout,
  captureRemoteBounds,
  computeViewport,
  linkedEdges,
  rebuildLinks,
  screenToCanvas,
  snapRemoteToLocals,
  splitByLocality,
  type LayoutViewport
} from '../../shared/layout-editor-utils'
import type { PlacementSide } from '../../shared/layout-smart'
import type { LayoutConfig, ScreenConfig } from '../../shared/types'

interface LayoutEditorProps {
  layout: LayoutConfig
  deviceName: string
  onSave: (layout: LayoutConfig) => Promise<void>
}

const CANVAS_W = 860
const CANVAS_H = 480
const MIN_W = 72
const MIN_H = 52

const PLACEMENTS: Array<{ side: PlacementSide; label: string }> = [
  { side: 'left', label: '← Left' },
  { side: 'right', label: 'Right →' },
  { side: 'top', label: '↑ Top' },
  { side: 'bottom', label: '↓ Bottom' }
]

export function LayoutEditor({ layout, deviceName, onSave }: LayoutEditorProps) {
  const [screens, setScreens] = useState<ScreenConfig[]>(() => [...layout.screens])
  const [draggingRemote, setDraggingRemote] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [snapHint, setSnapHint] = useState<string | null>(null)

  const frozenView = useRef<LayoutViewport | null>(null)
  const dragStart = useRef<{ x: number; y: number; bounds: Map<string, ScreenConfig['bounds']> } | null>(
    null
  )

  const liveView = useMemo(
    () => computeViewport(screens, CANVAS_W, CANVAS_H),
    [screens]
  )
  const view = frozenView.current ?? liveView

  const items = useMemo(
    () =>
      screens.map((s) => ({
        ...s,
        ...screenToCanvas(s, view)
      })),
    [screens, view]
  )

  useEffect(() => {
    setScreens([...layout.screens])
  }, [layout])

  const { local: localScreens, remote: remoteScreens } = splitByLocality(screens)
  const hasRemote = remoteScreens.length > 0

  const syncFromSystem = async (): Promise<void> => {
    setSyncing(true)
    try {
      const next = await window.shareMnK.syncLocalLayout()
      setScreens(rebuildLinks([...next.screens]))
    } finally {
      setSyncing(false)
    }
  }

  const runAutoArrange = (): void => {
    setScreens(rebuildLinks(autoArrangeLayout(screens)))
    setSnapHint('Auto-arranged remote screens next to your displays')
  }

  const placeRemote = (side: PlacementSide): void => {
    setScreens(rebuildLinks(snapRemoteToLocals(screens, side)))
    setSnapHint(`Remote placed on the ${side}`)
  }

  const onRemotePointerDown = (e: React.PointerEvent): void => {
    if (!hasRemote) return
    e.preventDefault()
    frozenView.current = liveView
    dragStart.current = {
      x: e.clientX,
      y: e.clientY,
      bounds: captureRemoteBounds(screens)
    }
    setDraggingRemote(true)
    setSnapHint(null)
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  }

  const onRemotePointerMove = (e: React.PointerEvent): void => {
    if (!dragStart.current || !frozenView.current) return
    const dx = (e.clientX - dragStart.current.x) / frozenView.current.scale
    const dy = (e.clientY - dragStart.current.y) / frozenView.current.scale
    const baseline = dragStart.current.bounds
    setScreens((prev) => applyRemoteBounds(prev, baseline, dx, dy))
  }

  const onRemotePointerUp = (): void => {
    if (!dragStart.current) return
    setScreens((current) => rebuildLinks(snapRemoteToLocals(current)))
    frozenView.current = null
    dragStart.current = null
    setDraggingRemote(false)
    setSnapHint('Snapped to nearest edge — save if it looks correct')
  }

  const handleSave = async (): Promise<void> => {
    await onSave({
      ...layout,
      screens: rebuildLinks(screens)
    })
    setSnapHint('Layout saved')
  }

  return (
    <div className="layout-editor">
      <section className="card">
        <div className="layout-summary">
          <p className="muted">
            Your displays are fixed from the system. Drag the <strong>remote group</strong> or use
            quick placement — edges snap automatically.
          </p>
          <div className="layout-stats">
            <span className="stat-pill local">{localScreens.length} local</span>
            <span className="stat-pill remote">{remoteScreens.length} remote</span>
          </div>
        </div>

        {hasRemote && (
          <div className="layout-toolbar">
            <span className="toolbar-label">Place remote:</span>
            {PLACEMENTS.map(({ side, label }) => (
              <button key={side} type="button" className="small" onClick={() => placeRemote(side)}>
                {label}
              </button>
            ))}
            <button type="button" className="small" onClick={runAutoArrange}>
              Auto-arrange
            </button>
          </div>
        )}

        <div
          className={`layout-canvas ${draggingRemote ? 'dragging-cluster' : ''}`}
          style={{ width: CANVAS_W, height: CANVAS_H }}
          onPointerMove={onRemotePointerMove}
          onPointerUp={onRemotePointerUp}
          onPointerCancel={onRemotePointerUp}
        >
          {items.length === 0 ? (
            <p className="layout-empty">No screens detected — click Detect screens</p>
          ) : (
            <>
              {items.map((item) => {
                const edges = linkedEdges(item)
                return (
                  <div
                    key={item.id}
                    className={`screen-block ${item.isLocal ? 'local locked' : 'remote'} ${!item.isLocal && draggingRemote ? 'cluster-active' : ''}`}
                    style={{
                      left: item.sx,
                      top: item.sy,
                      width: Math.max(item.sw, MIN_W),
                      height: Math.max(item.sh, MIN_H)
                    }}
                  >
                    {(['left', 'right', 'top', 'bottom'] as const).map((edge) =>
                      edges.has(edge) ? (
                        <span key={edge} className={`edge-indicator ${edge}`} />
                      ) : null
                    )}
                    <span className="screen-label">{item.name}</span>
                    <span className="screen-size">
                      {item.bounds.w}×{item.bounds.h}
                    </span>
                    {item.isLocal ? (
                      <span className="screen-badge">This Mac</span>
                    ) : (
                      <span className="screen-badge remote">Remote</span>
                    )}
                  </div>
                )
              })}

              {hasRemote && (
                <div
                  className="remote-drag-handle"
                  style={{
                    left: Math.min(...items.filter((i) => !i.isLocal).map((i) => i.sx)) - 4,
                    top: Math.min(...items.filter((i) => !i.isLocal).map((i) => i.sy)) - 28,
                    width:
                      Math.max(...items.filter((i) => !i.isLocal).map((i) => i.sx + i.sw)) -
                      Math.min(...items.filter((i) => !i.isLocal).map((i) => i.sx)) +
                      8
                  }}
                  onPointerDown={onRemotePointerDown}
                >
                  Drag remote screens
                </div>
              )}
            </>
          )}
        </div>

        <div className="row actions">
          <button type="button" onClick={syncFromSystem} disabled={syncing}>
            {syncing ? 'Detecting…' : 'Detect screens'}
          </button>
          <button type="button" className="primary" onClick={handleSave}>
            Save layout
          </button>
        </div>

        {snapHint && <p className="layout-feedback">{snapHint}</p>}

        {!hasRemote && (
          <p className="muted layout-hint">
            Connect to another PC to add remote screens. Local layout: <strong>{deviceName}</strong>
          </p>
        )}
      </section>
    </div>
  )
}
