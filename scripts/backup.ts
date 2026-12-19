import { parseArgs } from 'node:util'
import { automatic } from '../packages/backup/automatic.ts'
import { BackupError, check } from '../packages/backup/index.ts'
import { inspect, listRinks, previewRink } from '../packages/backup/snapshot.ts'
import { configuration, destination, explain, isolate } from '../packages/backup/storage.ts'

const usage = `Usage: node scripts/backup.ts COMMAND
  create ARCHIVE [--live] KEY
  verify ARCHIVE KEY
  restore ARCHIVE NEW_HOME [--external] KEY
  list-rinks
  export-rink RINK_ID --preview CHOICES
  export-rink RINK_ID ARCHIVE CHOICES KEY
  import-rink ARCHIVE [--preview] CHOICES --routines disabled|preserve KEY
  list --config FILE
  automatic --config FILE

KEY       --key-file KEY or --config FILE (use an archive name with configured storage)
CHOICES   --memory include|exclude --temporary-chats include|exclude

Use --live for a running Instance. Otherwise stop embedded PostgreSQL cleanly.
Restore needs a new home. --external also requires RINKIE_RESTORE_DATABASE_URL.
An independent Rink copy excludes shared chats, grants, accounts and Run history.
Preserved Routines may run immediately. Use --preview to review the scope.
See docs/backup.md for whole-Instance recovery, S3 and scheduling.`

process.umask(0o077)
const stop = new AbortController()
const abort = () => stop.abort()
async function main() {
  const {
    values: v,
    positionals: args,
    tokens,
  } = parseArgs({
    options: {
      'key-file': { type: 'string' },
      config: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
      live: { type: 'boolean' },
      external: { type: 'boolean' },
      preview: { type: 'boolean' },
      memory: { type: 'string' },
      'temporary-chats': { type: 'string' },
      routines: { type: 'string' },
    },
    allowPositionals: true,
    tokens: true,
  })
  if (v.help) return console.log(usage)
  const options = tokens.flatMap((t) => (t.kind === 'option' ? [t.name] : []))
  check(new Set(options).size === options.length, usage)
  const [action, first, second] = args
  if (action === 'list-rinks') {
    check(args.length === 1 && !options.length, usage)
    return console.log(JSON.stringify(await listRinks(), null, 2))
  }
  const copy = action === 'export-rink' || action === 'import-rink'
  check(
    (!v.live || action === 'create') &&
      (!v.external || action === 'restore') &&
      (!v.preview || copy) &&
      (!v.routines || action === 'import-rink') &&
      (copy || (!v.memory && !v['temporary-chats'])),
    usage,
  )
  function choice(value?: string) {
    check(value === 'include' || value === 'exclude', usage)
    return value === 'include'
  }
  const selection = copy
    ? { memory: choice(v.memory), temporary: choice(v['temporary-chats']) }
    : undefined
  if (action === 'export-rink' && v.preview) {
    check(first && args.length === 2 && !v.config && !v['key-file'], usage)
    return console.log(
      JSON.stringify(await previewRink({ rink: first, selection: selection! }), null, 2),
    )
  }
  check(!!v.config !== !!v['key-file'], usage)
  const config = v.config ? configuration(v.config) : { keyFile: v['key-file']! }
  const { signal } = stop
  if (config.s3) isolate()
  const store = destination(config, signal)
  try {
    if (action === 'automatic' || action === 'list') {
      check(v.config && args.length === 1, usage)
      if (action === 'list') return console.log(JSON.stringify(await store.list(), null, 2))
      // The supervisor also starts this process for manual-only destinations.
      if (process.connected && !config.schedule) return
      return await automatic(config, store, signal)
    }
    check(
      first && args.length === (action === 'restore' || action === 'export-rink' ? 3 : 2),
      usage,
    )
    if (action === 'create' || action === 'export-rink') {
      const request = action === 'export-rink' ? { rink: first, selection: selection! } : undefined
      const report = await store.create(request ? second : first, !!v.live, request)
      console.log('Created and verified.', JSON.stringify(report, null, 2))
    } else if (action === 'verify' || action === 'restore') {
      const report = await store.read(first, (path) =>
        inspect(
          path,
          config.keyFile,
          action === 'verify'
            ? { action }
            : { action: 'restore', destination: second, external: !!v.external },
          signal,
        ),
      )
      console.log(action === 'verify' ? 'Verified.' : 'Restored.', JSON.stringify(report, null, 2))
    } else if (action === 'import-rink') {
      const routines = v.routines
      check(routines === 'disabled' || routines === 'preserve', usage)
      const report = await store.read(first, (path) =>
        inspect(
          path,
          config.keyFile,
          {
            action: 'import',
            selection: selection!,
            routines,
            preview: !!v.preview,
          },
          signal,
        ),
      )
      console.log(v.preview ? 'Preview.' : 'Imported.', JSON.stringify(report, null, 2))
    } else throw new BackupError(usage)
  } finally {
    store.close()
  }
}

// Never echo raw arguments, paths, credential material or provider diagnostics.
function diagnostic(error: unknown) {
  if (error instanceof BackupError) return error.message
  if (stop.signal.aborted) return 'Backup interrupted.'
  const code = (error as { code?: unknown })?.code
  if (typeof code === 'string' && code.startsWith('ERR_PARSE_ARGS')) return usage
  return explain(error)
}

process.once('disconnect', abort).once('SIGINT', abort).once('SIGTERM', abort)
try {
  await main()
} catch (error) {
  console.error(diagnostic(error))
  process.exitCode = 1
} finally {
  if (process.connected) process.disconnect()
}
