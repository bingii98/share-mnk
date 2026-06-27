import { useMemo, useRef, useState } from 'react'
import type { LayoutConfig, ScreenConfig } from '../../shared/types'

interface LayoutEditorProps {
  layout: LayoutConfig
  deviceName: string
  onSave: (layout: LayoutConfig) => Promise<void>
}

const CANVAS_W = 720
const CANVAS_H = 400
const MIN_W = 80
const MIN_H = 60

function scaleScreens(screens: ScreenConfig[]): {
  items: Array<ScreenConfig & { sx: number; sy: number; sw: number; sh: number }>
  scale: number
} {
  if (screens.length === 0) return { items: [], scale: 1 }

  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity

  for (const s of screens) {
    minX = Math.min(minX, s.bounds.x)
    minY = Math.min(minY, s.bounds.y)
    maxX = Math.max(maxX, s.bounds.x + s.bounds.w)
    maxY = Math.max(maxY, s.bounds.y + s.bounds.h)
  }

  const totalW = maxX - minX || 1
  const totalH = maxY - minY || 1
  const scale = Math.min(CANVAS_W / totalW, CANVAS_H / totalH) * 0.85

  const items = screens.map((s) => ({
    ...s,
    sx: (s.bounds.x - minX) * scale + 20,
    sy: (s.bounds.y - minY) * scale + 20,
    sw: s.bounds.w * scale,
    sh: s.bounds.h * scale
  }))

  return { items, scale }
}

function rebuildLinks(screens: ScreenConfig[]): ScreenConfig[] {
  const next = screens.map((s) => ({ ...s, links: {} as ScreenConfig['links'] }))
  for (const a of next) {
    for (const b of next) {
      if (a.id === b.id) continue
      const aRight = a.bounds.x + a.bounds.w
      const bRight = b.bounds.x + b.bounds.w
      const aBottom = a.bounds.y + a.bounds.h
      const bBottom = b.bounds.y + b.bounds.h

      if (Math.abs(aRight - b.bounds.x) <= 8) a.links!.right = b.id
      if (Math.abs(bRight - a.bounds.x) <= 8) a.links!.left = b.id
      if (Math.abs(aBottom - b.bounds.y) <= 8) a.links!.bottom = b.id
      if (Math.abs(bBottom - a.bounds.y) <= 8) a.links!.top = b.id
    }
  }
  return next
}

export function LayoutEditor({ layout, deviceName, onSave }: LayoutEditorProps) {
  const [screens, setScreens] = useState<ScreenConfig[]>(() => [...layout.screens])
  const [dragId, setDragId] = useState<string | null>(null)
  const dragOffset = useRef({ x: 0, y: 0 })
  const { items, scale } = useMemo(() => scaleScreens(screens), [screens])

  const addRemoteScreen = (): void => {
    const maxX = screens.reduce((m, s) => Math.max(m, s.bounds.x + s.bounds.w), 0)
    const remote: ScreenConfig = {
      id: `remote-${Date.now()}`,
      name: 'Remote PC',
      bounds: { x: maxX + 20, y: 0, w: 1920, h: 1080 },
      isLocal: false
    }
    setScreens(rebuildLinks([...screens, remote]))
  }

  const onPointerDown = (id: string, e: React.PointerEvent): void => {
    const item = items.find((i) => i.id === id)
    if (!item) return
    setDragId(id)
    dragOffset.current = { x: e.clientX - item.sx, y: e.clientY - item.sy }
    ;(e.target as HTMLElement).setPointerCapture(e.pointerId)
  }

  const onPointerMove = (e: React.PointerEvent): void => {
    if (!dragId) return
    const item = items.find((i) => i.id === dragId)
    if (!item) return

    const newSx = e.clientX - dragOffset.current.x
    const newSy = e.clientY - dragOffset.current.y
    const dx = (newSx - item.sx) / scale
    const dy = (newSy - item.sy) / scale

    setScreens((prev) =>
      rebuildLinks(
        prev.map((s) =>
          s.id === dragId
            ? {
                ...s,
                bounds: {
                  ...s.bounds,
                  x: Math.round(s.bounds.x + dx),
                  y: Math.round(s.bounds.y + dy)
                }
              }
            : s
        )
      )
    )
  }

  const onPointerUp = (): void => setDragId(null)

  const handleSave = async (): Promise<void> => {
    await onSave({
      ...layout,
      screens: rebuildLinks(screens)
    })
  }

  return (
    <div className="layout-editor">
      <section className="card">
        <p className="muted">
          Drag screens to set their relative positions. Touching edges = mouse can cross there. Local
          screen: <strong>{deviceName}</strong>
        </p>

        <div
          className="layout-canvas"
          style={{ width: CANVAS_W, height: CANVAS_H }}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
        >
          {items.map((item) => (
            <div
              key={item.id}
              className={`screen-block ${item.isLocal ? 'local' : 'remote'} ${dragId === item.id ? 'dragging' : ''}`}
              style={{
                left: item.sx,
                top: item.sy,
                width: Math.max(item.sw, MIN_W),
                height: Math.max(item.sh, MIN_H)
              }}
              onPointerDown={(e) => onPointerDown(item.id, e)}
            >
              <span className="screen-label">{item.name}</span>
              <span className="screen-size">
                {item.bounds.w}×{item.bounds.h}
              </span>
            </div>
          ))}
        </div>

        <div className="row actions">
          <button onClick={addRemoteScreen}>Add remote screen</button>
          <button className="primary" onClick={handleSave}>
            Save layout
          </button>
        </div>

        <div className="links-preview">
          <h3>Edge links</h3>
          <ul>
            {screens.map((s) => (
              <li key={s.id}>
                <strong>{s.name}</strong>:{' '}
                {s.links && Object.keys(s.links).length > 0
                  ? Object.entries(s.links)
                      .map(([edge, id]) => `${edge} → ${screens.find((x) => x.id === id)?.name ?? id}`)
                      .join(', ')
                  : '—'}
              </li>
            ))}
          </ul>
        </div>
      </section>
    </div>
  )
}
