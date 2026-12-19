import { isDeepStrictEqual } from 'node:util'
import { ReviewRequired } from '../access/handoff.ts'
import { requestApproval } from './decisions.ts'
import { remoteCall } from '../tools/remote.ts'
import { capabilityCall } from '../tools/capabilities.ts'
import { type AgentTool, type AgentToolResult } from '@earendil-works/pi-agent-core'
import { z } from 'zod'
import { guard, Stale, type Job } from './work.ts'
import { NotSent, Problem, type DB, type Query, type Tx } from '../db/index.ts'
import { dispatch, type Action } from '../tools/connections.ts'
import type { FileRef } from '../library/index.ts'
import type { Part } from '../contracts/index.ts'

export type Output = {
  value?: unknown
  readGrant?: string
  session?: import('../harnesses/session.ts').Session
  part?: Part
  waiting?: string
  waitFor?: string[]
  finish?: boolean
  local?: LocalOperation
  action?: Action
  image?: { mimeType: string; data: string }
}
type LocalOperation = (signal?: AbortSignal) => Promise<unknown>
export type AddTool = ReturnType<typeof registry>['add']
type Result = AgentToolResult<Output>
export const reply = (o: Output): Result => ({
  content: [
    {
      type: 'text',
      text: JSON.stringify(o.waiting ? { waiting: o.waiting } : (o.value ?? { ok: true })),
    },
    ...(o.image ? [{ type: 'image' as const, ...o.image }] : []),
  ],
  details: o,
})
function safeFailure(error: unknown) {
  return error instanceof Problem || error instanceof z.ZodError
    ? error.message
    : 'Operation interrupted or unavailable. Check its outcome before repeating an external change.'
}
function failure(error: unknown): Result {
  const unconfirmed = error instanceof Problem ? error.unconfirmed : !(error instanceof z.ZodError)
  return {
    ...reply({
      value: {
        error: safeFailure(error),
        sent: error instanceof NotSent ? false : undefined,
        unconfirmed: unconfirmed || undefined,
      },
    }),
    isError: true,
  }
}
export async function receipt(tx: Tx, j: Job, call: string, result: Result) {
  const { tool, ms } = await tx.one(
    `update effects set state=$4,receipt=$5,finished=clock_timestamp() where run=$1 and revision=$2 and call=$3
      returning tool,(extract(epoch from finished-started)*1000)::float8 ms`,
    [
      j.id,
      j.revision,
      call,
      result.isError ? 'error' : result.details.waiting ? 'waiting' : 'done',
      result,
    ],
  )
  tx.emit('tool.settled', j, {
    tool,
    call,
    revision: j.revision,
    generation: j.generation,
    ok: !result.isError,
    ms,
  })
  return result
}
export async function perform(
  db: DB,
  j: Job,
  call: string,
  action: Action | LocalOperation,
  signal?: AbortSignal,
  approved = false,
) {
  const sending = async (tx: Tx) => {
    const row = await tx.one(
      'select state from effects where run=$1 and revision=$2 and call=$3 for update',
      [j.id, j.revision, call],
    )
    return row.state === 'sending'
  }
  let result: Result
  try {
    await db.tx((tx) => guard(tx, j))
    if (typeof action === 'function') result = reply({ value: await action(signal) })
    else if (action.target === 'computer' || action.target === 'machine')
      result = reply(await remoteCall(db, j, action, signal, approved))
    else if (action.target === 'capability')
      result = reply(await capabilityCall(db, j, action, signal, approved))
    else {
      const { value, commit } = await dispatch(db, j, action, signal, approved)
      const outcome = (saved?: FileRef) =>
        reply({
          value: {
            account: action.label,
            tool: action.tool,
            externalData: saved ?? value,
            ...(saved && value !== undefined && { source: value }),
          },
          ...(saved && {
            readGrant: String(action.version),
            part: { type: 'file', ...saved } as const,
          }),
        })
      if (commit)
        return await db.tx(async (tx) => {
          await guard(tx, j)
          if (!(await sending(tx))) throw new Stale()
          const saved = await commit(tx)
          signal?.throwIfAborted()
          return receipt(tx, j, call, outcome(saved))
        })
      result = outcome()
    }
  } catch (error) {
    if (typeof action !== 'function' && !approved && error instanceof ReviewRequired)
      return db.tx(async (tx) => {
        await guard(tx, j)
        return receipt(tx, j, call, reply(await requestApproval(tx, j, call, action)))
      })
    result = failure(error)
  }
  return db.tx(async (tx) => {
    // A stopped worker can record its already dispatched receipt, never start new work or publish.
    if (await sending(tx)) await receipt(tx, j, call, result)
    else tx.emit('tool.late', j, { call, revision: j.revision, generation: j.generation })
    return result
  })
}
// Serialize only the reservation, never the network call. A separate statement
// after taking the locks sees any winner that committed while we waited.
export async function reserveWrite(tx: Tx, j: Job, call: string, grant: number) {
  const questions = await tx.all(
    `select d.id from question_runs q join decisions d on d.id=q.decision
     where q.run=$1 and q.revision=$2 order by d.id for update of d`,
    [j.id, j.revision],
  )
  if (questions.length) {
    // Review is a delivery option. Compare the actual connector operation,
    // excluding earlier work that preceded the original question.
    const prior = await tx.first(
      `select e.run,e.call from question_runs q join decisions d on d.id=q.decision
       join effects e on e.run=q.run and e.revision=q.revision
       join effects current_call on current_call.run=$1 and current_call.revision=$2 and current_call.call=$3
       left join decisions review on (review.run,review.revision,review.call)=(e.run,e.revision,e.call)
       where q.decision=any($4) and q.run<>$1 and e.write_grant is not null
         and (e.run<>d.run or e.started>=d.created)
         and e.args-'review'=current_call.args-'review'
         and (review.answer is null or review.answer='approve')
         and (e.receipt#>>'{details,value,sent}') is distinct from 'false'`,
      [j.id, j.revision, call, questions.map((q) => q.id)],
    )
    if (prior)
      throw new NotSent(
        `Run ${prior.run} already requested this write for the same question (call ${prior.call}).`,
        409,
      )
  }
  await tx.all('update effects set write_grant=$4 where run=$1 and revision=$2 and call=$3', [
    j.id,
    j.revision,
    call,
    grant,
  ])
}

export function registry(db: DB, j: Job) {
  const tools: AgentTool[] = []
  function add<S extends z.ZodObject, P = undefined>(
    name: string,
    description: string,
    schema: S,
    execute: (tx: Tx, args: z.output<S>, call: string, prepared: P | undefined) => Promise<Output>,
    prepare?: (db: Query, args: z.output<S>, signal: AbortSignal) => Promise<P | undefined>,
  ) {
    const parameters = z.toJSONSchema(schema, { target: 'draft-7' })
    delete parameters.$schema
    tools.push({
      name,
      label: name,
      description,
      parameters,
      execute: async (call, args, signal) => {
        signal?.throwIfAborted()
        const input = schema.parse(args)
        const previous = async (tx: Tx) => {
          // A relay answers its author. Match Stop's parent-before-child order.
          if (name === 'respond' && j.payload.followup)
            await tx.one('select id from runs where id=$1 for update', [j.parent])
          await guard(tx, j)
          signal?.throwIfAborted()
          return tx.first(
            'select tool,args,receipt from effects where run=$1 and revision=$2 and call=$3',
            [j.id, j.revision, call],
          )
        }
        // Slow read-only preparation runs outside the lock. Recheck before committing.
        const librarySearch = name === 'find' && input.where === 'library'
        const prepared =
          prepare && (!(await db.tx(previous)) || librarySearch)
            ? await prepare(db, input, signal ?? new AbortController().signal)
            : undefined
        const outcome = await db
          .tx(async (tx) => {
            const existing = await previous(tx)
            // A retry can only refer to the same operation. Recheck current
            // permissions for saved evidence even on an identical lookup.
            if (existing && (existing.tool !== name || !isDeepStrictEqual(existing.args, input)))
              throw new Problem('This call ID already identifies a different request.')
            if (
              existing &&
              (name === 'read_file' ||
                librarySearch ||
                name === 'compare_read' ||
                name === 'compare_import' ||
                (name === 'find' && input.where === 'receipts'))
            )
              return { result: reply(await execute(tx, input, call, prepared)) }
            if (existing)
              return {
                result: existing.receipt ?? {
                  ...reply({ value: 'Previous outcome unknown. Check before retrying.' }),
                  isError: true,
                },
              }
            await tx.all(
              "insert into effects(run,revision,call,tool,args,state) values($1,$2,$3,$4,$5,'started')",
              [j.id, j.revision, call, name, input],
            )
            tx.emit('tool.started', j, {
              tool: name,
              call,
              revision: j.revision,
              generation: j.generation,
            })
            const o = await execute(tx, input, call, prepared)
            const action = o.local ?? o.action
            if (action) {
              await tx.all(
                "update effects set state='sending' where run=$1 and revision=$2 and call=$3",
                [j.id, j.revision, call],
              )
              return { action }
            }
            return { result: await receipt(tx, j, call, reply(o)) }
          })
          .catch((error: unknown) => {
            // Preflight rolled back. Preserve its typed outcome through Pi's tool
            // result so the error receipt can distinguish it from a failed send.
            if (error instanceof NotSent) return { result: failure(error), action: undefined }
            throw error
          })
        if (outcome.action) return perform(db, j, call, outcome.action, signal)
        return outcome.result as Result
      },
    })
  }
  return { tools, add }
}
