export function debugLog(scope: string, message: string, data?: unknown): void {
  if (process.env.SHAREMNK_DEBUG === '1' || !process.env.ELECTRON_RENDERER_URL) {
    const extra = data !== undefined ? ` ${JSON.stringify(data)}` : ''
    console.log(`[ShareMnK:${scope}] ${message}${extra}`)
  }
}
