import { encode, decode } from '@msgpack/msgpack'
import { MessageType, type ProtocolMessage } from './protocol'

export function encodeMessage(message: ProtocolMessage): Buffer {
  const payload = encode(message)
  const header = Buffer.alloc(4)
  header.writeUInt32BE(payload.byteLength, 0)
  return Buffer.concat([header, Buffer.from(payload)])
}

export function createFrameDecoder(): {
  push: (chunk: Buffer) => ProtocolMessage[]
  reset: () => void
} {
  let buffer = Buffer.alloc(0)

  return {
    push(chunk: Buffer): ProtocolMessage[] {
      buffer = Buffer.concat([buffer, chunk])
      const messages: ProtocolMessage[] = []

      while (buffer.length >= 4) {
        const length = buffer.readUInt32BE(0)
        if (buffer.length < 4 + length) break

        const body = buffer.subarray(4, 4 + length)
        buffer = buffer.subarray(4 + length)
        messages.push(decode(body) as ProtocolMessage)
      }

      return messages
    },
    reset() {
      buffer = Buffer.alloc(0)
    }
  }
}

export function isInputMessage(type: MessageType): boolean {
  return (
    type === MessageType.MOUSE_MOVE ||
    type === MessageType.MOUSE_BTN ||
    type === MessageType.KEY_DOWN ||
    type === MessageType.KEY_UP
  )
}

export function messageTypeName(type: MessageType): string {
  return MessageType[type] ?? String(type)
}
