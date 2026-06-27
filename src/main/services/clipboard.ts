import { clipboard } from 'electron'
import { CLIPBOARD_DEBOUNCE_MS, CLIPBOARD_MAX_BYTES, CLIPBOARD_POLL_MS } from '../../shared/types'
import { MessageType } from '../../shared/protocol'
import { hashClipboard } from './pairing'
import type { NetworkManager } from './network-manager'

export class ClipboardService {
  private pollTimer: ReturnType<typeof setInterval> | null = null
  private debounceTimer: ReturnType<typeof setTimeout> | null = null
  private lastHash = ''
  private lastRemoteHash = ''
  private network: NetworkManager | null = null
  private onSynced?: () => void

  attach(network: NetworkManager, onSynced?: () => void): void {
    this.network = network
    this.onSynced = onSynced
    this.startPolling()
  }

  detach(): void {
    this.stopPolling()
    this.network = null
  }

  handleRemoteClipboard(text: string, hash: string): void {
    this.lastRemoteHash = hash
    this.lastHash = hash
    clipboard.writeText(text)
    this.onSynced?.()
  }

  private startPolling(): void {
    this.stopPolling()
    this.pollTimer = setInterval(() => {
      this.checkLocalClipboard()
    }, CLIPBOARD_POLL_MS)
  }

  private stopPolling(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer)
      this.pollTimer = null
    }
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer)
      this.debounceTimer = null
    }
  }

  private checkLocalClipboard(): void {
    const text = clipboard.readText()
    if (!text || !this.network?.isConnected()) return

    const bytes = Buffer.byteLength(text, 'utf-8')
    if (bytes > CLIPBOARD_MAX_BYTES) return

    const hash = hashClipboard(text)
    if (hash === this.lastHash || hash === this.lastRemoteHash) return

    if (this.debounceTimer) clearTimeout(this.debounceTimer)
    this.debounceTimer = setTimeout(() => {
      this.lastHash = hash
      this.network?.send({
        type: MessageType.CLIPBOARD,
        payload: { text, mime: 'text/plain', hash }
      })
    }, CLIPBOARD_DEBOUNCE_MS)
  }
}
