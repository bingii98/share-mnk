/// <reference types="node" />

declare const process: NodeJS.Process & {
  parentPort: { postMessage: (msg: unknown) => void; on: (event: string, cb: (msg: unknown) => void) => void }
}

import type { Button as NutButton, Key as NutKey } from '@nut-tree-fork/nut-js'
import {
  platformKeyToHid,
  isModifierHid,
  HID,
  MODIFIER_HIDS
} from '../../shared/keymap'
import { Modifier } from '../../shared/protocol'
import type { FocusState, LayoutConfig } from '../../shared/types'
import { MOUSE_THROTTLE_MS } from '../../shared/types'
import {
  detectEdgeHit,
  getEntryPosition,
  getLocalScreen,
  getScreenById,
  getScreenCenter
} from '../services/layout-core'

type NutMouse = {
  config: { autoDelayMs: number; mouseSpeed: number }
  getPosition: () => Promise<{ x: number; y: number }>
  setPosition: (pos: { x: number; y: number }) => Promise<void>
  pressButton: (btn: NutButton) => Promise<void>
  releaseButton: (btn: NutButton) => Promise<void>
}

type NutKeyboard = {
  pressKey: (key: NutKey) => Promise<void>
  releaseKey: (key: NutKey) => Promise<void>
}

type UiohookApi = {
  on: (event: string, cb: (event: { x: number; y: number; button: number; keycode: number }) => void) => void
  start: () => void
  stop: () => void
  removeAllListeners: () => void
}

type UiohookKeyMap = Record<string, number>

let mouse!: NutMouse
let keyboard!: NutKeyboard
let Button!: typeof NutButton
let Key!: typeof NutKey
let uIOhook!: UiohookApi
let UiohookKey!: UiohookKeyMap
let nativesReady = false
let nativesError: string | null = null

function loadNativeModules(): void {
  if (nativesReady || nativesError) return

  try {
    const nut = require('@nut-tree-fork/nut-js') as typeof import('@nut-tree-fork/nut-js')
    const hook = require('uiohook-napi') as typeof import('uiohook-napi')
    mouse = nut.mouse
    keyboard = nut.keyboard
    Button = nut.Button
    Key = nut.Key
    uIOhook = hook.uIOhook
    UiohookKey = hook.UiohookKey
    mouse.config.autoDelayMs = 0
    mouse.config.mouseSpeed = 1000
    nativesReady = true
  } catch (err) {
    nativesError = `Native input modules failed to load: ${String(err)}`
    throw new Error(nativesError)
  }
}

function requireNativeModules(): void {
  if (nativesError) throw new Error(nativesError)
  if (!nativesReady) loadNativeModules()
}

type WorkerCommand =
  | { type: 'init'; platform: NodeJS.Platform; layout: LayoutConfig }
  | { type: 'start-capture' }
  | { type: 'stop-capture' }
  | { type: 'set-focus'; focus: FocusState; remoteScreenId?: string; entryEdge?: string }
  | { type: 'inject-mouse-move'; dx: number; dy: number }
  | { type: 'inject-mouse-btn'; button: number; down: boolean }
  | { type: 'inject-key'; hid: number; modifiers: number; down: boolean }
  | { type: 'flush-modifiers' }
  | { type: 'update-layout'; layout: LayoutConfig }
  | { type: 'shutdown' }

type WorkerEvent =
  | { type: 'ready' }
  | { type: 'error'; message: string }
  | { type: 'input'; event: InputEvent }
  | { type: 'edge-hit'; edge: string; targetScreenId: string; x: number; y: number }
  | { type: 'remote-edge-hit'; edge: string; targetScreenId: string }
  | { type: 'focus-changed'; focus: FocusState }

interface InputEvent {
  kind: 'mouse-move' | 'mouse-btn' | 'key-down' | 'key-up'
  dx?: number
  dy?: number
  x?: number
  y?: number
  button?: number
  down?: boolean
  hid?: number
  modifiers?: number
}

let platform: NodeJS.Platform = process.platform
let layout: LayoutConfig | null = null
let focusState: FocusState = 'local'
let remoteScreenId: string | null = null
let remoteVirtualX = 0
let remoteVirtualY = 0
let capturing = false
let lastMouseSend = 0
let lastMousePos = { x: 0, y: 0 }
let pressedKeys = new Set<number>()

function post(event: WorkerEvent): void {
  process.parentPort?.postMessage(event)
}

function currentModifiers(): number {
  let m = 0
  if (pressedKeys.has(UiohookKey.Shift) || pressedKeys.has(UiohookKey.ShiftRight)) m |= Modifier.Shift
  if (pressedKeys.has(UiohookKey.Ctrl) || pressedKeys.has(UiohookKey.CtrlRight)) m |= Modifier.Ctrl
  if (pressedKeys.has(UiohookKey.Alt) || pressedKeys.has(UiohookKey.AltRight)) m |= Modifier.Alt
  if (pressedKeys.has(UiohookKey.Meta) || pressedKeys.has(UiohookKey.MetaRight)) m |= Modifier.Meta
  return m
}

async function flushModifiers(): Promise<void> {
  for (const hid of MODIFIER_HIDS) {
    await injectKey(hid, 0, false)
  }
}

async function injectKey(hid: number, modifiers: number, down: boolean): Promise<void> {
  const nutKey = hidToNutKey(hid)
  if (!nutKey) return

  if (down) {
    await applyModifiers(modifiers, true)
    if (!isModifierHid(hid)) {
      await keyboard.pressKey(nutKey)
    }
  } else {
    if (!isModifierHid(hid)) {
      await keyboard.releaseKey(nutKey)
    }
    await applyModifiers(modifiers, false)
  }
}

async function applyModifiers(modifiers: number, down: boolean): Promise<void> {
  requireNativeModules()
  const pairs: Array<[number, NutKey]> = [
    [Modifier.Shift, Key.LeftShift],
    [Modifier.Ctrl, Key.LeftControl],
    [Modifier.Alt, Key.LeftAlt],
    [Modifier.Meta, platform === 'darwin' ? Key.LeftSuper : Key.LeftWin]
  ]

  for (const [flag, key] of pairs) {
    if (modifiers & flag) {
      if (down) await keyboard.pressKey(key)
      else await keyboard.releaseKey(key)
    }
  }
}

function hidToNutKey(hid: number): NutKey | null {
  requireNativeModules()
  const map: Record<number, NutKey> = {
    [HID.A]: Key.A,
    [HID.B]: Key.B,
    [HID.C]: Key.C,
    [HID.D]: Key.D,
    [HID.E]: Key.E,
    [HID.F]: Key.F,
    [HID.G]: Key.G,
    [HID.H]: Key.H,
    [HID.I]: Key.I,
    [HID.J]: Key.J,
    [HID.K]: Key.K,
    [HID.L]: Key.L,
    [HID.M]: Key.M,
    [HID.N]: Key.N,
    [HID.O]: Key.O,
    [HID.P]: Key.P,
    [HID.Q]: Key.Q,
    [HID.R]: Key.R,
    [HID.S]: Key.S,
    [HID.T]: Key.T,
    [HID.U]: Key.U,
    [HID.V]: Key.V,
    [HID.W]: Key.W,
    [HID.X]: Key.X,
    [HID.Y]: Key.Y,
    [HID.Z]: Key.Z,
    [HID.Space]: Key.Space,
    [HID.Enter]: Key.Enter,
    [HID.Escape]: Key.Escape,
    [HID.Backspace]: Key.Backspace,
    [HID.Tab]: Key.Tab,
    [HID.ArrowUp]: Key.Up,
    [HID.ArrowDown]: Key.Down,
    [HID.ArrowLeft]: Key.Left,
    [HID.ArrowRight]: Key.Right,
    [HID.Delete]: Key.Delete,
    [HID.Home]: Key.Home,
    [HID.End]: Key.End,
    [HID.PageUp]: Key.PageUp,
    [HID.PageDown]: Key.PageDown,
    [HID.LeftShift]: Key.LeftShift,
    [HID.RightShift]: Key.RightShift,
    [HID.LeftCtrl]: Key.LeftControl,
    [HID.RightCtrl]: Key.RightControl,
    [HID.LeftAlt]: Key.LeftAlt,
    [HID.RightAlt]: Key.RightAlt,
    [HID.LeftMeta]: platform === 'darwin' ? Key.LeftSuper : Key.LeftWin,
    [HID.RightMeta]: platform === 'darwin' ? Key.RightSuper : Key.RightWin
  }

  for (let i = 0; i <= 9; i++) {
    map[HID.Digit0 + i] = (Key.Num0 + i) as NutKey
  }
  for (let i = 0; i < 12; i++) {
    map[HID.F1 + i] = (Key.F1 + i) as NutKey
  }

  return map[hid] ?? null
}

function buttonToNut(button: number): NutButton {
  if (button === 2) return Button.MIDDLE
  if (button === 3) return Button.RIGHT
  return Button.LEFT
}

function startCapture(): void {
  requireNativeModules()
  if (capturing) return
  capturing = true

  uIOhook.on('mousemove', (event) => {
    if (!layout) return
    const x = event.x
    const y = event.y

    if (focusState === 'local') {
      const local = getLocalScreen(layout)
      if (!local) return

      const hit = detectEdgeHit(layout, local.id, x, y)
      if (hit) {
        post({
          type: 'edge-hit',
          edge: hit.edge,
          targetScreenId: hit.targetScreenId,
          x,
          y
        })
        return
      }

      lastMousePos = { x, y }
    } else if (focusState === 'remote' && remoteScreenId) {
      const now = Date.now()
      if (now - lastMouseSend < MOUSE_THROTTLE_MS) return
      lastMouseSend = now

      const dx = x - lastMousePos.x
      const dy = y - lastMousePos.y
      lastMousePos = { x, y }

      if (dx === 0 && dy === 0) return

      remoteVirtualX += dx
      remoteVirtualY += dy

      const remoteScreen = getScreenById(layout, remoteScreenId)
      if (remoteScreen) {
        const absX = remoteScreen.bounds.x + remoteVirtualX
        const absY = remoteScreen.bounds.y + remoteVirtualY

        const hit = detectEdgeHit(layout, remoteScreenId, absX, absY)
        if (hit) {
          post({
            type: 'remote-edge-hit',
            edge: hit.edge,
            targetScreenId: hit.targetScreenId
          })
          return
        }
      }

      post({
        type: 'input',
        event: { kind: 'mouse-move', dx, dy }
      })

      void warpToCenter()
    }
  })

  uIOhook.on('mousedown', (event) => {
    if (focusState !== 'remote') return
    post({ type: 'input', event: { kind: 'mouse-btn', button: event.button, down: true } })
  })

  uIOhook.on('mouseup', (event) => {
    if (focusState !== 'remote') return
    post({ type: 'input', event: { kind: 'mouse-btn', button: event.button, down: false } })
  })

  uIOhook.on('keydown', (event) => {
    pressedKeys.add(event.keycode)
    if (focusState !== 'remote') return
    const hid = platformKeyToHid(platform, event.keycode)
    post({ type: 'input', event: { kind: 'key-down', hid, modifiers: currentModifiers() } })
  })

  uIOhook.on('keyup', (event) => {
    pressedKeys.delete(event.keycode)
    if (focusState !== 'remote') return
    const hid = platformKeyToHid(platform, event.keycode)
    post({ type: 'input', event: { kind: 'key-up', hid, modifiers: currentModifiers() } })
  })

  try {
    uIOhook.start()
  } catch (err) {
    post({ type: 'error', message: `Capture failed: ${String(err)}` })
    capturing = false
  }
}

function stopCapture(): void {
  if (!capturing || !nativesReady) return
  try {
    uIOhook.stop()
    uIOhook.removeAllListeners()
  } catch {
    // ignore
  }
  capturing = false
}

async function setFocus(
  focus: FocusState,
  targetScreenId?: string,
  entryEdge?: string
): Promise<void> {
  focusState = focus

  if (focus === 'remote' && targetScreenId && layout) {
    remoteScreenId = targetScreenId
    const remoteScreen = getScreenById(layout, targetScreenId)
    if (remoteScreen && entryEdge) {
      const entry = getEntryPosition(
        remoteScreen,
        entryEdge as 'left' | 'right' | 'top' | 'bottom'
      )
      remoteVirtualX = entry.x - remoteScreen.bounds.x
      remoteVirtualY = entry.y - remoteScreen.bounds.y
    }
    await warpToCenter()
  } else {
    remoteScreenId = null
    await flushModifiers()
  }

  post({ type: 'focus-changed', focus })
}

async function warpToCenter(): Promise<void> {
  requireNativeModules()
  if (!layout) return
  const local = getLocalScreen(layout)
  if (!local) return
  const center = getScreenCenter(local)
  await mouse.setPosition(center)
}

async function handleInjectMouseMove(dx: number, dy: number): Promise<void> {
  requireNativeModules()
  const pos = await mouse.getPosition()
  await mouse.setPosition({ x: pos.x + dx, y: pos.y + dy })
}

async function handleInjectMouseBtn(button: number, down: boolean): Promise<void> {
  requireNativeModules()
  const btn = buttonToNut(button)
  if (down) await mouse.pressButton(btn)
  else await mouse.releaseButton(btn)
}

async function handleCommand(cmd: WorkerCommand): Promise<void> {
  switch (cmd.type) {
    case 'init':
      platform = cmd.platform
      layout = cmd.layout
      try {
        loadNativeModules()
      } catch (err) {
        post({ type: 'error', message: String(err) })
      }
      post({ type: 'ready' })
      break
    case 'start-capture':
      startCapture()
      break
    case 'stop-capture':
      stopCapture()
      break
    case 'set-focus':
      await setFocus(cmd.focus, cmd.remoteScreenId, cmd.entryEdge)
      break
    case 'inject-mouse-move':
      await handleInjectMouseMove(cmd.dx, cmd.dy)
      break
    case 'inject-mouse-btn':
      await handleInjectMouseBtn(cmd.button, cmd.down)
      break
    case 'inject-key':
      await injectKey(cmd.hid, cmd.modifiers, cmd.down)
      break
    case 'flush-modifiers':
      await flushModifiers()
      break
    case 'update-layout':
      layout = cmd.layout
      break
    case 'shutdown':
      stopCapture()
      process.exit(0)
  }
}

process.parentPort?.on('message', (raw: unknown) => {
  let cmd: WorkerCommand | null = null
  if (raw && typeof raw === 'object') {
    if ('data' in raw && raw.data && typeof raw.data === 'object' && 'type' in (raw.data as object)) {
      cmd = raw.data as WorkerCommand
    } else if ('type' in raw) {
      cmd = raw as WorkerCommand
    }
  }
  if (!cmd) return
  handleCommand(cmd).catch((err) => {
    post({ type: 'error', message: String(err) })
  })
})
