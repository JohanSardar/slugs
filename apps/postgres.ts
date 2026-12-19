import { localDatabase } from '../packages/db/local.ts'

// The embedded server owns its process signal handlers. Keep it running until
// the API and worker have drained and their database connections have closed.
process.umask(0o077)
const stop = await localDatabase()
if (!process.connected) await stop()
else {
  process.once('disconnect', () => void stop())
  process.send?.(process.env.DATABASE_URL)
}
