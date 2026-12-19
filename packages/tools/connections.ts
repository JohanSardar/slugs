import { isDeepStrictEqual } from 'node:util'
import {
  discover,
  invoke,
  reviewGoogle,
  type Capability,
  type Connection,
  type Incoming,
} from '../connectors/index.ts'
import { webdavUpload } from '../connectors/webdav.ts'
import { graphUpload } from '../connectors/graph.ts'
import { mail, type GoogleTarget } from '../connectors/google-files.ts'
import { driveUpload } from '../connectors/drive-upload.ts'
import { attachmentType } from '../connectors/mime.ts'
import { providerIdentity } from '../connectors/identity.ts'
import { catalog } from '../connectors/catalog.ts'
import { missingCredential } from '../connectors/native.ts'
import { ConnectorError } from '../connectors/http.ts'
import { refresh as renew, OAuthRejected, type Tokens } from '../connectors/oauth.ts'
import { refreshMcp, type McpClient } from '../connectors/mcp-oauth.ts'
import { seal, resolveSecret, unseal } from '../access/index.ts'
import { id, NotSent, Problem, type DB, type Query, type Tx } from '../db/index.ts'
import { ReviewRequired } from '../access/handoff.ts'
import { guardSend, type Job } from '../agent/work.ts'
import { fileVersionInfo, readFileVersion, saveFile, type FileRef } from '../library/index.ts'
import type { Mode } from '../contracts/index.ts'

export type LinkedAccount = {
  id: string
  name: string
  kind: Connection['kind']
  url: string | null
  encrypted: string | null
  capabilities: Capability[]
  grants: Record<string, 'read' | 'write'>
  version: number
  error: string | null
  refresh?: string | null
  expires?: Date | null
  oauth_client?: string | null
}
function mailFile(ref: FileRef, info: Awaited<ReturnType<typeof fileVersionInfo>>) {
  return { ...ref, ...info, ...attachmentType(info.mime) }
}
type Upload = FileRef & Awaited<ReturnType<typeof fileVersionInfo>>
const changedUpload = () =>
  new ConnectorError('Review the exact Library version before uploading.', 409)
const changedMail = () =>
  new ConnectorError('Review the exact Gmail attachments before sending.', 409)

export type Action =
  | import('./remote.ts').RemoteAction
  | import('./capabilities.ts').CapabilityAction
  | {
      target?: 'connector'
      account: string
      version: number
      label: string
      tool: string
      args: Record<string, unknown>
      attachments?: ReturnType<typeof mailFile>[]
      upload?: Upload
      google?: GoogleTarget
    }
export function connectorFailure(error: unknown): never {
  if (error instanceof ConnectorError)
    throw new Problem(error.message, error.status, error.unconfirmed)
  throw error
}

type Credentials = { token?: string; oauth?: Tokens; client?: McpClient }
type Target = Pick<
  LinkedAccount,
  'id' | 'name' | 'kind' | 'url' | 'version' | 'encrypted' | 'capabilities'
> & {
  provider_id: string | null
  services: string[] | null
}

const changed = () =>
  new Problem('The connection or its access changed. Review the current access and try again.', 409)

export async function reconnectTarget(db: DB, account: string, version: number) {
  const target = await db.first<Target>(
    'select id,name,kind,url,version,encrypted,provider_id,capabilities,services from connections where id=$1',
    [account],
  )
  if (!target)
    throw new Problem('This account was disconnected. Add a new connection instead.', 404)
  if (target.version !== version) throw changed()
  return target
}

async function checkDevice(tx: Query, device: string) {
  if (
    !(await tx.first(
      "select id from devices where id=$1 and person='owner' and revoked is null for share",
      [device],
    ))
  )
    throw new Problem('This device is no longer connected.', 401)
}

async function prepare(
  account: string,
  { kind, url, token, oauth, client }: Connection & Credentials,
  signal: AbortSignal,
  previous?: string | null,
) {
  const value = oauth?.access ?? token
  const encrypted = value ? seal(value, account) : null
  const connection = {
    kind,
    url,
    services: oauth?.services,
    scopes: oauth?.scopes,
    token: oauth?.access ?? (encrypted ? await resolveSecret(encrypted, account) : undefined),
  }
  if (encrypted && !connection.token?.trim())
    throw new Problem('The credential is empty. Check the token or its 1Password reference.')
  const capabilities = await discover(connection, signal).catch(connectorFailure)
  let error = missingCredential(connection)
  const identity = await providerIdentity(connection, signal, previous).catch((cause) => {
    // Standalone Add can save an unverified account without grants during an
    // outage. A rejected credential always fails, as does any failed renewal.
    if (!(cause instanceof ConnectorError) || cause.status !== 503) connectorFailure(cause)
    error = cause
    return null
  })
  return {
    encrypted,
    capabilities: JSON.stringify(capabilities),
    services: oauth?.services ?? null,
    refresh: oauth?.refresh ? seal(oauth.refresh, account + ':refresh') : null,
    expires: oauth?.expires ?? null,
    client: oauth && client ? seal(JSON.stringify(client), account + ':client') : null,
    error,
    provider: identity?.id ?? null,
    label:
      identity?.label && !identity.label.includes(connection.token ?? '')
        ? seal(identity.label, account + ':label')
        : null,
  }
}

export async function linkAccount(
  db: DB,
  options: Connection & Credentials & { name: string },
  signal: AbortSignal,
  device: string,
) {
  const account = id()
  const next = await prepare(account, options, signal)
  await db.tx(async (tx) => {
    await checkDevice(tx, device)
    signal.throwIfAborted()
    await tx.all(
      'insert into connections(id,name,kind,url,encrypted,capabilities,refresh,expires,error,provider_id,oauth_client,personal_access,provider_label,services) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)',
      [
        account,
        options.name,
        options.kind,
        options.url,
        next.encrypted,
        next.capabilities,
        next.refresh,
        next.expires,
        next.error?.status === 503
          ? 'Saved without verifying the account. Reconnect when the service is available.'
          : (next.error?.message ?? null),
        next.provider,
        next.client,
        options.kind === 'webdav' ? null : 'read',
        next.label,
        next.services,
      ],
    )
    signal.throwIfAborted()
    tx.emit('connection.added', {}, { account })
  })
  return account
}

export async function prepareRenewal(
  target: Target,
  credentials: Credentials,
  signal: AbortSignal,
) {
  if (target.encrypted && !credentials.oauth?.access && !credentials.token)
    throw new Problem(
      target.kind === 'github' || target.kind === 'mcp'
        ? 'Enter a credential for this account. To connect without one, use Add connection.'
        : 'Enter an access token or sign in to the same account.',
    )
  let previous = target.provider_id
  // A legacy access token can still prove the original account. Never refresh
  // it here or infer continuity from a mutable 1Password reference.
  if (!previous && target.kind !== 'mcp' && target.kind !== 'webdav' && target.encrypted) {
    try {
      const token = unseal(target.encrypted, target.id)
      if (!token.startsWith('op://'))
        previous = (await providerIdentity({ kind: target.kind, token }, signal))?.id ?? null
    } catch {
      signal.throwIfAborted()
    }
  }
  const next = await prepare(
    target.id,
    { ...credentials, kind: target.kind, url: target.url ?? undefined },
    signal,
    previous,
  )
  if (next.error) connectorFailure(next.error)
  const comparable =
    !!previous && !!next.provider && previous.split(':')[0] === next.provider.split(':')[0]
  if (comparable && previous !== next.provider)
    throw new Problem(
      'This credential belongs to a different account. Use Add connection to choose its access separately.',
      409,
    )
  return { target, next, provider: previous ?? next.provider, confirm: !comparable }
}

export type Renewal = Awaited<ReturnType<typeof prepareRenewal>>

// Serialize with rotating OAuth refresh tokens. Keep provider I/O outside this
// transaction so grants and disconnect remain available while it is in flight.
function lockCredentials(tx: Query, account: string) {
  return tx.all("select pg_advisory_xact_lock(hashtextextended('oauth:' || $1,0))", [account])
}

export async function saveRenewal(
  db: DB,
  { target, next, provider }: Renewal,
  device: string,
  signal: AbortSignal,
) {
  await db.tx(async (tx) => {
    await lockCredentials(tx, target.id)
    await checkDevice(tx, device)
    signal.throwIfAborted()
    // A background refresh rotates the ciphertext without changing the grant
    // version. Compare both, and never write name, service, URL or grants.
    const updated = await tx.first(
      `update connections set encrypted=$2,capabilities=$3,refresh=$4,expires=$5,
         provider_id=$6,oauth_client=$12,provider_label=$13,services=$14,error=null,version=version+1
       where id=$1 and version=$7 and encrypted is not distinct from $8
         and kind=$9 and url is not distinct from $10 and name=$11 returning id`,
      [
        target.id,
        next.encrypted,
        next.capabilities,
        next.refresh,
        next.expires,
        provider,
        target.version,
        target.encrypted,
        target.kind,
        target.url,
        target.name,
        next.client,
        next.label,
        next.services,
      ],
    )
    if (!updated) throw changed()
    signal.throwIfAborted()
    if (next.expires && !fresh(next.expires))
      throw new Problem('The new sign-in expired. Sign in again.', 409)
    tx.emit('connection.changed', {}, { account: target.id })
  })
  return target.id
}

export async function allowed(db: Query, j: Job) {
  const rows = await db.all<LinkedAccount & { services: string[] | null }>(
    `select id,kind,name,url,services,capabilities,jsonb_build_object($1::text,permission) grants,version,error
     from connections c, lateral (select connection_permission(c,$1,$2) as permission) p
     where permission is not null`,
    [j.rink, j.chat],
  )
  return rows.map((a) => ({
    ...a,
    // An owner's nickname does not identify a service. Use the actual catalog
    // match, without exposing URLs or the owner's sign-in address to the model.
    apps: catalog
      .filter((entry) =>
        entry.service
          ? entry.service === a.kind && a.services?.includes(entry.id)
          : a.kind === 'mcp' && entry.url === a.url,
      )
      .map((entry) => entry.name),
    capabilities: a.capabilities.filter(
      (c) => c.readOnly || (a.grants[j.rink] === 'write' && j.kind !== 'check'),
    ),
  }))
}
type GoogleReview = { version: number; google: GoogleTarget } | NotSent
export async function inspect(
  db: Query,
  j: Job,
  account: string,
  tool: string,
  args?: Record<string, unknown>,
  prepared?: GoogleReview,
) {
  if (prepared instanceof NotSent) throw prepared
  const a = await db.first<
    LinkedAccount & { mode: Mode; ask_first: boolean; grant_version: number; permission: string }
  >(
    `select c.*,r.mode,connection_permission(c,r.id,$3) permission,
       coalesce((c.grant_versions->>r.id)::int,c.version) grant_version
     from connections c join rinks r on r.id=$1 where c.id=$2`,
    [j.rink, account, j.chat],
  )
  if (!a?.permission)
    throw new NotSent(
      'Account ID unavailable to this Rink. Find accounts and check the exact ID. No action was sent.',
      403,
    )
  if (prepared && (a.grant_version !== prepared.version || !(await granted(db, j, a, true))))
    throw staleAction()
  const cap = a.capabilities.find((c) => c.name === tool)
  if (!cap && a.kind === 'microsoft')
    throw new NotSent(
      'Unknown Microsoft action. Use find with {"where":"accounts"} for its tool names, then describe the one you need. Start with graph_drives and {} for OneDrive or graph_sites and {"query":"site name"} for SharePoint.',
      403,
    )
  if (!cap || (!cap.readOnly && (j.kind === 'check' || a.permission !== 'write')))
    throw new NotSent('That tool is outside this Rink’s access.', 403)
  if (
    args &&
    ((a.kind === 'webdav' && tool === 'webdav_upload') ||
      (a.kind === 'microsoft' && tool === 'graph_upload'))
  ) {
    try {
      const upload = a.kind === 'microsoft' ? graphUpload(args) : webdavUpload(args)
      await fileVersionInfo(db, upload.source, j)
    } catch (error) {
      if (error instanceof Problem || error instanceof ConnectorError)
        throw new NotSent(error.message, error.status)
      throw error
    }
  }
  if (a.kind === 'google' && tool === 'drive_upload' && args) {
    const { data } = driveUpload.safeParse(args)
    if (!data)
      throw new NotSent(
        'Choose a Drive folder ID, a new name and an exact Library source with file ID and version.',
        400,
      )
    const info = await fileVersionInfo(db, data.source, j).catch((error: unknown) => {
      if (error instanceof Problem)
        throw new NotSent(
          'Source unavailable. Choose a Library file ID and version in this conversation.',
          error.status,
        )
      throw error
    })
    return { a, cap, upload: { ...data.source, ...info } }
  }
  if (a.kind === 'google' && tool === 'gmail_send' && args) {
    const parsed = mail.safeParse(args)
    if (!parsed.success)
      throw new NotSent(
        'Check the Gmail recipient, subject, body and exact Library file IDs and versions.',
        400,
      )
    // A rename affects all versions. Bind the outgoing name to the action
    // shown for review, including when another version is published later.
    const attachments = []
    for (const ref of parsed.data.attachments ?? []) {
      const info = await fileVersionInfo(db, ref, j).catch((error: unknown) => {
        if (error instanceof Problem)
          throw new NotSent(
            'Attachment unavailable. Use find in Library to select a file ID and version in this conversation.',
            error.status,
          )
        throw error
      })
      attachments.push(mailFile(ref, info))
    }
    if (attachments.length) return { a, cap, attachments }
  }
  return { a, cap }
}
// Surface only local Library errors across the connector boundary.
function unavailable(error: unknown): never {
  if (error instanceof Problem) throw new ConnectorError(error.message, error.status)
  throw error
}
const staleAction = () =>
  new NotSent(
    'The connection or its access changed. No action was sent. Review the action again.',
    409,
  )

async function granted(
  tx: Query,
  j: Job,
  a: { id: string; grant_version: number },
  google = false,
) {
  // A reply without attachments still belongs to the requesting chat.
  if (
    google &&
    !(await tx.first('select id from chats where id=$1 and $2=any(members) for share', [
      j.chat,
      j.rink,
    ]))
  )
    return
  return tx.first<{ ask_first: boolean }>(
    `select ask_first from connections c where id=$1 and coalesce((grant_versions->>$3)::int,version)=$2 and connection_permission(c,$3,$4) is not null for share`,
    [a.id, a.grant_version, j.rink, j.chat],
  )
}

// Fetch only the provider facts needed by review. No database lock spans
// the network read. The tool rechecks this grant before saving the proposal.
export async function prepareGoogle(
  db: DB,
  j: Job,
  { account, tool, args }: { account: string; tool: string; args: Record<string, unknown> },
  signal: AbortSignal,
): Promise<GoogleReview | undefined> {
  if (tool !== 'drive_upload' && !(tool === 'gmail_send' && args.replyToMessageId !== undefined))
    return
  try {
    const { a } = await inspect(db, j, account, tool, args)
    if (a.kind !== 'google') return
    const token = await credential(db, a, signal)
    const google = await reviewGoogle(
      {
        kind: a.kind,
        capabilities: a.capabilities,
        token,
        handoff: (send) =>
          db.tx(async (tx) => {
            await guardSend(tx, j, false)
            if (!(await granted(tx, j, a, true)))
              throw new ConnectorError(staleAction().message, 409)
            signal.throwIfAborted()
            send()
          }),
      },
      tool,
      args,
      signal,
    )
    if (!google) throw staleAction()
    return { version: a.grant_version, google }
  } catch (error) {
    signal.throwIfAborted()
    if (error instanceof Problem || error instanceof ConnectorError)
      return new NotSent(
        error.unconfirmed
          ? 'Could not read the Google destination. No action was sent.'
          : error.message,
        error.status,
      )
    return new NotSent('Could not read the Google destination. No action was sent.', 503)
  }
}

export async function dispatch(
  db: DB,
  j: Job,
  action: Action,
  signal: AbortSignal | undefined,
  approved = false,
) {
  if (action.target === 'computer' || action.target === 'machine')
    throw new Problem('Invalid connector action')
  const { a, cap } = await inspect(db, j, action.account, action.tool)
  if (a.grant_version !== action.version) throw staleAction()
  const attachments = 'attachments' in action ? action.attachments : undefined
  const upload = 'upload' in action ? action.upload : undefined
  const google = 'google' in action ? action.google : undefined
  if (
    a.kind === 'google' &&
    ((action.tool === 'drive_upload' && (!upload || !google || !('folder' in google))) ||
      (action.tool === 'gmail_send' &&
        'replyToMessageId' in action.args &&
        (!google || !('reply' in google))))
  )
    throw new NotSent('Review the Google destination before sending.', 409)
  const token = await credential(db, a, signal).catch((error: unknown) => {
    if (error instanceof Problem) throw new NotSent(error.message, error.status)
    throw new NotSent('Could not get credentials. No action was sent.', 503)
  })
  if (signal?.aborted) throw new NotSent('Interrupted before sending the action.', 409)
  const unreviewedWrite = !approved && !cap.readOnly
  const currentGrant = (tx: Tx) => granted(tx, j, a, !!google)
  let dispatched = false
  const loaded: FileRef[] = []
  let incoming: Incoming | undefined
  const value = await invoke(
    {
      kind: a.kind,
      capabilities: a.capabilities,
      url: a.url ?? undefined,
      token,
      // MCP can open a session long before sending the tool call. Check every
      // actual handoff, including after token refresh, DNS and TLS.
      handoff: (send, action = true) =>
        db.tx(async (tx) => {
          await guardSend(tx, j, unreviewedWrite && !(upload && dispatched))
          const grant = await currentGrant(tx)
          if (!grant) {
            if (dispatched && a.kind === 'microsoft' && cap.readOnly)
              throw new ConnectorError(
                'Access changed during the Microsoft read. The result was withheld.',
                409,
              )
            throw dispatched
              ? new ConnectorError(
                  'Access changed after dispatch. Verify the outcome before repeating.',
                  409,
                  true,
                )
              : new ConnectorError(staleAction().message, 409)
          }
          // The same row lock covers both access and Ask first until send().
          // Session teardown and post-write verification are not new actions.
          // Drive sends the chosen filename to open a session before the
          // content PUT. Apply review to both, record dispatch only for the PUT.
          if (unreviewedWrite && (action || (upload && !dispatched)) && grant.ask_first)
            throw new ReviewRequired()
          // Recheck access to the immutable versions after DNS and TLS. Keep
          // only metadata locked through handoff, never disk or network I/O.
          if (action && attachments && loaded.length !== attachments.length) throw changedMail()
          if (action && upload && loaded.length !== 1) throw changedUpload()
          for (const [i, ref] of loaded.entries()) {
            const info = await fileVersionInfo(tx, ref, j, true).catch(unavailable)
            if (upload && !isDeepStrictEqual(upload, { ...ref, ...info, name: upload.name }))
              throw changedUpload()
            const expected = attachments?.[i]
            if (
              expected &&
              !isDeepStrictEqual(expected, mailFile(ref, { ...info, name: expected.name }))
            )
              throw changedMail()
          }
          signal?.throwIfAborted()
          send()
          if (action) dispatched = true
        }),
    },
    action.tool,
    action.args,
    signal,
    {
      async load(ref) {
        const file = await readFileVersion(db, ref, j).catch(unavailable)
        loaded.push(ref)
        if (a.kind !== 'google') return file
        if (upload) {
          if (upload.file !== ref.file || upload.version !== ref.version) throw changedUpload()
          return file
        }
        const attachment = attachments?.[loaded.length - 1]
        if (!attachment || attachment.file !== ref.file || attachment.version !== ref.version)
          throw changedMail()
        return { ...file, name: attachment.name }
      },
      receive: (file) => {
        incoming = file
      },
    },
    google,
  ).catch((error) => {
    if (!dispatched && signal?.aborted)
      throw new NotSent('Interrupted before sending the action.', 409)
    if (a.kind === 'microsoft' && cap.readOnly && signal?.aborted)
      throw new Problem('The Microsoft read was cancelled. No Library copy was saved.', 409)
    if (!dispatched && error instanceof ConnectorError)
      throw new NotSent(
        error.unconfirmed
          ? 'Could not connect. No action was sent. Check the endpoint and sign-in.'
          : error.message,
        error.status,
      )
    return connectorFailure(error)
  })
  // A grant can change while bytes are in flight. Hold its lock through the
  // Library save and the receipt, without holding it over a network read.
  if (
    !incoming &&
    !((a.kind === 'webdav' || a.kind === 'microsoft') && cap.readOnly) &&
    !(a.kind === 'google' && action.tool === 'gmail_attachment')
  )
    return { value }
  return {
    value,
    async commit(tx: Tx) {
      if (!(await currentGrant(tx)))
        throw new Problem(
          incoming
            ? 'Access changed during the download. No Library copy was saved.'
            : 'Access changed during the read. The result was withheld.',
          409,
        )
      signal?.throwIfAborted()
      if (incoming)
        return saveFile(tx, {
          ...incoming,
          rink: j.rink,
          chat: j.chat,
          run: j.id,
          revision: j.revision,
        })
    },
  }
}

const fresh = (expires: Date | null | undefined) => !expires || +expires > Date.now()
// Serialize rotating refreshes across workers without blocking grants or disconnection.
export async function credential(db: DB, a: LinkedAccount, signal?: AbortSignal) {
  signal?.throwIfAborted()
  if (fresh(a.expires)) return a.encrypted ? await resolveSecret(a.encrypted, a.id) : undefined
  const outcome = await db.tx(async (tx) => {
    await lockCredentials(tx, a.id)
    signal?.throwIfAborted()
    const row = await tx.first<LinkedAccount>(
      'select encrypted,refresh,expires,error,oauth_client from connections where id=$1',
      [a.id],
    )
    if (!row) return { gone: true as const }
    if (fresh(row.expires)) return { encrypted: row.encrypted }
    let next: Tokens
    try {
      if (!row.refresh || a.kind === 'webdav') throw new OAuthRejected()
      const refreshToken = unseal(row.refresh, a.id + ':refresh')
      if (a.kind === 'mcp') {
        if (!row.oauth_client) throw new OAuthRejected()
        const client = JSON.parse(unseal(row.oauth_client, a.id + ':client')) as McpClient
        next = await refreshMcp(client, refreshToken, signal)
      } else next = await renew(a.kind, refreshToken, signal)
    } catch (error) {
      signal?.throwIfAborted()
      if (error instanceof ConnectorError) throw new Problem(error.message, 503)
      if (!(error instanceof OAuthRejected))
        throw new Problem(
          'Could not refresh sign-in. Check service availability and try again.',
          503,
        )
      const message = row.refresh
        ? 'The service did not provide a valid renewed sign-in. Reconnect this account.'
        : 'Sign-in expired and no refresh credential is available. Reconnect this account.'
      await tx.all('update connections set error=$2 where id=$1', [a.id, message])
      tx.emit('connection.changed', {}, { account: a.id })
      return { rejected: message }
    }
    const updated = await tx.first(
      'update connections set encrypted=$2,refresh=$3,expires=$4,error=null where id=$1 returning id',
      [
        a.id,
        seal(next.access, a.id),
        next.refresh ? seal(next.refresh, a.id + ':refresh') : row.refresh,
        next.expires ?? null,
      ],
    )
    if (!updated) return { gone: true as const }
    if (row.error) tx.emit('connection.changed', {}, { account: a.id })
    return { token: next.access }
  })
  if ('gone' in outcome) throw new Problem('The account was disconnected. No action was sent.', 403)
  if (outcome.rejected) throw new Problem(outcome.rejected, 409)
  signal?.throwIfAborted()
  if ('encrypted' in outcome)
    return outcome.encrypted ? resolveSecret(outcome.encrypted, a.id) : undefined
  return outcome.token
}
