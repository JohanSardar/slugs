import {
  DaytonaAuthenticationError,
  DaytonaConnectionError,
  DaytonaFileNotFoundError,
} from '@daytonaio/sdk'
import {
  AuthenticationError as E2BAuthenticationError,
  FileNotFoundError,
  SandboxNotRunningError,
  SandboxUnreachableError,
} from 'e2b'
import pg from 'pg'
import { z } from 'zod'
import type { Computer as ComputerInfo } from '../contracts/index.ts'
import { connectionString, digest, id, NotSent, Problem, type DB, type Tx } from '../db/index.ts'
import { ReviewRequired } from '../access/handoff.ts'
import { controls, inputOp, type Control, type Desktop } from './relay.ts'
export { inputOp } from './relay.ts'
import { ComputerSleepingError, due, noActiveWork } from './idle.ts'
import { activeDockerInput } from './docker.ts'
import { record } from './recording.ts'
import { ComputerMissingError, openComputer, type Computer, type Location } from './providers.ts'

const path = z.string().min(1)
export const operation = z.discriminatedUnion('op', [
  z.object({ op: z.literal('exec'), command: z.string() }),
  z.object({ op: z.literal('read'), path }),
  z.object({ op: z.literal('write'), path, base64: z.base64() }),
  z.object({ op: z.literal('list'), path: z.string() }),
  z.object({ op: z.literal('screen') }),
  ...controls,
])
export type Operation = z.infer<typeof operation>
type Caller =
  | { device: string; controlRevision?: string }
  | {
      rink: string
      run: string
      generation: number
      revision: number
      grant?: string
      approved?: boolean
      observation?: string
      harness?: { cli: string; grant: string }
    }
type Stored = ComputerInfo & {
  external: string | null
  access_grants: Record<string, string>
  control_revision: string
  screen_changed: boolean
  idle_seconds: number | null
}
type Action = 'wake' | 'sleep' | 'destroy' | 'take' | 'release'
type Client = pg.ClientBase | pg.Pool

export async function provision(
  db: DB,
  input: {
    owner: string
    name: string
    location: Location
    members?: string[]
    mode?: ComputerInfo['mode']
    idleSeconds?: number | null
    id?: string
    request?: string
  },
): Promise<string> {
  const key = input.id ?? id()
  let created: Computer | undefined
  try {
    return await db.tx(async (tx) => {
      // Claim the start in the same transaction as its result. A concurrent
      // submission waits for commit or rollback before contacting the provider.
      if (input.request) {
        const settings = digest(JSON.stringify(input))
        const claimed = await tx.first(
          'insert into computer_starts(request,settings) values($1,$2) on conflict do nothing returning request',
          [input.request, settings],
        )
        if (!claimed) {
          const saved = await tx.one<{ computer: string | null; settings: string }>(
            'select computer, settings from computer_starts where request=$1 for share',
            [input.request],
          )
          if (!saved.computer)
            throw new Problem(
              'This Computer was already started and deleted. Open New Computer to start another.',
              409,
            )
          if (saved.settings !== settings)
            throw new Problem(
              'The earlier start succeeded with different settings. Open Computers to review it.',
              409,
            )
          return saved.computer
        }
      }
      const primary =
        input.id === undefined
          ? undefined
          : await tx.one<Stored>('select * from computers where id=$1 and owner=$2 for update', [
              key,
              input.owner,
            ])
      if (
        primary &&
        (primary.location !== 'unconfigured' ||
          primary.state !== 'unconfigured' ||
          primary.external !== null)
      )
        throw new Problem('This Computer is already configured.', 409)
      const members = input.members ?? primary?.members ?? []
      const mode = input.mode ?? primary?.mode ?? 'auto'
      const rinks = new Set([input.owner, ...members])
      const found = await tx.all('select id from rinks where id=any($1) for key share', [
        [...rinks],
      ])
      if (found.length !== rinks.size) throw new Problem('Unknown Computer owner or member.', 404)

      try {
        created = await openComputer(input.location)
      } catch (error) {
        if (error instanceof E2BAuthenticationError)
          throw new Problem('Check the E2B API key on this Instance.', 503)
        if (error instanceof DaytonaAuthenticationError)
          throw new Problem(
            'Check the Daytona API key or JWT and organization ID on this Instance.',
            503,
          )
        throw new Problem(
          'Could not confirm creation of the Computer. Check the provider before retrying.',
          503,
        )
      }
      const idle = input.idleSeconds === undefined ? primary?.idle_seconds : input.idleSeconds
      const values = [key, input.name, input.location, created.id, members, mode, idle]
      if (primary)
        await tx.all(
          `update computers set name=$2,location=$3,external=$4,members=$5,mode=$6,idle_seconds=$7,
           state='running',settings_version=settings_version+1,updated=clock_timestamp() where id=$1`,
          values,
        )
      else
        await tx.all(
          `insert into computers(id,name,location,external,members,mode,idle_seconds,owner,state)
           values($1,$2,$3,$4,$5,$6,$7,$8,'running')`,
          [...values, input.owner],
        )
      if (input.request)
        await tx.all('update computer_starts set computer=$2 where request=$1', [
          input.request,
          key,
        ])
      tx.emit('computer.provisioned', {}, { computer: key })
      return key
    })
  } catch (error) {
    // A lost commit acknowledgement must not destroy a successfully attached Computer.
    if (
      created &&
      !(await db.first('select 1 from computers where id=$1 and external=$2', [key, created.id]))
    ) {
      try {
        await created.destroy()
      } catch {
        throw new Problem('Could not save or clean up the new Computer. Check the provider.', 503)
      }
    }
    throw error
  }
}

function isControl(action: Operation): action is Control {
  return inputOp(action.op)
}

// READ COMMITTED gives us fresh grants after waiting for a lock or a provider.
// Never lock the Run across remote I/O. Heartbeats, stops and steering must get through.
async function access(client: Client, key: string, by: Caller, op?: Operation['op'] | 'clipboard') {
  const job = 'device' in by ? undefined : by
  const {
    rows: [c],
  } = await client.query<
    Stored & { allowed: boolean; observed: boolean; delegated: boolean; ask: boolean }
  >(
    `select c.*,exists(select from rinks where id=$3 and mode='ask') ask,
       case when $2::text is not null then exists
         (select from devices where id=$2 and revoked is null)
       else (c.owner=$3 or $3=any(c.members)) and exists
         (select from runs r join chats h on h.id=r.chat
          where r.id=$4 and r.rink=$3 and r.rink=any(h.members) and r.state='running'
          and r.generation=$5 and r.revision=$6 and r.lease>clock_timestamp()
          and (r.payload->>'computer' is null or r.payload->>'computer'=c.id)) end allowed,
       ($8::text is null or exists (select 1 from harness_grants g
         where g.id=$8 and g.computer=c.id and g.rink=$3 and g.cli=$9)) delegated,
       exists (select from screen_observations where computer=c.id and run=$4 and revision=$6
               and case when $7::uuid is null then generation=$5 else observation=$7 end) observed
     from computers c where c.id=$1`,
    [
      key,
      'device' in by ? by.device : null,
      job?.rink,
      job?.run,
      job?.generation,
      job?.revision,
      job?.observation,
      job?.harness?.grant,
      job?.harness?.cli,
    ],
  )
  if (!c) throw new Problem('Computer not found.', 404)
  if (!c.allowed) throw new Problem('Computer access is no longer authorized.', 403)
  // A new grant cannot authorize work reviewed under a previous one. On older
  // approvals, only immutable ownership or an unchanged CLI grant proves continuity.
  if (
    job &&
    (job.grant ? c.access_grants[job.rink] !== job.grant : job.rink !== c.owner && !job.harness)
  )
    throw new Problem('This Rink’s access to the Computer changed. Review the action again.', 403)
  if (!c.delegated)
    throw new Problem(
      'Access to this coding assistant changed. Check the Computer settings and any existing work before retrying.',
      403,
    )
  if (c.location === 'unconfigured' || !c.external)
    throw new Problem('Set up this Computer first.', 409)
  if (inputOp(op) || op === 'clipboard') {
    if ('device' in by) {
      if (c.control !== by.device)
        throw new Problem('Take control before sending screen input.', 409)
      if (by.controlRevision && by.controlRevision !== c.control_revision)
        throw new Problem('Screen control changed. The earlier input was not sent.', 409)
    } else {
      if (c.control !== null)
        throw new Problem('Screen input is paused while a person has control.', 409)
      if (by.observation && !c.observed)
        throw new Problem(
          'The reviewed screen is no longer current. Observe it again before sending input.',
          409,
        )
      if (c.screen_changed && !c.observed)
        throw new Problem(
          'Control was handed back. Observe the updated screen before sending input.',
          409,
        )
    }
  }
  return { ...c, location: c.location, external: c.external }
}

// Shared runtime use excludes sleep and destruction. A separate lock orders only
// desktop work and handovers, so an unrelated command cannot block takeover.
async function lock(tx: Tx, key: string, exclusive = false) {
  await tx.all(
    exclusive
      ? 'select pg_advisory_xact_lock(hashtextextended($1,0))'
      : 'select pg_advisory_xact_lock_shared(hashtextextended($1,0))',
    [key],
  )
}
const screenLock = (tx: Tx, key: string) =>
  tx.all('select pg_advisory_xact_lock(hashtextextended($1,1))', [key])

async function state(
  tx: Tx,
  key: string,
  value: 'running' | 'sleeping' | 'disconnected',
  activeId?: string,
) {
  const changed = await tx.first(
    `update computers set state=$2,updated=clock_timestamp(),
       control=case when $2='sleeping' then null else control end
     where id=$1 and state<>$2 and ($3::text is null or (external=$3 and state='running')) returning id,location,external`,
    [key, value, activeId],
  )
  if (changed) {
    tx.emit('computer.' + value, {}, { computer: key })
    if (value !== 'running') await endScreen(tx, changed.location, changed.external)
  }
}

// The API and worker can each be holding a viewer or an in-process bridge.
async function endScreen(tx: Tx, location: string, external: string) {
  await tx.all("select pg_notify('rinkie',$1)", ['screen:' + location + '/' + external])
}

type Runtime = { id: string; location: Location; external: string }

async function reconnect(tx: Tx, c: Runtime, wake = true) {
  try {
    return await openComputer(c.location, c.external, wake)
  } catch (error) {
    if (error instanceof ComputerSleepingError) {
      await state(tx, c.id, 'sleeping')
      return
    }
    await state(tx, c.id, 'disconnected')
    return error instanceof ComputerMissingError
      ? new Problem(
          'The provider could not find or verify this Computer. No replacement was created.',
          410,
        )
      : new Problem('Computer disconnected. Check provider access and availability.', 503)
  }
}

// Only a process check can restart a timer that was waiting for a detached job.
// An unrelated read or Wake must not clear that pending check.
async function activity(client: Client, key: string, busy?: boolean) {
  await client.query(
    `update computers set idle_since=case when $2 then null else clock_timestamp() end
     where id=$1 and mode='auto' and idle_seconds is not null
       and ($2::boolean is not null or idle_since is not null)`,
    [key, busy],
  )
}

export async function sleepIdleComputers(db: DB): Promise<void> {
  const candidates = await db.all(`select id from computers c where ${due}`)
  for (const { id } of candidates) {
    await db.tx(async (tx) => {
      // Never queue behind active work or another worker. Re-read settings and
      // control after taking the same exclusive lock as an explicit Sleep.
      if (
        !(await tx.first('select 1 where pg_try_advisory_xact_lock(hashtextextended($1,0))', [id]))
      )
        return
      const c = await tx.first<Runtime & { idle_since: Date | null }>(
        `select id,location,external,idle_since from computers c
         where c.id=$1 and ${due} and ${noActiveWork} for update skip locked`,
        [id],
      )
      if (!c) return
      const runtime = await reconnect(tx, c, false)
      if (!runtime || runtime instanceof Problem) return
      try {
        const busy = await runtime.busy()
        if (busy) {
          if (c.idle_since !== null) await activity(tx.client, id, true)
          return
        }
        if (c.idle_since === null) {
          await activity(tx.client, id, false)
          return
        }
        // A selected Run can begin while the provider checks its processes.
        if (!(await tx.first(`select 1 from computers c where c.id=$1 and ${noActiveWork}`, [id])))
          return
        await runtime.sleep()
      } catch {
        await state(tx, id, 'disconnected')
        return
      }
      await state(tx, id, 'sleeping')
    })
  }
}

const manual = () => new Problem('This Computer is in Manual mode. Wake it first.', 409)

// The caller holds the shared runtime lock continuously from connection to
// completion. A cold start must not leave a second caller with a stale grant.
async function connect(
  tx: Tx,
  key: string,
  by: Caller,
  op?: Operation['op'] | 'wake',
  signal?: AbortSignal,
) {
  const check = () => access(tx.client, key, by, op === 'wake' ? undefined : op)
  let c = await check()
  if (c.state !== 'running') {
    await tx.all('select pg_advisory_xact_lock(hashtextextended($1,2))', [key])
    c = await check()
    if (c.mode === 'manual' && c.state !== 'running' && op !== 'wake') throw manual()
  }
  signal?.throwIfAborted()
  if (c.state === 'running' && c.location === 'docker' && inputOp(op)) {
    const active = activeDockerInput(c.external)
    if (active) return active
  }
  const runtime = await reconnect(tx, c, c.mode !== 'manual' || op === 'wake')
  if (!runtime) return manual()
  if (!(runtime instanceof Problem) && c.state !== 'running') await state(tx, key, 'running')
  return runtime
}

// A person can observe a running desktop without waking it or resetting Auto sleep.
// Only the initial connection needs the runtime lock. Never hold it across frames.
export async function openPreview(db: DB, key: string, device: string, signal: AbortSignal) {
  const inactive = () => new Problem('The Computer is no longer running.', 409)
  const runtime = await db.tx(async (tx) => {
    await lock(tx, key)
    const c = await access(tx.client, key, { device })
    if (c.state !== 'running') throw inactive()
    signal.throwIfAborted()
    return reconnect(tx, c, false)
  })
  if (!runtime) throw inactive()
  if (runtime instanceof Problem) throw runtime
  const screen = runtime.desktop
  const check = async (client: Client) => {
    signal.throwIfAborted()
    const c = await access(client, key, { device })
    if (c.state !== 'running' || c.external !== runtime.id || c.location !== runtime.location)
      throw inactive()
  }
  async function delivery() {
    // Wait for a racing sleep or deletion before releasing any more pixels.
    await db.tx(async (tx) => {
      await lock(tx, key)
      await check(tx.client)
    })
  }
  return {
    async read() {
      await check(db.client)
      try {
        await screen.ready(signal)
      } catch {
        await delivery()
        throw new Problem('Could not start the desktop. Check the Computer and try again.', 502)
      }
      return db.tx(async (tx) => {
        await lock(tx, key)
        // The Vercel engine accepts one pending PNG at a time. Share the
        // capture lock with the worker, independently of input and video.
        await tx.all('select pg_advisory_xact_lock(hashtextextended($1,4))', [key])
        await check(tx.client)
        const pixels = await screen.screenshot(signal).catch(() => undefined)
        await check(tx.client)
        if (!pixels)
          throw new Problem(
            'Could not capture the screen. Check that the desktop is available.',
            502,
          )
        return pixels.toString('base64')
      })
    },
    async watch(send: (frame: Uint8Array) => Promise<void>) {
      await check(db.client)
      await screen.watch(signal, async (frame) => {
        await delivery()
        await send(frame)
      })
    },
  }
}

// Clipboard text belongs to an explicit device request. Keep it outside
// model tools, Run history and event payloads.
export async function clipboard(
  db: DB,
  key: string,
  by: { device: string; controlRevision: string },
  text: string | undefined,
  signal: AbortSignal,
) {
  const result = await db.tx(async (tx) => {
    await lock(tx, key)
    const check = () => access(tx.client, key, by, 'clipboard')
    const c = await check()
    if (c.state !== 'running') throw new Problem('Wake the Computer first.', 409)
    const runtime = await reconnect(tx, c, false)
    if (!runtime) return new Problem('The Computer is asleep.', 409)
    if (runtime instanceof Problem) return runtime
    try {
      const value = await runtime.desktop.clipboard(
        text,
        async () => {
          await screenLock(tx, key)
          await check()
        },
        signal,
      )
      await check()
      const op = text === undefined ? 'clipboard.read' : 'clipboard.write'
      tx.emit('computer.action', {}, { computer: key, device: by.device, op })
      return { text: value }
    } catch (error) {
      signal.throwIfAborted()
      if (error instanceof Problem) throw error
      throw new Problem(
        text === undefined
          ? 'Could not read clipboard text. Copy text on the Computer and try again.'
          : 'Could not confirm the clipboard change. Check the Computer before trying again.',
        502,
      )
    }
  })
  if (result instanceof Problem) throw result
  return result
}

export async function lifecycle(
  db: DB,
  key: string,
  action: Action,
  device: string,
  controlRevision?: string,
): Promise<void> {
  const by = { device }
  const failure = await db.tx(async (tx) => {
    await lock(tx, key, action === 'sleep' || action === 'destroy')
    if (action === 'wake') {
      const runtime = await connect(tx, key, by, 'wake')
      if (runtime instanceof Problem) return runtime
      await activity(tx.client, key)
      return
    }
    if (action === 'take' || action === 'release') {
      await screenLock(tx, key)
      if (action === 'take') {
        const runtime = await connect(tx, key, by)
        if (runtime instanceof Problem) return runtime
      }
      // Serialize only this short change of controller with device revocation.
      if (
        !(await tx.first('select id from devices where id=$1 and revoked is null for share', [
          device,
        ]))
      )
        throw new Problem('Device access was revoked.', 403)
      const c = await access(tx.client, key, by)
      if (action === 'take') {
        if (c.state !== 'running')
          throw new Problem('Wake the Computer before taking control.', 409)
        if (c.control === device) return
        await tx.all('delete from screen_observations where computer=$1', [key])
      } else if (c.control !== device)
        throw new Problem('This device does not control the screen.', 409)
      else if (controlRevision && controlRevision !== c.control_revision)
        throw new Problem('Screen control changed. The current session is still active.', 409)
      await tx.all(
        'update computers set control=$2,control_revision=gen_random_uuid(),screen_changed=true,updated=clock_timestamp() where id=$1',
        [key, action === 'take' ? device : null],
      )
      tx.emit(action === 'take' ? 'computer.taken' : 'computer.released', {}, { computer: key })
      return
    }
    const c = await access(tx.client, key, by)
    if (action === 'sleep' && c.state === 'sleeping') return
    const runtime = await reconnect(tx, c, action !== 'sleep')
    if (!runtime || runtime instanceof Problem) return runtime
    await access(tx.client, key, by)
    try {
      if (action === 'sleep') await runtime.sleep()
      else if (action === 'destroy') await runtime.destroy()
    } catch {
      await state(tx, key, 'disconnected')
      return new Problem('Computer disconnected. Check its provider state before retrying.', 503)
    }
    if (action === 'sleep') await state(tx, key, 'sleeping')
    if (action === 'destroy') {
      await endScreen(tx, runtime.location, runtime.id)
      await tx.all('delete from computers where id=$1', [key])
      tx.emit('computer.destroyed', {}, { computer: key })
    }
  })
  if (failure) throw failure
}

async function dispatch(
  runtime: Computer,
  request: Exclude<Operation, Control>,
  signal?: AbortSignal,
) {
  switch (request.op) {
    case 'exec':
      return runtime.exec(request.command, signal)
    case 'list':
      return { entries: await runtime.list(request.path) }
    case 'read':
      return { base64: Buffer.from(await runtime.read(request.path)).toString('base64') }
    case 'write':
      await runtime.write(request.path, Buffer.from(request.base64, 'base64'))
      break
    case 'screen':
      return { base64: (await runtime.desktop.screenshot(signal)).toString('base64') }
  }
  return {}
}

// A command can run indefinitely. Agent input must commit invalidation before
// sending. Hold the locks across both kinds of work outside a transaction.
async function duringSession<T>(
  db: DB,
  key: string,
  signal: AbortSignal | undefined,
  work: (client: Client, signal: AbortSignal) => Promise<T>,
) {
  const session = new pg.Client(
    db.client instanceof pg.Pool ? db.client.options : { connectionString: connectionString() },
  )
  const lost = new AbortController()
  session.on('error', () =>
    lost.abort(new Problem('Database disconnected. Check the operation outcome.', 503)),
  )
  try {
    await session.connect()
    await session.query('select pg_advisory_lock_shared(hashtextextended($1,0))', [key])
    return await work(session, signal ? AbortSignal.any([signal, lost.signal]) : lost.signal)
  } finally {
    await session.end().catch(() => {})
  }
}

export async function operate(
  db: DB,
  key: string,
  by: Caller,
  request: Operation,
  signal?: AbortSignal,
  checkSource?: (tx: Tx) => Promise<void>,
): Promise<unknown> {
  signal?.throwIfAborted()
  const parsed = operation.safeParse(request)
  if (!parsed.success) throw new Problem('Invalid Computer operation.')
  const action = parsed.data
  const agentInput = inputOp(action.op) && !('device' in by)
  const changes = agentInput || action.op === 'exec' || action.op === 'write'
  let dispatched = false
  let disconnected: string | undefined
  const run = async (
    client: Client,
    runtime: Computer | Problem,
    signal?: AbortSignal,
    prepared?: Awaited<ReturnType<Desktop['prepare']>>,
  ) => {
    if (runtime instanceof Problem) return runtime
    const c = await access(client, key, by, action.op)
    if (c.state !== 'running' || c.external !== runtime.id || c.location !== runtime.location)
      throw new Problem('The Computer changed while connecting. Check its current state.', 409)
    const unreviewed = !('device' in by) && !by.approved && changes
    if (unreviewed && c.ask) throw new ReviewRequired()
    // Even a lost response may have changed the screen. Keep ordinary input
    // in this generation available, but retire all outstanding review references.
    if (agentInput) {
      signal?.throwIfAborted()
      await client.query(
        'update screen_observations set observation=null where computer=$1 and observation is not null',
        [key],
      )
      // Invalidation can wait on another writer. Recheck the live grant and lease.
      const latest = await access(client, key, by)
      if (unreviewed && latest.ask) throw new ReviewRequired()
    }
    signal?.throwIfAborted()
    let result
    try {
      if (isControl(action)) {
        if (!prepared) throw new Error('Missing screen input.')
        await prepared(async () => {
          // Typing can span several engine batches. Check the lease, control and
          // grant at each handoff without reusing the consumed approval reference.
          const latest = await access(client, key, by, 'device' in by ? action.op : undefined)
          if (unreviewed && latest.ask) throw new ReviewRequired()
          dispatched = true
        })
        result = {}
      } else {
        dispatched = true
        result = await dispatch(runtime, action, signal)
      }
    } catch (error) {
      signal?.throwIfAborted()
      if (error instanceof Problem || (error instanceof ReviewRequired && !dispatched)) throw error
      // SDK errors can contain request headers, command text or file contents.
      if (error instanceof FileNotFoundError || error instanceof DaytonaFileNotFoundError)
        throw new Problem('File or directory not found on this Computer.', 404)
      if (
        error instanceof DaytonaConnectionError ||
        error instanceof SandboxNotRunningError ||
        error instanceof SandboxUnreachableError
      ) {
        disconnected = runtime.id
        return new Problem('Computer disconnected. Check the outcome before retrying.', 503)
      }
      if (action.op === 'list' || action.op === 'read')
        throw new Problem('Could not read from the Computer. Check the path and file access.', 502)
      if (action.op === 'screen')
        throw new Problem('Could not capture the screen. Check that the desktop is available.', 502)
      throw new Problem(
        'The Computer could not confirm this operation. Check the outcome before retrying.',
        502,
      )
    } finally {
      // A command may have returned before its children. Discover that now,
      // even if they finish before the initial deadline. If the probe fails,
      // the worker can check again without losing a successful command result.
      const busy =
        action.op === 'exec' && c.mode === 'auto' && c.idle_seconds !== null
          ? await runtime.busy().catch(() => true)
          : undefined
      await activity(client, key, busy)
    }
    // Opt-in recording uses its own connection, so it can never roll back this operation.
    await record(db, key, 'device' in by ? by : { run: by.run }, action, async () =>
      action.op === 'screen'
        ? Buffer.from((result as { base64: string }).base64, 'base64')
        : isControl(action)
          ? runtime.desktop.screenshot(signal)
          : undefined,
    )
    signal?.throwIfAborted()
    // The screen lock still excludes takeover. The input just consumed its observation.
    await access(client, key, by, agentInput ? undefined : action.op)
    if (action.op === 'screen' && !('device' in by) && c.control === null) {
      await client.query(
        `insert into screen_observations as s (computer,run,generation,revision,observation)
         values($1,$2,$3,$4,gen_random_uuid())
         on conflict(computer,run) do update set generation=excluded.generation,
           revision=excluded.revision,observation=excluded.observation
         where s.observation is null or s.generation<>excluded.generation or s.revision<>excluded.revision`,
        [key, by.run, by.generation, by.revision],
      )
    }
    return result
  }
  try {
    const outcome =
      action.op === 'exec' || isControl(action) || action.op === 'screen'
        ? await duringSession(db, key, signal, async (client, signal) => {
            // Commit the wake before a potentially indefinite command. The session
            // still excludes sleep, even for a very short owner-configured interval.
            const runtime = await db.tx((tx) => connect(tx, key, by, action.op, signal))
            if (runtime instanceof Problem || action.op === 'exec')
              return run(client, runtime, signal)
            // Bootstrap before taking the screen lock. Taking control can proceed
            // while a slow first installation is running. run() checks access anew.
            let prepared: Awaited<ReturnType<Desktop['prepare']>> | undefined
            try {
              if (action.op === 'screen') await runtime.desktop.ready(signal)
              else prepared = await runtime.desktop.prepare(action, signal)
            } catch {
              signal.throwIfAborted()
              throw new Problem(
                'Could not prepare the desktop. Check the Computer and try again.',
                502,
              )
            }
            if (action.op === 'screen')
              await client.query('select pg_advisory_lock(hashtextextended($1,4))', [key])
            await client.query('select pg_advisory_lock(hashtextextended($1,1))', [key])
            return run(client, runtime, signal, prepared)
          })
        : await db.tx(async (tx) => {
            await lock(tx, key)
            if (action.op === 'read' || action.op === 'write')
              await tx.all('select pg_advisory_xact_lock(hashtextextended($1,3))', [
                JSON.stringify([key, action.path]),
              ])
            const runtime = await connect(tx, key, by, action.op, signal)
            try {
              if (action.op === 'write' && !(runtime instanceof Problem)) await checkSource?.(tx)
              return await run(tx.client, runtime, signal)
            } catch (error) {
              // A missing file does not undo the wake at the provider.
              if (error instanceof Problem) return error
              throw error
            }
          })
    if (outcome instanceof Problem) {
      if (disconnected) await db.tx((tx) => state(tx, key, 'disconnected', disconnected))
      throw outcome
    }
    return outcome
  } catch (error) {
    if ('device' in by || !changes || error instanceof ReviewRequired) throw error
    // Once the provider has the operation, losing access or the reply cannot
    // prove that nothing changed. Never return private output after revocation.
    const status = error instanceof Problem ? error.status : 503
    if (!dispatched)
      throw new NotSent(
        error instanceof Problem ? error.message : 'The Computer operation was not sent.',
        status,
      )
    throw new Problem(
      'The Computer operation was dispatched but its outcome could not be confirmed. Check what changed before repeating it.',
      status,
      true,
    )
  }
}
