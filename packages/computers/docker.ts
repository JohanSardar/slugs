import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { Socket } from 'node:net'
import { homedir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import { parseEnv } from 'node:util'
import {
  abortError,
  type Computer,
  COMPUTER_TAG,
  ComputerMissingError,
  EXEC_MARKER,
  KILL_MARKED,
} from './common.ts'
import { desktopProcesses, dockerRelay, install } from './docker-relay.ts'
import { ComputerSleepingError } from './idle.ts'
import { connectedInput, relayDesktop } from './relay.ts'

const config = join(homedir(), '.config', 'slugs', 'sandboxes.env')

function readConfig() {
  try {
    return readFileSync(config, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return ''
    throw error
  }
}

// apps/start loads the file before forking. Workers that inherited its value
// must still follow subsequent edits, including a switch back to local Docker.
let inherited =
  process.env.DOCKER_HOST && process.env.DOCKER_HOST === parseEnv(readConfig()).DOCKER_HOST
    ? process.env.DOCKER_HOST
    : null

export function dockerHost() {
  const current = process.env.DOCKER_HOST
  if (current && current !== inherited) return current
  return parseEnv(readConfig()).DOCKER_HOST || null
}

export function saveDockerHost(host: string | null) {
  const source = readConfig()
  const lines = source.replace(/^[ \t]*(?:export[ \t]+)?DOCKER_HOST[ \t]*=.*(?:\r?\n|$)/gm, '')
  const newline = source.includes('\r\n') ? '\r\n' : '\n'
  const separator = lines && !lines.endsWith('\n') ? newline : ''
  const next = host ? lines + separator + 'DOCKER_HOST=' + host + newline : lines
  mkdirSync(dirname(config), { recursive: true, mode: 0o700 })
  const temp = config + '.' + randomUUID()
  try {
    writeFileSync(temp, next, { mode: 0o600, flag: 'wx' })
    renameSync(temp, config)
  } finally {
    rmSync(temp, { force: true })
  }
  inherited = host
  if (host) process.env.DOCKER_HOST = host
  else delete process.env.DOCKER_HOST
  void prepareImage()
}

export function dockerEnv(host = dockerHost()) {
  const path = process.env.PATH?.split(delimiter) ?? []
  if (process.platform === 'darwin') path.push('/opt/homebrew/bin', '/usr/local/bin')
  const env: NodeJS.ProcessEnv = { ...process.env, PATH: [...new Set(path)].join(delimiter) }
  if (host) env.DOCKER_HOST = host
  else delete env.DOCKER_HOST
  return env
}

// The default Linux image for a new Computer. Commands run only inside the container, never on the host.
const IMAGE = 'debian:stable-slim'
const ID = /^[0-9a-f]{64}$/
// The same image with the desktop already installed, so a new Computer's browser opens in seconds.
const NAME = 'slugs-computer'
const PREPARED = NAME + ':' + createHash('sha256').update(IMAGE + install).digest('hex').slice(0, 12)
const preparing = new Map<string, Promise<void>>()

/** Builds the prepared image on the Docker host once, in the background. Never throws. */
export function prepareImage(host = dockerHost()) {
  const key = host ?? ''
  const pending =
    preparing.get(key) ??
    (async () => {
      const run = (args: string[]) => docker(args, undefined, host)
      if ((await run(['image', 'inspect', PREPARED])).code === 0) return
      // One fixed name, so a build cut short by a restart is replaced instead of left running.
      const name = NAME + '-prepare'
      await run(['rm', '--force', name])
      try {
        await check(['run', '--detach', '--init', '--name', name, IMAGE, 'sleep', 'infinity'], run)
        await check(['exec', name, 'sh', '-ec', install], run)
        await check(['commit', name, PREPARED], run)
      } finally {
        await run(['rm', '--force', name])
      }
      // Earlier versions stay only while a Computer still uses them.
      const tags = await check(['images', NAME, '--format', '{{.Repository}}:{{.Tag}}'], run)
      for (const tag of tags.toString().split('\n'))
        if (tag && tag !== PREPARED) await run(['image', 'rm', tag])
    })()
      .catch(() => {})
      .finally(() => preparing.delete(key))
  preparing.set(key, pending)
  return pending
}

interface Output {
  stdout: Buffer
  stderr: Buffer
  code: number
}

/** Runs the docker CLI directly, without a host shell. */
function docker(args: string[], input?: Uint8Array, host = dockerHost()): Promise<Output> {
  return new Promise((resolve, reject) => {
    const child = spawn('docker', args, { env: dockerEnv(host), stdio: ['pipe', 'pipe', 'pipe'] })
    const stdout: Buffer[] = []
    const stderr: Buffer[] = []
    child.stdout.on('data', (chunk: Buffer) => stdout.push(chunk))
    child.stderr.on('data', (chunk: Buffer) => stderr.push(chunk))
    child.on('error', reject)
    child.on('close', (code) =>
      resolve({ stdout: Buffer.concat(stdout), stderr: Buffer.concat(stderr), code: code ?? -1 }),
    )
    child.stdin.on('error', reject)
    child.stdin.end(input)
  })
}

// Keep the SSH connection warm across inspect and exec. The helper runs on the
// Docker host, outside the Computer, so it never keeps an idle Computer busy.
// Only this constant crosses the remote shell. Commands and paths are argv
// data on stdin, and Docker still owns process isolation and exit status.
const helper = String.raw`
import base64, json, subprocess, sys, threading
lock = threading.Lock()
def run(request):
    key, args, data = request
    try:
        result = subprocess.run(["docker", *args], input=base64.b64decode(data), capture_output=True)
        reply = [key, result.returncode, base64.b64encode(result.stdout).decode(), base64.b64encode(result.stderr).decode()]
    except Exception as error:
        reply = [key, -1, "", base64.b64encode(str(error).encode()).decode()]
    with lock:
        print(json.dumps(reply), flush=True)
print("ready", flush=True)
for line in sys.stdin:
    threading.Thread(target=run, args=(json.loads(line),)).start()
`

type Bridge = ReturnType<typeof connect>
const bridges = new Map<string, Bridge>()

function connect(host: string, id: string, target: string[]) {
  const child = spawn('ssh', ['-T', '-o', 'BatchMode=yes', ...target, `python3 -c '${helper}'`], {
    env: dockerEnv(host),
    stdio: ['pipe', 'pipe', 'ignore'],
  })
  // An idle bridge must not keep a CLI caller or a draining worker alive.
  function referenced(active: boolean) {
    const method = active ? 'ref' : 'unref'
    child[method]()
    for (const stream of [child.stdin, child.stdout]) {
      if (stream instanceof Socket) stream[method]()
    }
  }
  const pending = new Map<string, (out: Output) => void>()
  const ready = Promise.withResolvers<boolean>()
  let timer: NodeJS.Timeout | undefined
  let closed = false
  function close() {
    if (closed) return
    closed = true
    clearTimeout(timer)
    if (bridges.get(id) === bridge) bridges.delete(id)
    ready.resolve(false)
    child.stdin.end()
    // A lost response may already have changed files. Never replay it.
    for (const finish of pending.values())
      finish({ code: -1, stdout: Buffer.alloc(0), stderr: Buffer.from('Docker connection lost') })
    pending.clear()
  }
  const bridge = {
    host,
    close,
    async run(args: string[], input?: Uint8Array) {
      if (!(await ready.promise) || closed) return docker(args, input, host)
      referenced(true)
      clearTimeout(timer)
      const key = randomUUID()
      const result = Promise.withResolvers<Output>()
      pending.set(key, result.resolve)
      child.stdin.write(
        JSON.stringify([key, args, Buffer.from(input ?? []).toString('base64')]) + '\n',
      )
      return result.promise
    },
  }
  child.on('error', close)
  child.stdin.on('error', close)
  child.on('close', close)
  const lines = createInterface({ input: child.stdout })
  lines.on('error', close)
  lines.on('line', (line) => {
    if (line === 'ready') return ready.resolve(true)
    try {
      const [key, code, stdout, stderr] = JSON.parse(line)
      const finish = pending.get(key)
      if (!finish) return close()
      finish({ code, stdout: Buffer.from(stdout, 'base64'), stderr: Buffer.from(stderr, 'base64') })
      pending.delete(key)
      if (!pending.size) {
        referenced(false)
        timer = setTimeout(close, 60_000).unref()
      }
    } catch {
      close()
    }
  })
  return bridge
}

function remote(id: string, host: string | null) {
  const existing = bridges.get(id)
  if (existing && existing.host === host) return existing
  existing?.close()
  const match = host?.match(/^ssh:\/\/(?:([\w.+-]+)@)?([\w][\w.-]*|\[[\da-f:]+\])(?::(\d+))?\/?$/i)
  if (!host || !match || process.platform === 'win32') return
  const [, user, name, port] = match
  const target = [
    ...(user ? ['-l', user] : []),
    ...(port ? ['-p', port] : []),
    '--',
    name.replace(/^\[|\]$/g, ''),
  ]
  const bridge = connect(host, id, target)
  bridges.set(id, bridge)
  return bridge
}

function transport(id: string, host: string | null) {
  return (args: string[], input?: Uint8Array) =>
    remote(id, host)?.run(args, input) ?? docker(args, input, host)
}

async function check(args: string[], run = docker, input?: Uint8Array): Promise<Buffer> {
  const out = await run(args, input)
  if (out.code !== 0) throw new Error(`docker ${args[0]} failed: ${out.stderr.toString().trim()}`)
  return out.stdout
}

interface Inspect {
  Id: string
  State: { Running: boolean; Paused: boolean }
  Config: { Labels: Record<string, string> | null }
  Mounts: unknown[]
  HostConfig: { Privileged: boolean; NetworkMode: string }
}

export async function openDocker(id?: string, wake = true): Promise<Computer> {
  const host = dockerHost()
  if (id === undefined) {
    const ready = (await docker(['image', 'inspect', PREPARED], undefined, host)).code === 0
    if (!ready) void prepareImage(host)
    // No volumes, binds, host network or privileges. The keep-alive process holds the container open.
    const created = await check([
      'run',
      '--detach',
      '--init',
      '--label',
      `${COMPUTER_TAG}=1`,
      '--name',
      `slugs-computer-${randomUUID()}`,
      ready ? PREPARED : IMAGE,
      'sleep',
      'infinity',
    ])
    id = created.toString().trim()
    if (!ID.test(id)) throw new Error('docker run returned an unexpected container ID')
    return wrap(id, host)
  }
  if (!ID.test(id)) throw new ComputerMissingError('docker', id, 'not a full container ID')
  const run = transport(id, host)
  const out = await run(['container', 'inspect', id])
  if (out.code !== 0) {
    if (/no such (object|container)/i.test(out.stderr.toString()))
      throw new ComputerMissingError('docker', id, 'container not found')
    throw new Error(`docker inspect failed: ${out.stderr.toString().trim()}`)
  }
  const [info] = JSON.parse(out.stdout.toString()) as Inspect[]
  if (!info || info.Id !== id)
    throw new ComputerMissingError('docker', id, 'docker returned a different container')
  if (info.Config.Labels?.[COMPUTER_TAG] !== '1')
    throw new ComputerMissingError('docker', id, 'container is not a Slugs Computer')
  if (
    info.Mounts.length > 0 ||
    info.HostConfig.Privileged ||
    info.HostConfig.NetworkMode === 'host'
  ) {
    throw new ComputerMissingError(
      'docker',
      id,
      'container has host mounts, privileges or host networking',
    )
  }
  if (!wake && (info.State.Paused || !info.State.Running)) throw new ComputerSleepingError()
  if (info.State.Paused) await check(['unpause', id], run)
  else if (!info.State.Running) await check(['start', id], run)
  return wrap(id, host)
}

// Only reuse a pipe pinned to the previously inspected full container ID.
export function activeDockerInput(id: string) {
  return connectedInput('docker/' + id) ? wrap(id) : undefined
}

function wrap(id: string, host = dockerHost()): Computer {
  const run = transport(id, host)
  const execute = (args: string[], input?: Uint8Array) => check(args, run, input)
  async function stop(args: string[]) {
    try {
      await execute(args)
    } finally {
      bridges.get(id)?.close()
    }
  }
  return {
    id,
    location: 'docker',
    desktop: relayDesktop('docker/' + id, (signal) => dockerRelay(id, signal)),
    async exec(command, signal) {
      signal?.throwIfAborted()
      const marker = randomUUID()
      const kill = () => void run(['exec', id, 'sh', '-c', KILL_MARKED, 'sh', marker])
      signal?.addEventListener('abort', kill, { once: true })
      try {
        const out = await run([
          'exec',
          '--env',
          `${EXEC_MARKER}=${marker}`,
          id,
          'sh',
          '-c',
          command,
        ])
        if (signal?.aborted) throw abortError(signal)
        return { stdout: out.stdout.toString(), stderr: out.stderr.toString(), exitCode: out.code }
      } finally {
        signal?.removeEventListener('abort', kill)
      }
    },
    async read(path) {
      return new Uint8Array(await execute(['exec', id, 'cat', '--', path]))
    },
    async write(path, data) {
      await execute(
        [
          'exec',
          '--interactive',
          id,
          'sh',
          '-c',
          'mkdir -p -- "$(dirname -- "$1")" && cat > "$1"',
          'sh',
          path,
        ],
        data,
      )
    },
    async list(path) {
      const out = await execute([
        'exec',
        id,
        'find',
        '-H',
        path,
        '-mindepth',
        '1',
        '-maxdepth',
        '1',
        '-printf',
        '%Y %f\\0',
      ])
      return out
        .toString()
        .split('\0')
        .filter(Boolean)
        .map((line) => ({ name: line.slice(2), directory: line[0] === 'd' }))
    },
    async busy() {
      // This adapter starts exactly docker-init and its sleep child. A detached
      // process still appears in docker top, even after clearing its environment.
      const pids = await execute(['top', id, '-eo', 'pid'])
      const [, init, keepAlive, ...other] = pids.toString().trim().split('\n')
      if (!init || !keepAlive) return true
      if (!other.length) return false
      // On a desktop only init, its sleep child and this probe should remain.
      const probe = await run(['exec', id, 'sh', '-ec', desktopProcesses])
      return probe.code !== 0 || probe.stdout.toString().trim().split('\n').length !== 3
    },
    sleep: () => stop(['stop', id]),
    destroy: () => stop(['rm', '--force', id]),
  }
}
