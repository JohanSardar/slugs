import type { Location } from './providers.ts'

/** The label or metadata key every Computer carries, checked before reconnecting. */
export const COMPUTER_TAG = 'rinkie.computer'

/** Thrown when a Computer to resume no longer exists or is not one of ours. Never replaced silently. */
export class ComputerMissingError extends Error {
  constructor(location: Location, id: string, reason: string) {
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
export const EXEC_MARKER = 'RINKIE_EXEC'

/** A shell script that kills every process carrying marker `$1`. Run it inside the Computer. */
export const KILL_MARKED = `for p in /proc/[0-9]*; do grep -qzx "${EXEC_MARKER}=$1" "$p/environ" 2>/dev/null && kill -9 "\${p#/proc/}"; done`
