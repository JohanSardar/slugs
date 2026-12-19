import { database, localKey } from '../packages/db/index.ts'
import { pair } from '../packages/access/index.ts'
process.umask(0o077)
process.env.DATABASE_URL ??=
  'postgres://rinkie:' +
  localKey('postgres.key') +
  '@127.0.0.1:' +
  (process.env.RINKIE_PG_PORT || 54329) +
  '/postgres'
const db = database()
try {
  console.log(await pair(db, process.argv[2] || 'Owner device'))
} finally {
  await db.close()
}
