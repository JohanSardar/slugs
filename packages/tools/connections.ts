import { discover, invoke, type Capability } from '../connectors/index.ts'
import { catalog } from '../connectors/catalog.ts'
import { ConnectorError } from '../connectors/http.ts'
import { OAuthRejected, refreshMcp, type McpClient, type Tokens } from '../connectors/mcp-oauth.ts'
import { seal, resolveSecret, unseal } from '../access/index.ts'
import { id, NotSent, Problem, type DB, type Query } from '../db/index.ts'
import { ReviewRequired } from '../access/handoff.ts'
import { guardSend, type Job } from '../agent/work.ts'
import type { Mode } from '../contracts/index.ts'

export type LinkedAccount = {
  id: string
  name: string
  // Rows from retired native and WebDAV connectors keep their kind and have no actions.
  kind: string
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

export type Action =
  | import('./remote.ts').RemoteAction
  | import('./mac.ts').MacAction
  | {
      target?: 'connector'
      account: string
      version: number
      label: string
      tool: string
      // The tool in plain words, for the owner's approval.
      title: string
      args: Record<string, unknown>
    }
export function connectorFailure(error: unknown): never {
  if (error instanceof ConnectorError)
    throw new Problem(error.message, error.status, error.unconfirmed)
  throw error
}

type Credentials = { oauth?: Tokens; client?: McpClient }
type Target = Pick<
  LinkedAccount,
  'id' | 'name' | 'kind' | 'url' | 'version' | 'encrypted' | 'capabilities'
>

const changed = () =>
  new Problem('The connection or its access changed. Review the current access and try again.', 409)

export async function reconnectTarget(db: DB, account: string, version: number) {
  const target = await db.first<Target>(
    'select id,name,kind,url,version,encrypted,capabilities from connections where id=$1',
    [account],
  )
  if (!target)
    throw new Problem('This account was disconnected. Add a new connection instead.', 404)
  if (target.version !== version) throw changed()
  if (target.kind !== 'mcp' || !target.url)
    throw new Problem(
      'Rinkie no longer connects this way. Disconnect it and connect the app again.',
    )
  return { ...target, url: target.url }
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
  { url, oauth, client }: { url: string } & Credentials,
  signal: AbortSignal,
) {
  const capabilities = await discover({ url, token: oauth?.access }, signal).catch(connectorFailure)
  return {
    encrypted: oauth ? seal(oauth.access, account) : null,
    capabilities: JSON.stringify(capabilities),
    refresh: oauth?.refresh ? seal(oauth.refresh, account + ':refresh') : null,
    expires: oauth?.expires ?? null,
    client: oauth && client ? seal(JSON.stringify(client), account + ':client') : null,
  }
}

export async function linkAccount(
  db: DB,
  options: Credentials & { name: string; url: string },
  signal: AbortSignal,
  device: string,
) {
  const account = id()
  const next = await prepare(account, options, signal)
  await db.tx(async (tx) => {
    await checkDevice(tx, device)
    signal.throwIfAborted()
    await tx.all(
      `insert into connections(id,name,kind,url,encrypted,capabilities,refresh,expires,oauth_client,personal_access)
       values($1,$2,'mcp',$3,$4,$5,$6,$7,$8,'read')`,
      [
        account,
        options.name,
        options.url,
        next.encrypted,
        next.capabilities,
        next.refresh,
        next.expires,
        next.client,
      ],
    )
    signal.throwIfAborted()
    tx.emit('connection.added', {}, { account })
  })
  return account
}

// MCP gives no standard account ID, so the owner confirms it is the same account.
export async function prepareRenewal(
  target: Awaited<ReturnType<typeof reconnectTarget>>,
  credentials: Credentials,
  signal: AbortSignal,
) {
  if (target.encrypted && !credentials.oauth)
    throw new Problem(
      'Sign in to reconnect this account. To connect without one, use Add connection.',
    )
  const next = await prepare(target.id, { ...credentials, url: target.url }, signal)
  return { target, next }
}

export type Renewal = Awaited<ReturnType<typeof prepareRenewal>>

// Serialize with rotating OAuth refresh tokens. Keep provider I/O outside this
// transaction so grants and disconnect remain available while it is in flight.
function lockCredentials(tx: Query, account: string) {
  return tx.all("select pg_advisory_xact_lock(hashtextextended('oauth:' || $1,0))", [account])
}

export async function saveRenewal(
  db: DB,
  { target, next }: Renewal,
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
         oauth_client=$10,error=null,version=version+1
       where id=$1 and version=$6 and encrypted is not distinct from $7
         and url=$8 and name=$9 returning id`,
      [
        target.id,
        next.encrypted,
        next.capabilities,
        next.refresh,
        next.expires,
        target.version,
        target.encrypted,
        target.url,
        target.name,
        next.client,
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
  const rows = await db.all<LinkedAccount>(
    `select id,kind,name,url,capabilities,jsonb_build_object($1::text,permission) grants,version,error
     from connections c, lateral (select connection_permission(c,$1,$2) as permission) p
     where permission is not null and kind='mcp'`,
    [j.rink, j.chat],
  )
  return rows.map((a) => ({
    ...a,
    // An owner's nickname does not identify a service. Use the actual catalog
    // match, without exposing URLs or the owner's sign-in address to the model.
    apps: catalog.filter((entry) => entry.url === a.url).map((entry) => entry.name),
    capabilities: a.capabilities.filter((c) => c.readOnly || a.grants[j.rink] === 'write'),
  }))
}
export async function inspect(db: Query, j: Job, account: string, tool: string) {
  const a = await db.first<
    LinkedAccount & { mode: Mode; ask_first: boolean; grant_version: number; permission: string }
  >(
    `select c.*,r.mode,connection_permission(c,r.id,$3) permission,
       coalesce((c.grant_versions->>r.id)::int,c.version) grant_version
     from connections c join rinks r on r.id=$1 where c.id=$2 and c.kind='mcp'`,
    [j.rink, account, j.chat],
  )
  if (!a?.permission)
    throw new NotSent(
      'Account ID unavailable to this Rink. Find accounts and check the exact ID. No action was sent.',
      403,
    )
  const cap = a.capabilities.find((c) => c.name === tool)
  if (!cap || (!cap.readOnly && a.permission !== 'write'))
    throw new NotSent('That tool is outside this Rink’s access.', 403)
  return { a, cap }
}
const staleAction = () =>
  new NotSent(
    'The connection or its access changed. No action was sent. Review the action again.',
    409,
  )

async function granted(tx: Query, j: Job, a: { id: string; grant_version: number }) {
  return tx.first<{ ask_first: boolean }>(
    `select ask_first from connections c where id=$1 and coalesce((grant_versions->>$3)::int,version)=$2 and connection_permission(c,$3,$4) is not null for share`,
    [a.id, a.grant_version, j.rink, j.chat],
  )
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
  const token = await credential(db, a, signal).catch((error: unknown) => {
    if (error instanceof Problem) throw new NotSent(error.message, error.status)
    throw new NotSent('Could not get credentials. No action was sent.', 503)
  })
  if (signal?.aborted) throw new NotSent('Interrupted before sending the action.', 409)
  const unreviewedWrite = !approved && !cap.readOnly
  let dispatched = false
  const value = await invoke(
    {
      url: a.url!,
      token,
      // MCP can open a session long before sending the tool call. Check every
      // actual handoff, including after token refresh, DNS and TLS.
      handoff: (send, action = true) =>
        db.tx(async (tx) => {
          await guardSend(tx, j, unreviewedWrite)
          const grant = await granted(tx, j, a)
          if (!grant)
            throw dispatched
              ? new ConnectorError(
                  'Access changed after dispatch. Verify the outcome before repeating.',
                  409,
                  true,
                )
              : new ConnectorError(staleAction().message, 409)
          // The same row lock covers both access and Ask first until send().
          // Session teardown is not a new action.
          if (unreviewedWrite && action && grant.ask_first) throw new ReviewRequired()
          signal?.throwIfAborted()
          send()
          if (action) dispatched = true
        }),
    },
    action.tool,
    action.args,
    signal,
  ).catch((error) => {
    if (!dispatched && signal?.aborted)
      throw new NotSent('Interrupted before sending the action.', 409)
    if (!dispatched && error instanceof ConnectorError)
      throw new NotSent(
        error.unconfirmed
          ? 'Could not connect. No action was sent. Check the endpoint and sign-in.'
          : error.message,
        error.status,
      )
    return connectorFailure(error)
  })
  return value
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
      if (!row.refresh || !row.oauth_client) throw new OAuthRejected()
      const refreshToken = unseal(row.refresh, a.id + ':refresh')
      const client = JSON.parse(unseal(row.oauth_client, a.id + ':client')) as McpClient
      next = await refreshMcp(client, refreshToken, signal)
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
