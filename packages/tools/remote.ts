import { z } from 'zod'
import { desktopRun, id, type DB, type Query, type Tx, NotSent, Problem } from '../db/index.ts'
import { ReviewRequired } from '../access/handoff.ts'
import { unseal } from '../access/index.ts'
import {
  type Machine,
  MachineBridgeError,
  machineList,
  machineRead,
  machineWrite,
} from '../machines/index.ts'
import { fileVersionInfo, readFileVersion, saveFile } from '../library/index.ts'
import { inputOp, operate, operation } from '../computers/service.ts'
import { guard, guardSend, type Job } from '../agent/work.ts'
import type { Output } from '../agent/effects.ts'
import { ref } from './cards.ts'
import { project } from '../harnesses/result.ts'
import { harnessCommand, source } from '../harnesses/session.ts'
import type { Harness } from '../contracts/harnesses.ts'

export const command = z.discriminatedUnion('op', [
  ...operation.options,
  z.object({ op: z.literal('import'), path: z.string(), name: z.string(), mime: z.string() }),
  z.object({ op: z.literal('export'), path: z.string(), source: ref }),
  z.object({ op: z.literal('write_text'), path: z.string(), text: z.string() }),
])
export const remote = z.object({
  target: z.enum(['machine', 'computer']),
  id: z.string(),
  request: command,
  review: z.boolean().optional(),
})
type Resume = { op: 'resume'; receipt: string }
export type RemoteAction = {
  target: 'machine' | 'computer'
  account: string
  version: number
  label: string
  tool: string
  args: z.output<typeof command> | Resume
  grant?: string
  observation?: string
  harness?: { cli: Harness; prompt: string; grant: string; previous?: string }
}
function unavailableSource(error: unknown): never {
  if (error instanceof Problem)
    throw new NotSent(
      'The requested Library version is unavailable. Nothing was sent.',
      error.status,
    )
  throw error
}
function requireSharing(
  machine: { desktop?: boolean; desktop_run?: string; linked?: boolean; url?: string },
  name: string,
) {
  // A folder shared from a remote Mac is live while its link is on and the Mac is connected.
  if (machine.linked) {
    if (!machine.url)
      throw new NotSent(
        name + ' is offline. Its Mac reconnects while Rinkie stays open there. Nothing was sent.',
        503,
      )
    return
  }
  if (machine.desktop && (!machine.desktop_run || machine.desktop_run !== desktopRun))
    throw new NotSent(
      name +
        ' is stopped. Choose the same folder again in Connections on the Mac to resume sharing. Nothing was sent.',
      409,
    )
}
// Check the same live folder and Rink grant when returning from setup and
// when preparing an operation. Neither check sends anything to the Machine.
export async function machineForRink(tx: Tx, key: string, rink: string, write: boolean) {
  const info = await tx.first(
    `select name,coalesce((grant_versions->>$2)::int,version) as version,grants,
       desktop_folder is not null as desktop,desktop_run,link_secret is not null as linked,url
     from machines where id=$1 and grants ? $2`,
    [key, rink],
  )
  if (!info) throw new NotSent('No linked Machine with that id grants this Rink access.', 404)
  requireSharing(info, info.name)
  if (write && info.grants[rink] !== 'write')
    throw new NotSent(info.name + ' grants this Rink read access only.', 403)
  return info
}
export async function remoteAction(
  tx: Tx,
  j: Job,
  v: Omit<z.output<typeof remote>, 'request'> & { request: RemoteAction['args'] },
) {
  if (v.target === 'computer' && j.payload.computer && v.id !== j.payload.computer)
    throw new NotSent('This request is limited to the selected Computer.', 403)
  const op = v.request.op
  const write = !['list', 'read', 'import', 'screen'].includes(op)
  const info =
    v.target === 'machine'
      ? await machineForRink(tx, v.id, j.rink, write)
      : await tx.first(
          `select c.name,0 as version,c.access_grants->>$2 as grant_id,o.observation from computers c
           left join screen_observations o on o.computer=c.id and o.run=$3
             and o.generation=$4 and o.revision=$5
           where c.id=$1 and (c.owner=$2 or $2=any(c.members))`,
          [v.id, j.rink, j.id, j.generation, j.revision],
        )
  if (!info) throw new NotSent('No Computer with that id grants this Rink access.', 404)
  if (v.target === 'machine') {
    if (!['list', 'read', 'write_text', 'import', 'export'].includes(op))
      throw new NotSent('Machines support list, read, write_text, import and export.')
  }
  if (v.request.op === 'export')
    await fileVersionInfo(tx, v.request.source, j, true).catch(unavailableSource)
  const action: RemoteAction = {
    target: v.target,
    account: v.id,
    label: info.name,
    tool: op,
    args: v.request,
    version: info.version,
    grant: info.grant_id,
  }
  const { mode } = await tx.one('select mode from rinks where id=$1', [j.rink])
  const review = write && (mode === 'ask' || v.review)
  // Only the stored action, never model-supplied arguments, carries this observation.
  if (v.target === 'computer' && inputOp(op) && info.observation)
    action.observation = info.observation
  return { action, review }
}
// The same check protects both starting a connection and handing off the request.
async function machineAccess(db: Query, a: RemoteAction, rink: string, writes: boolean) {
  const m = await db.first(
    `select url,encrypted,grants,coalesce((grant_versions->>$2)::int,version) as version,
       desktop_folder is not null as desktop,desktop_run,link_secret is not null as linked
     from machines where id=$1 for share`,
    [a.account, rink],
  )
  const access = m?.grants[rink]
  const stale = !m
    ? a.label + ', as linked when this action was prepared, has been removed.'
    : !access
      ? a.label + ' is still linked but no longer grants this Rink access.'
      : writes && access !== 'write'
        ? a.label + ' now grants this Rink read access only.'
        : m.version !== a.version
          ? a.label + '’s link or access settings changed after this action was prepared.'
          : null
  if (stale || !m)
    throw new NotSent(
      stale +
        ' Nothing was sent to it. The action stays bound to the settings it was prepared under.',
      409,
    )
  requireSharing(m, a.label)
  return m
}

export async function remoteCall(
  db: DB,
  j: Job,
  a: RemoteAction,
  signal?: AbortSignal,
  approved = false,
): Promise<Output> {
  const by = { rink: j.rink, run: j.id, generation: j.generation, revision: j.revision }
  let resolved = a.args
  let session: string | undefined
  if (resolved.op === 'resume') {
    if (a.target !== 'computer' || !a.harness)
      throw new NotSent('This follow-up requires a Computer and coding assistant.', 403)
    const { cli, prompt, grant } = a.harness
    session = (await source(db, j, resolved.receipt, a.account, cli, grant, a.grant)).session
    resolved = { op: 'exec', command: harnessCommand(cli, prompt, session) }
  }
  const req = resolved
  let bytes: Uint8Array | undefined
  // The owner may delete the source during approval or connection setup.
  // Recheck its exact ID and version under lock at the actual handoff.
  const checkSource =
    req.op === 'export'
      ? async (tx: Tx) => {
          await fileVersionInfo(tx, req.source, j, true).catch(unavailableSource)
        }
      : undefined
  if (req.op === 'export')
    bytes = (await readFileVersion(db, req.source, j).catch(unavailableSource)).bytes
  if (req.op === 'write_text') bytes = Buffer.from(req.text)
  let read: Uint8Array
  if (a.target === 'machine') {
    const writes = req.op === 'export' || req.op === 'write_text'
    const m = await machineAccess(db, a, j.rink, writes)
    let sent = false
    const target: Machine = {
      url: m.url,
      token: unseal(m.encrypted, a.account),
      handoff: (send) =>
        db.tx(async (tx) => {
          await guardSend(tx, j, writes && !approved)
          await machineAccess(tx, a, j.rink, writes)
          await checkSource?.(tx)
          signal?.throwIfAborted()
          send()
          sent = true
        }),
    }
    try {
      if (req.op === 'list') return { value: await machineList(target, req.path, signal) }
      if (writes && bytes) {
        await machineWrite(target, req.path, bytes, signal)
        return { value: { machine: a.label, path: req.path, bytes: bytes.length, saved: true } }
      }
      if (req.op !== 'read' && req.op !== 'import') throw new Problem('No Machine access', 403)
      read = await machineRead(target, req.path, signal)
    } catch (error) {
      if (error instanceof ReviewRequired) throw error
      if (error instanceof MachineBridgeError) throw bridgeProblem(a.label, writes, sent, error)
      if (writes && sent)
        throw new Problem(
          'The write to ' + a.label + ' was interrupted after dispatch.' + uncertain,
          503,
          true,
        )
      if (!sent && !(error instanceof Problem))
        throw new NotSent('The request to ' + a.label + ' was interrupted. Nothing was sent.', 503)
      throw error
    }
  } else {
    const request =
      req.op === 'import'
        ? { op: 'read' as const, path: req.path }
        : req.op === 'write_text' || req.op === 'export'
          ? { op: 'write' as const, path: req.path, base64: Buffer.from(bytes!).toString('base64') }
          : req
    const value = await operate(
      db,
      a.account,
      { ...by, approved, grant: a.grant, observation: a.observation, harness: a.harness },
      request,
      signal,
      checkSource,
    )
    if (a.harness) {
      const result = project(value, a.harness.cli)
      if (!result.session || !a.grant || (session && result.session !== session))
        return { value: result.value }
      return {
        value: { ...result.value, resume: id(), computer: a.account, cli: a.harness.cli },
        session: { id: result.session, grant: a.harness.grant, access: a.grant },
      }
    }
    if (req.op === 'screen')
      return {
        image: { data: (value as { base64: string }).base64, mimeType: 'image/png' },
        value: 'Current screen',
      }
    if (req.op !== 'read' && req.op !== 'import') return { value }
    read = Buffer.from((value as { base64: string }).base64, 'base64')
  }
  if (req.op === 'import') {
    const saved = await db.tx(async (tx) => {
      await guard(tx, j)
      return saveFile(tx, { ...by, chat: j.chat, name: req.name, mime: req.mime, bytes: read })
    })
    return { value: saved, part: { type: 'file', ...saved } }
  }
  try {
    return {
      value: new TextDecoder('utf8', { fatal: true }).decode(read),
      readGrant: a.target === 'computer' ? a.grant : String(a.version),
    }
  } catch {
    throw new Problem('Use import for a binary file.')
  }
}

const uncertain = ' Whether the write completed is unknown. Read the file before repeating it.'
function bridgeProblem(label: string, writes: boolean, sent: boolean, error: MachineBridgeError) {
  const { status, code } = error
  if (status) {
    const detail = error.message.includes('HTTP ' + status)
      ? 'HTTP ' + status
      : 'HTTP ' + status + ', ' + error.message
    // The bridge validates paths, links and permissions before opening a file, so a 4xx write left the file untouched.
    const outcome = !writes
      ? ''
      : status >= 400 && status < 500
        ? ' Nothing was written.'
        : uncertain
    const repair = status === 401 ? ' Re-pair this Machine with its current token.' : ''
    return new Problem(
      label + ' answered ' + detail + '.' + outcome + repair,
      502,
      writes && !(status >= 400 && status < 500),
    )
  }
  if (!sent)
    return new NotSent(
      label +
        ' is unreachable' +
        (code ? ' (' + code + ')' : '') +
        '. Nothing was sent. Try again once it is back online.',
      503,
    )
  return new Problem(
    label + ' did not complete the request: ' + error.message + '.' + (writes ? uncertain : ''),
    503,
    writes,
  )
}
