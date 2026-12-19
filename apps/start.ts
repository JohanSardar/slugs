import { fork, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { database, migrate, home, digest, id } from '../packages/db/index.ts'
import { pair, redeem } from '../packages/access/index.ts'
import { writeFile, rename, readFile } from 'node:fs/promises'

process.umask(0o077)
const secrets = join(homedir(), '.config', 'rinkie', 'sandboxes.env')
if (existsSync(secrets)) process.loadEnvFile(secrets)
async function startPostgres() {
  if (process.env.DATABASE_URL) return
  const child = fork(new URL('./postgres.ts', import.meta.url), [], {
    stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
    detached: true,
  })
  const [url] = await Promise.race([
    once(child, 'message'),
    once(child, 'exit').then(() => {
      throw new Error(
        'Could not start local PostgreSQL. Check RINKIE_PG_PORT and the Instance directory.',
      )
    }),
  ])
  process.env.DATABASE_URL = url
  child.once('exit', () => {
    if (!closing) void finish(1)
  })
  return child
}
let closing = false
const pg = await startPostgres()
const db = database()
const workers = new Set<ChildProcess>()
async function finish(code: number) {
  if (closing) return
  closing = true
  await Promise.all(
    [...workers].map(async (child) => {
      if (child.exitCode !== null || child.signalCode) return
      const ended = once(child, 'exit')
      child.kill('SIGTERM')
      const force = setTimeout(() => child.kill('SIGKILL'), 5000)
      await ended
      clearTimeout(force)
    }),
  )
  await db.close()
  if (pg?.connected) {
    const ended = once(pg, 'exit')
    pg.disconnect()
    await ended
  }
  process.exit(code)
}
function startBackups(config: string) {
  const failed = () =>
    console.error(
      'Automatic backups stopped. Check the backup configuration and restart the Instance.',
    )
  try {
    const scheduler = fork(
      new URL('../scripts/backup.ts', import.meta.url),
      ['automatic', '--config', config],
      {
        stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
      },
    )
    workers.add(scheduler)
    const stopped = (code: number | null | Error) => {
      if (workers.delete(scheduler) && !closing && code !== 0) failed()
    }
    scheduler.once('error', stopped)
    scheduler.once('exit', stopped)
  } catch {
    failed()
  }
}
function start(role: 'api' | 'worker') {
  const child = fork(new URL('./' + role + '/main.ts', import.meta.url), [], {
    stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
  })
  workers.add(child)
  child.once('exit', (code) => {
    workers.delete(child)
    if (closing) return
    if (role === 'worker' && code === null) {
      console.error('Restarting the interrupted worker')
      start('worker')
      return
    }
    void finish(code || 1)
  })
  return child
}
process
  .once('SIGINT', () => void finish(0))
  .once('SIGTERM', () => void finish(0))
  .once('disconnect', () => void finish(0))
try {
  await migrate(db)
  const path = join(home, 'pairing.txt')
  const old = existsSync(path) ? await readFile(path, 'utf8') : undefined
  const code =
    old && (await db.first('select 1 from pairings where digest=$1', [digest(old)]))
      ? old
      : await pair(db, 'Local desktop')
  await writeFile(path + '.tmp', code, { mode: 0o600 })
  await rename(path + '.tmp', path)
  // A launch identifier, never a credential. A restored Machine row cannot
  // make another worker contact a listener from an earlier desktop process.
  delete process.env.RINKIE_DESKTOP_RUN
  if (process.platform === 'darwin' && process.connected && process.env.RINKIE_DESKTOP_LAUNCH)
    process.env.RINKIE_DESKTOP_RUN = id()
  const server = start('api')
  start('worker')
  await once(server, 'message')
  if (process.env.RINKIE_DESKTOP_RUN) {
    // Keep native selections off the HTTP API, including for paired clients.
    const folder = (m: unknown): m is { type: 'desktop:folder' } =>
      !!m && typeof m === 'object' && 'type' in m && m.type === 'desktop:folder'
    process.on('message', (message) => {
      if (folder(message) && server.connected) server.send(message)
    })
    server.on('message', (message) => {
      if (folder(message) && process.connected) process.send?.(message)
    })
  }
  if (!closing && process.env.RINKIE_BACKUP_CONFIG) startBackups(process.env.RINKIE_BACKUP_CONFIG)
  console.log('Single-use pairing file: ' + path)
  if (process.env.RINKIE_DESKTOP_LAUNCH && process.connected) {
    const device = process.env.RINKIE_DESKTOP_LAUNCH === 'pair' ? await redeem(db, code) : undefined
    process.send?.({ ready: true, token: device?.token })
  } else process.send?.('ready')
} catch (error) {
  console.error('Could not start the Instance.', (error as Error).name)
  await finish(1)
}
