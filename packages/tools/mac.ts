// A Rink asks a linked Mac for a screenshot, the clipboard, an app or a shell
// command. Rinkie checks the owner's grant for this Rink. The Mac then checks its
// own switch and asks its owner on the Mac for every request. Nothing runs before that.
import { z } from 'zod'
import { unseal } from '../access/index.ts'
import { NotSent, Problem, type DB, type Query } from '../db/index.ts'
import { MachineBridgeError, machineControl } from '../machines/client.ts'
import {
  capabilities,
  capabilityLabel,
  capabilityOf,
  controlAction,
  describe,
  type Capability,
} from '../machines/control.ts'
import { guard, type Job } from '../agent/work.ts'
import type { Output } from '../agent/effects.ts'
import type { CapabilityAction } from './capabilities.ts'

export const macArgs = z.object({
  machine: z.string().describe('A mac[].id from context.'),
  action: controlAction,
})

export const controlGrants = z.array(z.enum(capabilities))

/** The owner chooses which capabilities a Rink may ask this Mac for. An empty list removes them. */
export async function grantControl(db: DB, machine: string, rink: string, granted: Capability[]) {
  return db.tx(async (tx) => {
    const row = await tx.first(
      `update machines set control_grants=case when cardinality($3::text[])=0 then control_grants-$2
         else control_grants||jsonb_build_object($2::text,to_jsonb($3::text[])) end
       where id=$1 and link_secret is not null returning control_grants`,
      [machine, rink, [...new Set(granted)]],
    )
    if (!row)
      throw new Problem('Only a Mac sharing a folder from the Rinkie app can be controlled.', 404)
    tx.emit('machine.changed', {}, { machine })
    return row.control_grants[rink] ?? []
  })
}

async function granted(db: Query, machine: string, rink: string) {
  return db.first<{ name: string; url: string; encrypted: string; granted: Capability[] | null }>(
    `select name,url,encrypted,control_grants->$2 granted from machines
     where id=$1 and link_secret is not null for share`,
    [machine, rink],
  )
}

export async function prepareMac(
  tx: Query,
  j: Job,
  v: z.output<typeof macArgs>,
): Promise<CapabilityAction> {
  const m = await granted(tx, v.machine, j.rink)
  const capability = capabilityOf[v.action.kind]
  if (!m?.granted?.length)
    throw new NotSent('No linked Mac with that id grants this Rink control.', 404)
  if (!m.granted.includes(capability))
    throw new NotSent(
      capabilityLabel[capability] +
        ' is not granted to this Rink on ' +
        m.name +
        '. The owner can grant it in Connections.',
      403,
    )
  const { message, detail } = describe(v.action)
  return {
    target: 'capability',
    kind: 'mac',
    account: v.machine,
    label: m.name,
    tool: v.action.kind,
    version: 0,
    args: v,
    preview: m.name + ': ' + message + (detail ? ' ' + detail : ''),
  }
}

export async function macCall(
  db: DB,
  j: Job,
  a: CapabilityAction,
  signal?: AbortSignal,
): Promise<Output> {
  const v = macArgs.parse(a.args)
  const capability = capabilityOf[v.action.kind]
  const rink = await db.one<{ name: string }>('select name from rinks where id=$1', [j.rink])
  // The grant can be withdrawn while the request waits. Check it again at the handoff.
  const check = async (tx: Query) => {
    const m = await granted(tx, v.machine, j.rink)
    if (!m?.granted?.includes(capability))
      throw new NotSent(
        a.label + ' no longer grants this Rink ' + capabilityLabel[capability] + '.',
        403,
      )
    if (!m.url) throw new NotSent(a.label + ' is offline. Nothing was sent.', 409)
    return m
  }
  const m = await check(db)
  try {
    const result = await machineControl(
      {
        url: m.url,
        token: unseal(m.encrypted, v.machine),
        handoff: (send) =>
          db.tx(async (tx) => {
            await guard(tx, j)
            await check(tx)
            signal?.throwIfAborted()
            send()
          }),
      },
      v.action,
      { from: 'Rink “' + rink.name + '”', signal },
    )
    switch (result.kind) {
      case 'screenshot':
        return {
          value: 'Screenshot of ' + a.label,
          image: { mimeType: 'image/png', data: result.png },
        }
      case 'point':
        return {
          value: { machine: a.label, pointer: result.pointer },
          image: { mimeType: 'image/png', data: result.png },
        }
      default:
        return { value: { machine: a.label, ...result } }
    }
  } catch (error) {
    if (error instanceof MachineBridgeError) {
      // The Mac explains a refusal itself ("Declined on the Mac. Nothing ran").
      if (error.status === 403 || error.status === 404 || error.status === 409)
        throw new NotSent(a.label + ': ' + error.message + '.', error.status)
      throw new Problem(
        a.label + ' did not confirm the request: ' + error.message + '.',
        502,
        capability !== 'screen',
      )
    }
    throw error
  }
}
