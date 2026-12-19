import { openDaytona } from './daytona.ts'
import { openDocker } from './docker.ts'
import { openE2B } from './e2b.ts'

export { COMPUTER_TAG, ComputerMissingError } from './common.ts'

export type Location = 'e2b' | 'daytona' | 'docker'

export interface ExecResult {
  stdout: string
  stderr: string
  exitCode: number
}

export interface Entry {
  name: string
  directory: boolean
}

export type { Desktop } from './relay.ts'

export interface Computer {
  /** Provider runtime ID. Pass it back to `openComputer` to resume this Computer. */
  id: string
  location: Location
  /** Runs inside the Computer. A non-zero exit is a result, not an error. Aborting kills the command. */
  exec(command: string, signal?: AbortSignal): Promise<ExecResult>
  read(path: string): Promise<Uint8Array>
  /** Creates missing parent directories. */
  write(path: string, data: Uint8Array): Promise<void>
  list(path: string): Promise<Entry[]>
  /** Includes detached commands that outlived their original request. */
  busy(): Promise<boolean>
  /** Stops compute and keeps the disk. The next `openComputer(location, id)` resumes it. */
  sleep(): Promise<void>
  destroy(): Promise<void>
  desktop: import('./relay.ts').Desktop
}

/** Creates when no ID is given. With wake disabled, report a stopped runtime without starting it. */
export function openComputer(location: Location, id?: string, wake = true): Promise<Computer> {
  switch (location) {
    case 'e2b':
      return openE2B(id, wake)
    case 'daytona':
      return openDaytona(id, wake)
    case 'docker':
      return openDocker(id, wake)
    default:
      throw new Error(`Unknown Computer location: ${String(location satisfies never)}`)
  }
}
