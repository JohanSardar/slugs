import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { home, localKey } from './index.ts'

export async function localDatabase() {
  if (process.env.DATABASE_URL) return async () => {}
  const { default: EmbeddedPostgres } = await import('embedded-postgres')
  const password = localKey('postgres.key'),
    port = Number(process.env.SLUGS_PG_PORT || 54329)
  const databaseDir = join(home, 'postgres')
  const server = new EmbeddedPostgres({
    databaseDir,
    port,
    // The cluster's bootstrap role keeps its former name: existing clusters were created with it.
    user: 'rinkie',
    password,
    authMethod: 'scram-sha-256',
    autoRehydrateSymlinks: true,
    postgresFlags: ['-h', '127.0.0.1', '-k', home],
    onLog: () => {},
    onError: () => {},
  })
  if (!existsSync(join(databaseDir, 'PG_VERSION'))) await server.initialise()
  await server.start()
  process.env.DATABASE_URL = `postgresql://rinkie:${password}@127.0.0.1:${port}/postgres`
  return () => server.stop()
}
