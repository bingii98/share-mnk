/// <reference types="node" />

declare const process: NodeJS.Process & {
  parentPort: { postMessage: (msg: unknown) => void; on: (event: string, cb: (msg: unknown) => void) => void }
}

import { createInputEngine, type InputEngineCommand } from '../services/input-engine'

const engine = createInputEngine((event) => {
  process.parentPort?.postMessage(event)
})

process.parentPort?.on('message', (raw: unknown) => {
  let cmd: InputEngineCommand | null = null
  if (raw && typeof raw === 'object') {
    if ('data' in raw && raw.data && typeof raw.data === 'object' && 'type' in (raw.data as object)) {
      cmd = raw.data as InputEngineCommand
    } else if ('type' in raw) {
      cmd = raw as InputEngineCommand
    }
  }
  if (!cmd) return
  engine.handleCommand(cmd).catch((err) => {
    process.parentPort?.postMessage({ type: 'error', message: String(err) })
  })
})
