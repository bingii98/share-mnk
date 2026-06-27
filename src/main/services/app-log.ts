import { appendFileSync, mkdirSync } from 'fs'
import { join } from 'path'
import { app } from 'electron'

let logPath: string | null = null

function getLogPath(): string {
  if (!logPath) {
    const dir = join(app.getPath('userData'), 'logs')
    mkdirSync(dir, { recursive: true })
    logPath = join(dir, 'sharemnk.log')
  }
  return logPath
}

export function appLog(scope: string, message: string, data?: unknown): void {
  const line = `[${new Date().toISOString()}][${scope}] ${message}${
    data !== undefined ? ` ${JSON.stringify(data)}` : ''
  }\n`

  try {
    appendFileSync(getLogPath(), line, 'utf8')
  } catch {
    // ignore logging failures
  }

  console.error(line.trim())
}

export function installGlobalErrorHandlers(): void {
  process.on('uncaughtException', (err) => {
    appLog('fatal', 'uncaughtException', { message: String(err), stack: err.stack })
  })

  process.on('unhandledRejection', (reason) => {
    appLog('fatal', 'unhandledRejection', { reason: String(reason) })
  })
}
