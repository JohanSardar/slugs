import { randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { Daytona, DaytonaNotFoundError, type Sandbox } from '@daytonaio/sdk'
import {
  abortError,
  COMPUTER_TAG,
  ComputerMissingError,
  EXEC_MARKER,
  KILL_MARKED,
} from './common.ts'
import { ComputerSleepingError, checkCommands } from './idle.ts'
import { cloudRelay } from './cloud-relay.ts'
import type { Computer } from './providers.ts'
import { relayDesktop, type RelayTarget } from './relay.ts'

// A UUID, so `get` can never resolve a sandbox by name instead.
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

let client: Daytona | undefined

const quote = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`

export async function openDaytona(id?: string, wake = true): Promise<Computer> {
  client ??= new Daytona()
  if (id === undefined) {
    return wrap(
      client,
      await client.create({ labels: { [COMPUTER_TAG]: '1' }, public: false, ephemeral: false }),
    )
  }
  if (!ID.test(id)) throw new ComputerMissingError('daytona', id, 'not a Daytona sandbox ID')
  let sandbox: Sandbox
  try {
    sandbox = await client.get(id)
  } catch (error) {
    if (error instanceof DaytonaNotFoundError)
      throw new ComputerMissingError('daytona', id, 'sandbox not found')
    throw error
  }
  // waitUntilStopped only accepts stopped or destroyed. A pause or archive
  // finishes in a different state. Keep the SDK's existing 60-second wait.
  const deadline = Date.now() + 60_000
  for (;;) {
    if (sandbox.id !== id)
      throw new ComputerMissingError('daytona', id, 'provider returned a different sandbox')
    if (sandbox.labels[COMPUTER_TAG] !== '1')
      throw new ComputerMissingError('daytona', id, 'sandbox is not a Rinkie Computer')
    if (sandbox.state !== 'pausing' && sandbox.state !== 'archiving') break
    if (!wake) throw new ComputerSleepingError()
    if (Date.now() >= deadline) throw new Error(`Daytona Computer ${id} is still ${sandbox.state}`)
    await wait(1000)
    await sandbox.refreshData()
  }
  switch (sandbox.state) {
    case 'started':
      break
    case 'starting':
    case 'resuming':
    case 'restoring':
      await sandbox.waitUntilStarted()
      break
    case 'stopping':
      if (!wake) throw new ComputerSleepingError()
      await sandbox.waitUntilStopped()
      await sandbox.start()
      break
    case 'stopped':
    case 'archived':
    case 'paused':
      if (!wake) throw new ComputerSleepingError()
      await sandbox.start()
      break
    case 'destroyed':
    case 'destroying':
      throw new ComputerMissingError('daytona', id, `sandbox is ${sandbox.state}`)
    default:
      throw new Error(
        `Daytona Computer ${id} is ${sandbox.state ?? 'in an unknown state'}${sandbox.errorReason ? `: ${sandbox.errorReason}` : ''}`,
      )
  }
  return wrap(client, sandbox)
}

function wrap(client: Daytona, sandbox: Sandbox): Computer {
  return {
    id: sandbox.id,
    location: 'daytona',
    async exec(command, signal) {
      signal?.throwIfAborted()
      // Session output is line-framed and its shell is shared, so run a child shell that writes
      // exact stdout and stderr to files. The marker lets an abort kill the whole process tree.
      const run = `rinkie-${randomUUID()}`
      const out = `/tmp/${run}.out`
      const err = `/tmp/${run}.err`
      await sandbox.process.createSession(run)
      try {
        signal?.throwIfAborted()
        // Closing a Daytona terminal kills its process group, including nohup jobs.
        // Give this command its own session and wait for the shell's actual exit code.
        const { cmdId } = await sandbox.process.executeSessionCommand(run, {
          command: `${EXEC_MARKER}=${run} setsid -w sh -c ${quote(command)} </dev/null >${out} 2>${err}`,
          runAsync: true,
        })
        // Poll with backoff, so no HTTP request has to outlive the command.
        let exitCode: number | undefined
        for (let delay = 50; exitCode === undefined; delay = Math.min(delay * 2, 1000)) {
          await wait(delay, undefined, { signal })
          exitCode = (await sandbox.process.getSessionCommand(run, cmdId)).exitCode ?? undefined
        }
        const [stdout, stderr] = await Promise.all([
          sandbox.fs.downloadFile(out),
          sandbox.fs.downloadFile(err),
        ])
        signal?.throwIfAborted()
        return { stdout: stdout.toString(), stderr: stderr.toString(), exitCode }
      } catch (error) {
        if (signal?.aborted) {
          await sandbox.process
            .executeCommand(`sh -c ${quote(KILL_MARKED)} sh ${run}`)
            .catch(() => {})
          throw abortError(signal)
        }
        throw error
      } finally {
        void Promise.allSettled([
          sandbox.process.executeCommand(`rm -f ${out} ${err}`),
          sandbox.process.deleteSession(run),
        ])
      }
    },
    async read(path) {
      return new Uint8Array(await sandbox.fs.downloadFile(path))
    },
    async write(path, data) {
      await sandbox.fs.uploadFile(Buffer.from(data), path)
    },
    async list(path) {
      const entries = await sandbox.fs.listFiles(path)
      return entries.map((entry) => ({ name: entry.name, directory: entry.isDir }))
    },
    async busy() {
      const probe = await sandbox.process.executeCommand(checkCommands)
      return probe.exitCode !== 0 || probe.result.trim() !== 'idle'
    },
    async sleep() {
      await sandbox.stop()
    },
    async destroy() {
      await client.delete(sandbox)
    },
    desktop: relayDesktop('daytona/' + sandbox.id, async (signal): Promise<RelayTarget> =>
      cloudRelay(
        'daytona',
        sandbox.id,
        async (port) => {
          if (sandbox.public !== false) throw new Error()
          const { url, token } = await sandbox.getPreviewLink(port)
          if (!token) throw new Error()
          return { origin: url, headers: { 'X-Daytona-Preview-Token': token } }
        },
        async (command) => {
          const result = await sandbox.process.executeCommand(command, undefined, undefined, 0)
          if (result.exitCode !== 0) throw new Error()
          return result.result
        },
        async (path) => (await sandbox.fs.downloadFile(path)).toString(),
        signal,
      ),
    ),
  }
}
