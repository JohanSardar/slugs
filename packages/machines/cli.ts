import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { startBridge } from './server.ts'

const DEFAULT_PORT = 9471

const USAGE = `Rinkie Machine bridge (loopback-only folder receiver)

Environment variables:
  RINKIE_MACHINE_FOLDER      Required. Owner-selected folder to expose.
  RINKIE_MACHINE_TOKEN       Pairing token (mutually exclusive with RINKIE_MACHINE_TOKEN_FILE).
  RINKIE_MACHINE_TOKEN_FILE  Path to a file containing the pairing token.
  RINKIE_MACHINE_PORT        Optional. Loopback port (0-65535, default: ${DEFAULT_PORT}).

Example:
  RINKIE_MACHINE_FOLDER=/path/to/folder \\
  RINKIE_MACHINE_TOKEN="$(node -e "console.log(crypto.randomBytes(32).toString('base64url'))")" \\
  RINKIE_MACHINE_PORT=9471 \\
  node packages/machines/cli.ts
`

function parsePort(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === '') return DEFAULT_PORT
  if (!/^\d+$/.test(raw.trim())) {
    throw new Error('RINKIE_MACHINE_PORT must be an integer between 0 and 65535')
  }
  const port = Number(raw.trim())
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error('RINKIE_MACHINE_PORT must be an integer between 0 and 65535')
  }
  return port
}

async function resolveToken(env: NodeJS.ProcessEnv): Promise<string> {
  const inline = env.RINKIE_MACHINE_TOKEN
  const file = env.RINKIE_MACHINE_TOKEN_FILE
  if (inline && file) {
    throw new Error('Set either RINKIE_MACHINE_TOKEN or RINKIE_MACHINE_TOKEN_FILE, not both')
  }
  if (inline) {
    return inline.trim()
  }
  if (file) {
    const content = await readFile(file, 'utf8')
    return content.trim()
  }
  throw new Error('Missing RINKIE_MACHINE_TOKEN or RINKIE_MACHINE_TOKEN_FILE')
}

export async function runCli(
  argv: string[] = process.argv.slice(2),
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  if (argv.includes('--help') || argv.includes('-h')) {
    process.stdout.write(USAGE)
    return
  }

  const folder = env.RINKIE_MACHINE_FOLDER
  if (!folder || folder.trim().length === 0) {
    throw new Error('Missing RINKIE_MACHINE_FOLDER')
  }

  const token = await resolveToken(env)
  const port = parsePort(env.RINKIE_MACHINE_PORT)
  const bridge = await startBridge({ folder, token, port })

  // Never log the pairing token or file contents.
  process.stdout.write(
    `Rinkie Machine bridge listening on ${bridge.url} (folder: ${resolve(folder)})\n`,
  )

  await new Promise<void>((resolveExit) => {
    let shuttingDown = false
    const shutdown = () => {
      if (shuttingDown) return
      shuttingDown = true
      process.stdout.write('Stopping Rinkie Machine bridge...\n')
      void bridge.close().finally(() => {
        resolveExit()
      })
    }
    process.once('SIGINT', shutdown)
    process.once('SIGTERM', shutdown)
  })
}

const invokedPath = process.argv[1]
if (invokedPath && import.meta.url === pathToFileURL(resolve(invokedPath)).href) {
  runCli().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : 'Failed to start Machine bridge'
    process.stderr.write(`Error: ${message}\n\n${USAGE}`)
    process.exit(1)
  })
}
