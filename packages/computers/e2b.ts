import { randomUUID } from 'node:crypto'
import { Sandbox as DesktopSandbox } from '@e2b/desktop'
import { CommandExitError, FileType, NotFoundError, Sandbox } from 'e2b'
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

const ID = /^[a-z0-9-]{1,64}$/
const DESKTOP_TAG = 'rinkie.desktop'

export async function openE2B(id?: string, wake = true): Promise<Computer> {
  if (id === undefined) {
    // Pausing on timeout keeps the Computer instead of deleting it.
    const options = {
      metadata: { [COMPUTER_TAG]: '1' },
      lifecycle: { onTimeout: 'pause' },
      network: { allowPublicTraffic: false },
    } as const
    if (process.env.RINKIE_E2B_DESKTOP === '1') {
      return wrap(
        await DesktopSandbox.create({
          ...options,
          metadata: { ...options.metadata, [DESKTOP_TAG]: '1' },
        }),
      )
    }
    return wrap(await Sandbox.create(options))
  }
  if (!ID.test(id)) throw new ComputerMissingError('e2b', id, 'not an E2B sandbox ID')
  try {
    const info = await Sandbox.getInfo(id)
    if (info.sandboxId !== id)
      throw new ComputerMissingError('e2b', id, 'provider returned a different sandbox')
    if (info.metadata[COMPUTER_TAG] !== '1')
      throw new ComputerMissingError('e2b', id, 'sandbox is not a Rinkie Computer')
    if (!wake && info.state !== 'running') throw new ComputerSleepingError()
    return wrap(
      info.metadata[DESKTOP_TAG] === '1'
        ? await DesktopSandbox.connect(id)
        : await Sandbox.connect(id),
    )
  } catch (error) {
    if (error instanceof NotFoundError)
      throw new ComputerMissingError('e2b', id, 'sandbox not found')
    throw error
  }
}

function wrap(sandbox: Sandbox): Computer {
  return {
    id: sandbox.sandboxId,
    location: 'e2b',
    desktop: relayDesktop('e2b/' + sandbox.sandboxId, async (signal): Promise<RelayTarget> =>
      cloudRelay(
        'e2b',
        sandbox.sandboxId,
        async (port) => ({
          origin: 'https://' + sandbox.getHost(port),
          // Older E2B sandboxes retain their original ingress policy through resume.
          headers: sandbox.trafficAccessToken
            ? { 'e2b-traffic-access-token': sandbox.trafficAccessToken }
            : undefined,
        }),
        async (command) => (await sandbox.commands.run(command, { timeoutMs: 0, signal })).stdout,
        (path) => sandbox.files.read(path, { signal }),
        signal,
      ),
    ),
    async exec(command, signal) {
      signal?.throwIfAborted()
      const marker = randomUUID()
      const handle = await sandbox.commands.run(command, {
        background: true,
        timeoutMs: 0,
        envs: { [EXEC_MARKER]: marker },
      })
      const kill = () =>
        void sandbox.commands
          .run(marker, { shell: ['/bin/sh', '-c', KILL_MARKED, 'sh'] }) // sh -c script sh <marker>
          .catch(() => {})
      signal?.addEventListener('abort', kill, { once: true })
      // The request may have been stopped while E2B was starting the command.
      if (signal?.aborted) kill()
      try {
        const result = await handle.wait()
        return { stdout: result.stdout, stderr: result.stderr, exitCode: result.exitCode }
      } catch (error) {
        if (signal?.aborted) throw abortError(signal)
        if (error instanceof CommandExitError)
          return { stdout: error.stdout, stderr: error.stderr, exitCode: error.exitCode }
        throw error
      } finally {
        signal?.removeEventListener('abort', kill)
      }
    },
    async read(path) {
      return sandbox.files.read(path, { format: 'bytes' })
    },
    async write(path, data) {
      await sandbox.files.write(path, data)
    },
    async list(path) {
      const entries = await sandbox.files.list(path)
      return entries.map((entry) => ({ name: entry.name, directory: entry.type === FileType.DIR }))
    },
    async busy() {
      const probe = await sandbox.commands.run(checkCommands)
      return probe.exitCode !== 0 || probe.stdout.trim() !== 'idle'
    },
    async sleep() {
      await sandbox.pause()
    },
    async destroy() {
      await sandbox.kill()
    },
  }
}
