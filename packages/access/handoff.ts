import type { ClientRequest } from 'node:http'
import { TLSSocket } from 'node:tls'

// A write was prepared without review, but the owner has since enabled Ask.
export class ReviewRequired extends Error {}

// The guard calls send synchronously while the authorization is protected.
export type Handoff = (send: () => void) => Promise<void>

// For fresh, unflushed requests (agent: false). Never wait for DNS, TLS or a
// response under a grant lock. Only req.end belongs inside the guard.
export function handoff(
  req: ClientRequest,
  send: () => void,
  reject: (error: unknown) => void,
  guard?: Handoff,
): void {
  if (!guard) return send()
  const fail = (error: unknown) => {
    reject(error)
    req.destroy()
  }
  if (req.headersSent) return fail(new Error('Request headers already queued'))
  req.once('socket', (socket) => {
    const tls = socket instanceof TLSSocket
    socket.once(tls ? 'secureConnect' : 'connect', async () => {
      try {
        if (tls && !socket.authorized) throw new Error('Unverified TLS connection')
        await guard(() => {
          if (req.destroyed || socket.destroyed || req.writableEnded)
            throw new Error('Request is no longer open')
          send()
        })
        if (!req.writableEnded) throw new Error('Request was not authorized')
      } catch (error) {
        fail(error)
      }
    })
  })
}
