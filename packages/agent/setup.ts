import { hasSetupAccess } from '../contracts/connections.ts'
import { catalog } from '../connectors/catalog.ts'
import type { ChatSetup } from '../contracts/index.ts'
import { type Tx, Problem } from '../db/index.ts'
import { allowed } from '../tools/connections.ts'
import { machineForRink } from '../tools/remote.ts'
import type { Job } from './work.ts'

/** A model can name a supported connection type, a catalog app or an
 * accessible resource. Only the owner supplies a server address or secret. */
export async function setupRequest(
  tx: Tx,
  j: Job,
  name: string,
  write?: boolean,
): Promise<ChatSetup> {
  if (!(await tx.first('select id from owner_personal_rinks where id=$1', [j.rink])))
    throw new Problem('Setup is available in a personal Rink’s conversation.')
  const key = name.trim().toLowerCase()
  if (key === 'computer') {
    return {
      target: 'setup',
      kind: 'computer',
      id: j.payload.computer ?? 'rink:' + j.rink,
      label: 'Computer',
    }
  }
  if (key === 'machine')
    return { target: 'setup', kind: 'machine', id: key, label: 'a folder', write }
  if (key === 'mcp' || key === 'webdav')
    return {
      target: 'setup',
      kind: 'custom',
      id: key,
      label: key === 'webdav' ? 'a WebDAV folder' : 'a custom server',
      write,
    }
  const account = (await allowed(tx, j)).find((a) => a.id === name)
  if (account)
    return { target: 'setup', kind: 'account', id: account.id, label: account.name, write }
  const entry = catalog.find((c) => c.id === key || c.name.toLowerCase() === key)
  if (entry) return { target: 'setup', kind: 'app', id: entry.id, label: entry.name, write }
  const machine = await tx.first('select id,name from machines where id=$1 and grants ? $2', [
    name,
    j.rink,
  ])
  if (machine)
    return { target: 'setup', kind: 'machine', id: machine.id, label: machine.name, write }
  throw new Problem('Unknown app, account or Machine. Search the app catalog with find.')
}

/** A successful setup answers one pending question. It cannot approve a
 * separate action. Check actual grants again after the sign-in window closes. */
export async function setupAnswer(tx: Tx, j: Job, setup: ChatSetup, selected: string) {
  if (setup.kind === 'computer') {
    const computer = await tx.first(
      `select name from computers where id=$1 and (owner=$2 or $2=any(members))
        and location<>'unconfigured' and state='running' and control is null
        and ($3::text is null or id=$3) for share`,
      [selected, j.rink, j.payload.computer],
    )
    if (!computer) throw new Problem('Choose a running computer this Rink can use.', 409)
    return 'The computer is ready.'
  }
  if (setup.kind === 'machine') {
    if (setup.id !== 'machine' && selected !== setup.id)
      throw new Problem('Choose the requested Machine.', 409)
    await machineForRink(tx, selected, j.rink, !!setup.write)
    return 'Folder access is ready.'
  }
  const account = (await allowed(tx, j)).find((a) => a.id === selected)
  const app = catalog.find((c) => c.id === setup.id)
  if (!account || account.error || !account.capabilities.length)
    throw new Problem('This Rink can’t use the account yet. Check its connection and access.', 409)
  const matches =
    setup.kind === 'custom'
      ? account.kind === setup.id
      : setup.kind === 'account'
        ? account.id === setup.id
        : app?.service
          ? account.kind === app.service &&
            account.capabilities.some((c) => c.services?.includes(app.id))
          : app && account.kind === 'mcp' && account.url === app.url
  if (!matches) throw new Problem('Choose a connected account for ' + setup.label + '.', 409)
  if (setup.write && account.grants[j.rink] !== 'write')
    throw new Problem('Read and write access is still required for this request.', 409)
  if (!hasSetupAccess(account, j.rink, setup))
    throw new Problem(
      'This sign-in doesn’t grant the requested action. Check the app’s permissions.',
      409,
    )
  return setup.kind === 'app' ? setup.label + ' is connected.' : 'Account access is ready.'
}
