import { hostname } from 'node:os'
import { type DB, digest, id, Problem, secret } from '../db/index.ts'
import {
  type AccountConfig,
  AccountOffline,
  AccountRejected,
  accountConfig,
  redeem,
  type Redeemed,
} from './supabase.ts'

// Self-hosted Instances run without a Rinkie account unless both values are set.
export const instanceAccount = (): AccountConfig | undefined =>
  accountConfig(process.env.RINKIE_ACCOUNT_URL, process.env.RINKIE_ACCOUNT_KEY)
export const instanceName = () =>
  (process.env.RINKIE_INSTANCE_NAME?.trim() || hostname() || 'Rinkie').slice(0, 80)

export type Claim = { instance: string; subject: string; email: string | null; claimed: string }

export async function readClaim(db: DB) {
  return (
    (await db.first<Claim>('select instance,subject,email,claimed from account_claim')) ?? undefined
  )
}

function required(): AccountConfig {
  const config = instanceAccount()
  if (!config) throw new Problem('Rinkie accounts are not set up on this Instance.', 404)
  return config
}

// The Instance itself redeems the grant for its own address. A grant made for
// another address, an expired one or a used one names nobody.
async function who(code: string, address: string, signal: AbortSignal): Promise<Redeemed> {
  const config = required()
  let found: Redeemed | undefined
  try {
    found = await redeem(
      config,
      code,
      address,
      AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
    )
  } catch (error) {
    if (error instanceof AccountOffline || (error as Error).name === 'TimeoutError')
      throw new Problem(
        'Couldn’t reach the Rinkie account service. Paired devices keep working. Try again later.',
        503,
      )
    if (error instanceof AccountRejected)
      throw new Problem('The Rinkie account service refused this sign-in.', 502)
    throw error
  }
  if (!found) throw new Problem('This sign-in expired or was meant for another address.', 401)
  return found
}

export async function claim(db: DB, code: string, address: string, signal: AbortSignal) {
  const account = await who(code, address, signal)
  return db.tx(async (tx) => {
    const current = await tx.first<Claim>('select subject from account_claim for update')
    if (current && current.subject !== account.owner)
      throw new Problem('This Instance is connected to another Rinkie account.', 409)
    if (current) await tx.all('update account_claim set email=$1', [account.email])
    else
      await tx.all('insert into account_claim(subject,email) values($1,$2)', [
        account.owner,
        account.email,
      ])
    tx.emit('account.changed')
    return (await tx.first<Claim>('select instance,subject,email,claimed from account_claim'))!
  })
}

export async function release(db: DB) {
  await db.tx(async (tx) => {
    await tx.all('delete from account_claim')
    tx.emit('account.changed')
  })
}

// Sign in a new device with the account that claimed this Instance. An unclaimed
// Instance needs a pairing code too, which proves the person may claim it.
export async function accountDevice(
  db: DB,
  input: { grant: string; name: string; pairing?: string },
  address: string,
  signal: AbortSignal,
): Promise<{ token: string; device: string }> {
  const account = await who(input.grant, address, signal)
  const token = secret()
  return db.tx(async (tx) => {
    const current = await tx.first<Claim>('select subject from account_claim for update')
    if (!current) {
      if (!input.pairing)
        throw new Problem(
          'This Instance isn’t connected to a Rinkie account yet. Enter its pairing code to connect it.',
          409,
        )
      const paired = await tx.first<{ name: string }>(
        'delete from pairings where digest=$1 returning name',
        [digest(input.pairing.trim())],
      )
      if (!paired) throw new Problem('Invalid or already used pairing code', 401)
      await tx.all('insert into account_claim(subject,email) values($1,$2)', [
        account.owner,
        account.email,
      ])
      tx.emit('account.changed')
    } else if (current.subject !== account.owner)
      throw new Problem('This Instance belongs to another Rinkie account.', 403)
    else await tx.all('update account_claim set email=$1', [account.email])
    if (account.session) {
      if (
        await tx.first('select 1 from devices where account_session=$1 and revoked is not null', [
          account.session,
        ])
      )
        throw new Problem(
          'This device was signed out of this Instance. Sign in to your Rinkie account again.',
          401,
        )
      // The same account sign-in returning (a lost cookie) keeps its device.
      const same = await tx.first<{ id: string }>(
        'update devices set digest=$1 where account_session=$2 and revoked is null returning id',
        [digest(token), account.session],
      )
      if (same) return { token, device: same.id }
    }
    const device = id()
    await tx.all(
      'insert into devices(id,name,digest,account,account_session) values($1,$2,$3,$4,$5)',
      [device, input.name, digest(token), account.owner, account.session],
    )
    return { token, device }
  })
}
