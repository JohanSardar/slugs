/** The label or metadata key every Computer carries, checked before reconnecting. Existing
 * Computers carry it under the former name, so it keeps that name. */
export const COMPUTER_TAG = 'rinkie.computer'

/** Thrown when a Computer to resume no longer exists or is not one of ours. Never replaced silently. */
export class ComputerMissingError extends Error {
  constructor(location: 'docker', id: string, reason: string) {
    super(`${location} Computer ${id} cannot be resumed: ${reason}`)
    this.name = 'ComputerMissingError'
  }
}

export function abortError(signal: AbortSignal): Error {
  return signal.reason instanceof Error
    ? signal.reason
    : new DOMException('Command aborted', 'AbortError')
}

/** Every process a command starts inherits this variable, so an abort can find the whole tree. */
export const EXEC_MARKER = 'SLUGS_EXEC'

/** A shell script that kills every process carrying marker `$1`. Run it inside the Computer. */
export const KILL_MARKED = `for p in /proc/[0-9]*; do grep -qzx "${EXEC_MARKER}=$1" "$p/environ" 2>/dev/null && kill -9 "\${p#/proc/}"; done`

export interface ExecResult {
  stdout: string
  stderr: string
  exitCode: number
}

export interface Entry {
  name: string
  directory: boolean
}

export interface Computer {
  /** Container ID. Pass it back to `openDocker` to resume this Computer. */
  id: string
  location: 'docker'
  /** Runs inside the Computer. A non-zero exit is a result, not an error. Aborting kills the command. */
  exec(command: string, signal?: AbortSignal): Promise<ExecResult>
  read(path: string): Promise<Uint8Array>
  /** Creates missing parent directories. */
  write(path: string, data: Uint8Array): Promise<void>
  list(path: string): Promise<Entry[]>
  /** Includes detached commands that outlived their original request. */
  busy(): Promise<boolean>
  /** Stops compute and keeps the disk. The next `openDocker(id)` resumes it. */
  sleep(): Promise<void>
  destroy(): Promise<void>
  desktop: import('./relay.ts').Desktop
}
