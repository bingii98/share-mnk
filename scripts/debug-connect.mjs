#!/usr/bin/env node
/** Debug client - test TLS + HELLO handshake against local Share MnK server */
import tls from 'tls'
import { encode, decode } from '@msgpack/msgpack'

const PORT = 24800
const HOST = process.argv[2] ?? '127.0.0.1'

function encodeMessage(message) {
  const payload = encode(message)
  const header = Buffer.alloc(4)
  header.writeUInt32BE(payload.byteLength, 0)
  return Buffer.concat([header, Buffer.from(payload)])
}

function createDecoder() {
  let buffer = Buffer.alloc(0)
  return {
    push(chunk) {
      buffer = Buffer.concat([buffer, chunk])
      const messages = []
      while (buffer.length >= 4) {
        const length = buffer.readUInt32BE(0)
        if (buffer.length < 4 + length) break
        const body = buffer.subarray(4, 4 + length)
        buffer = buffer.subarray(4 + length)
        messages.push(decode(body))
      }
      return messages
    }
  }
}

console.log(`[debug] Connecting to ${HOST}:${PORT}...`)

const sock = tls.connect(
  { host: HOST, port: PORT, rejectUnauthorized: false, minVersion: 'TLSv1.2' },
  () => {
    console.log('[debug] TLS connected, sending HELLO...')
    sock.write(
      encodeMessage({
        type: 1,
        payload: { version: 1, deviceName: 'debug-client', platform: process.platform }
      })
    )
  }
)

const decoder = createDecoder()

sock.on('data', (chunk) => {
  for (const msg of decoder.push(chunk)) {
    console.log('[debug] Received:', JSON.stringify(msg, null, 2))
  }
})

sock.on('error', (err) => {
  console.error('[debug] Error:', err.message)
  process.exit(1)
})

sock.on('close', () => {
  console.log('[debug] Connection closed')
  process.exit(0)
})

setTimeout(() => {
  console.error('[debug] Timeout - no response in 5s')
  process.exit(1)
}, 5000)
