import { spawn } from 'node:child_process'
import { mkdir, realpath } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { z } from 'zod'
import type { AddTool } from '../agent/effects.ts'
import { home, Problem } from '../db/index.ts'

const limits = {
  timeoutMs: z.int().positive(),
  maxBytes: z.int().positive().describe('Maximum combined output bytes.'),
}
type Limits = { timeoutMs: number; maxBytes: number }

async function directory(rink: string, chat?: string) {
  const root = join(home, 'workspaces')
  const key = (id: string) => Buffer.from(id).toString('hex')
  const relative = join(key(rink), chat ? 'chat-' + key(chat) : 'private')
  const dir = join(root, relative)
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const canonical = await realpath(dir)
  if (canonical !== join(await realpath(home), 'workspaces', relative))
    throw new Problem('Invalid workspace directory.')
  return canonical
}

// The shell and all its descendants receive a fresh environment and an OS sandbox.
// Never fall back to running a command with the worker's own access.
function sandbox(dir: string, command: string[]) {
  if (process.platform === 'darwin')
    return [
      '/usr/bin/sandbox-exec',
      '-D',
      'WORK=' + dir,
      '-D',
      'NODE=' + process.execPath,
      '-p',
      `
    (version 1)
    (deny default)
    (import "system.sb")
    (allow file-read-metadata (require-all (vnode-type DIRECTORY) (subpath "/")))
    (allow process-fork process-exec sysctl-read)
    (allow signal (target self))
    (allow file-read* file-map-executable
      (literal (param "NODE")) (subpath "/System") (subpath "/usr/bin") (subpath "/usr/lib") (subpath "/bin")
      (subpath "/usr/share") (subpath "/usr/local/bin") (subpath "/usr/local/lib")
      (subpath "/opt/homebrew/bin") (subpath "/opt/homebrew/Cellar") (subpath "/opt/homebrew/opt")
      (subpath "/Library/Frameworks/Python.framework") (literal "/dev/urandom") (literal "/dev/random"))
    (allow file-read* file-write* file-map-executable (subpath (param "WORK")))
    (allow file-read* file-write* (literal "/dev/null"))
  `,
      ...command,
    ]
  if (process.platform === 'linux')
    return [
      '/usr/bin/bwrap',
      '--unshare-all',
      '--die-with-parent',
      '--new-session',
      ...['/usr', '/bin', '/lib', '/lib64'].flatMap((path) => ['--ro-bind-try', path, path]),
      '--dev',
      '/dev',
      '--proc',
      '/proc',
      '--bind',
      dir,
      dir,
      '--chdir',
      dir,
      '--',
      ...command,
    ]
  throw new Problem('No supported workspace sandbox on this system.')
}

async function run(
  dir: string,
  command: string[],
  limits: Limits,
  signal?: AbortSignal,
  input = '',
) {
  signal?.throwIfAborted()
  const timeout = AbortSignal.timeout(limits.timeoutMs)
  const [file, ...args] = sandbox(dir, command)
  const child = spawn(file, args, {
    cwd: dir,
    detached: true,
    env: {
      HOME: dir,
      TMPDIR: dir,
      PATH:
        (process.platform === 'darwin' ? dirname(process.execPath) + ':' : '') +
        '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin',
      LANG: 'en_US.UTF-8',
    },
  })
  const chunks: Buffer[] = []
  let bytes = 0,
    truncated = false
  function collect(chunk: Buffer) {
    const part = chunk.subarray(0, limits.maxBytes - bytes)
    if (part.length) chunks.push(part)
    bytes += part.length
    if (part.length < chunk.length) truncated = true
  }
  child.stdout.on('data', collect)
  child.stderr.on('data', collect)
  child.stdin.on('error', () => {})
  child.stdin.end(input)
  const stop = () => {
    if (!child.pid) return
    try {
      process.kill(-child.pid, 'SIGKILL')
    } catch {
      /* already exited */
    }
  }
  const cancel = signal ? AbortSignal.any([signal, timeout]) : timeout
  cancel.addEventListener('abort', stop, { once: true })
  child.once('exit', stop)
  try {
    const exitCode = await new Promise<number | null>((resolve, reject) => {
      child.once('error', () =>
        reject(new Problem('Workspace sandbox unavailable. Linux requires bubblewrap.')),
      )
      child.once('close', resolve)
    })
    if (cancel.aborted) throw new Problem('Workspace operation timed out or was cancelled.')
    return { exitCode, output: Buffer.concat(chunks).toString(), truncated }
  } finally {
    cancel.removeEventListener('abort', stop)
  }
}

export function registerWorkspace(add: AddTool, rink: string, chat?: string) {
  const work = () => directory(rink, chat)
  add(
    'bash',
    'Run Bash in your persistent local workspace, without network access. Read, write and search its files here, and use python3 or node for scripts.',
    z.object({ command: z.string().min(1), ...limits }),
    async (_, v) => ({
      local: async (signal) =>
        run(await work(), ['/bin/bash', '--noprofile', '--norc', '-c', v.command], v, signal),
    }),
  )
}
