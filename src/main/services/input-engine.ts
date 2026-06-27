import type { Button as NutButton, Key as NutKey } from '@nut-tree-fork/nut-js'
import {
  platformKeyToHid,
  isModifierHid,
  HID,
  MODIFIER_HIDS
} from '../../shared/keymap'
import { Modifier } from '../../shared/protocol'
import { KvmCursor, toScreenRelative } from '../../shared/kvm-core'
import type { FocusState, LayoutConfig } from '../../shared/types'
import { MOUSE_THROTTLE_MS } from '../../shared/types'
import { getScreenById } from './layout-core'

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

export type InputEngineCommand =
  | { type: 'init'; platform: NodeJS.Platform; layout: LayoutConfig }
  | { type: 'start-capture' }
  | { type: 'stop-capture' }
  | { type: 'set-focus'; focus: FocusState }
  | { type: 'inject-mouse-move'; dx: number; dy: number }
  | { type: 'inject-mouse-abs'; x: number; y: number }
  | { type: 'inject-mouse-btn'; button: number; down: boolean }
  | { type: 'inject-key'; hid: number; modifiers: number; down: boolean }
  | { type: 'flush-modifiers' }
  | { type: 'update-layout'; layout: LayoutConfig }
  | { type: 'shutdown' }

export type InputEngineEvent =
  | { type: 'ready' }
  | { type: 'error'; message: string }
  | { type: 'input'; event: InputEventPayload }
  | {
      type: 'kvm-switch'
      targetScreenId: string
      isLocal: boolean
      x: number
      y: number
      relX: number
      relY: number
      targetW: number
      targetH: number
      anchorLocalScreenId?: string
    }
  | {
      type: 'kvm-move'
      relX: number
      relY: number
      targetW: number
      targetH: number
    }
  | { type: 'focus-changed'; focus: FocusState }

export interface InputEventPayload {
  kind: 'mouse-move' | 'mouse-btn' | 'key-down' | 'key-up'
  dx?: number
  dy?: number
  button?: number
  down?: boolean
  hid?: number
  modifiers?: number
}

export function createInputEngine(emit: (event: InputEngineEvent) => void) {
  let mouse!: NutMouse
  let keyboard!: NutKeyboard
  let Button!: typeof NutButton
  let Key!: typeof NutKey
  let uIOhook!: UiohookApi
  let UiohookKey!: UiohookKeyMap
  let nativesReady = false
  let nativesError: string | null = null

  let platform: NodeJS.Platform = process.platform
  let layout: LayoutConfig | null = null
  let focusState: FocusState = 'local'
  const kvm = new KvmCursor()
  let capturing = false
  let lastMouseSend = 0
  let lastMousePos = { x: 0, y: 0 }
  let pressedKeys = new Set<number>()
  let warping = false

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

  function isControllingRemote(): boolean {
    if (!layout || !kvm.activeScreenId) return false
    const screen = getScreenById(layout, kvm.activeScreenId)
    return screen ? !screen.isLocal : false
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

  async function warpToAnchor(): Promise<void> {
    requireNativeModules()
    if (!layout) return
    const center = kvm.warpAnchor(layout)
    if (!center) return
    await mouse.setPosition(center)
    lastMousePos = { x: center.x, y: center.y }
  }

  async function applyKvmSwitch(
    targetScreenId: string,
    isLocal: boolean,
    x: number,
    y: number,
    anchorLocalScreenId?: string
  ): Promise<void> {
    if (!layout) return
    const target = getScreenById(layout, targetScreenId)
    if (!target) return

    focusState = isLocal ? 'local' : 'remote'
    if (anchorLocalScreenId) {
      kvm.anchorLocalScreenId = anchorLocalScreenId
    }

    const rel = toScreenRelative(target, x, y)

    if (isLocal) {
      requireNativeModules()
      await mouse.setPosition({ x, y })
      lastMousePos = { x, y }
      kvm.anchorLocalScreenId = null
    } else {
      await warpToAnchor()
    }

    emit({
      type: 'kvm-switch',
      targetScreenId,
      isLocal,
      x,
      y,
      relX: rel.relX,
      relY: rel.relY,
      targetW: rel.w,
      targetH: rel.h,
      anchorLocalScreenId
    })
    emit({ type: 'focus-changed', focus: focusState })
  }

  async function applyKvmMove(x: number, y: number, targetScreenId: string): Promise<void> {
    if (!layout) return
    const target = getScreenById(layout, targetScreenId)
    if (!target) return

    const rel = toScreenRelative(target, x, y)
    emit({
      type: 'kvm-move',
      relX: rel.relX,
      relY: rel.relY,
      targetW: rel.w,
      targetH: rel.h
    })
    await warpToAnchor()
  }

  function startCapture(): void {
    requireNativeModules()
    if (capturing) return
    capturing = true

    void mouse.getPosition().then((pos) => {
      if (layout) {
        kvm.resetToLocal(layout, pos.x, pos.y)
        lastMousePos = { x: pos.x, y: pos.y }
      }
    })

    uIOhook.on('mousemove', (event) => {
      if (!layout) return

      if (!isControllingRemote()) {
        const result = kvm.onPrimaryMove(layout, event.x, event.y)
        if (result?.type === 'switch') {
          void applyKvmSwitch(
            result.target.id,
            !!result.target.isLocal,
            result.x,
            result.y,
            result.anchorLocalScreenId
          )
        }
        lastMousePos = { x: event.x, y: event.y }
        return
      }

      if (warping) return

      const now = Date.now()
      if (now - lastMouseSend < MOUSE_THROTTLE_MS) return
      lastMouseSend = now

      const dx = event.x - lastMousePos.x
      const dy = event.y - lastMousePos.y
      if (dx === 0 && dy === 0) return

      warping = true
      const result = kvm.onSecondaryMove(layout, dx, dy)
      if (result?.type === 'switch') {
        void applyKvmSwitch(
          result.target.id,
          !!result.target.isLocal,
          result.x,
          result.y,
          result.anchorLocalScreenId
        ).finally(() => {
          warping = false
        })
      } else if (result?.type === 'move' && !result.target.isLocal) {
        void applyKvmMove(result.x, result.y, result.target.id).finally(() => {
          warping = false
        })
      } else {
        warping = false
      }
    })

    uIOhook.on('mousedown', (event) => {
      if (!isControllingRemote()) return
      emit({ type: 'input', event: { kind: 'mouse-btn', button: event.button, down: true } })
    })

    uIOhook.on('mouseup', (event) => {
      if (!isControllingRemote()) return
      emit({ type: 'input', event: { kind: 'mouse-btn', button: event.button, down: false } })
    })

    uIOhook.on('keydown', (event) => {
      pressedKeys.add(event.keycode)
      if (!isControllingRemote()) return
      const hid = platformKeyToHid(platform, event.keycode)
      emit({ type: 'input', event: { kind: 'key-down', hid, modifiers: currentModifiers() } })
    })

    uIOhook.on('keyup', (event) => {
      pressedKeys.delete(event.keycode)
      if (!isControllingRemote()) return
      const hid = platformKeyToHid(platform, event.keycode)
      emit({ type: 'input', event: { kind: 'key-up', hid, modifiers: currentModifiers() } })
    })

    try {
      uIOhook.start()
    } catch (err) {
      emit({ type: 'error', message: `Capture failed: ${String(err)}` })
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
    focusState = 'local'
    kvm.activeScreenId = null
    kvm.anchorLocalScreenId = null
  }

  async function setFocusLocal(): Promise<void> {
    focusState = 'local'
    if (layout) {
      const pos = await mouse.getPosition()
      kvm.resetToLocal(layout, pos.x, pos.y)
      lastMousePos = { x: pos.x, y: pos.y }
    }
    await flushModifiers()
    emit({ type: 'focus-changed', focus: 'local' })
  }

  async function handleInjectMouseAbs(x: number, y: number): Promise<void> {
    requireNativeModules()
    await mouse.setPosition({ x, y })
    if (layout) {
      kvm.resetToLocal(layout, x, y)
      lastMousePos = { x, y }
    }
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

  async function handleCommand(cmd: InputEngineCommand): Promise<void> {
    switch (cmd.type) {
      case 'init':
        platform = cmd.platform
        layout = cmd.layout
        try {
          loadNativeModules()
        } catch (err) {
          emit({ type: 'error', message: String(err) })
        }
        emit({ type: 'ready' })
        break
      case 'start-capture':
        startCapture()
        break
      case 'stop-capture':
        stopCapture()
        break
      case 'set-focus':
        if (cmd.focus === 'local') {
          await setFocusLocal()
        }
        break
      case 'inject-mouse-move':
        await handleInjectMouseMove(cmd.dx, cmd.dy)
        break
      case 'inject-mouse-abs':
        await handleInjectMouseAbs(cmd.x, cmd.y)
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
        break
    }
  }

  return {
    handleCommand,
    shutdown: stopCapture
  }
}
