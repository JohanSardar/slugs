// The desktop app runs this as a child process for one remote Instance when a
// direct connection fails and the owner enabled Rinkie Connect on that Instance.
// It answers with the loopback proxy port and keeps the tunnel open until told to
// stop or until the app goes away.
import { tunnel } from './connect.ts'

type Open = { type: 'open'; relay: string; pin: { id: string; key: string }; allow: string }

if (process.send) {
  let close: (() => void) | undefined
  process.on('message', (m: Open | { type: 'close' }) => {
    if (m?.type === 'open' && !close)
      tunnel(m).then(
        (t) => {
          close = t.close
          process.send?.({ type: 'ready', port: t.port })
        },
        (error: Error) => {
          process.send?.({ type: 'failed', message: error.message })
          process.disconnect()
        },
      )
    else if (m?.type === 'close') process.disconnect()
  })
  process.once('disconnect', () => {
    close?.()
    process.exit(0)
  })
}
