// Shopping, payments and reservations. A Rink compares offers and prepares a
// checkout. Every checkout waits for the owner's approval of the exact vendor,
// items, total and payment method. Merchants speak the Agentic Commerce Protocol
// (checkout sessions, spec 2026-04-17). Rinkie pays only when the merchant's own
// total equals the approved total, and tracks the order through signed webhooks.
import { z } from 'zod'
import { id, NotSent, Problem, type DB, type Query } from '../db/index.ts'
import { seal, unseal } from '../access/index.ts'
import { signalEvent } from '../routines/index.ts'
import type { Job } from '../agent/work.ts'
import type { Output } from '../agent/effects.ts'
import type { CapabilityAction } from './capabilities.ts'
import { call, hmac, same, secureUrl } from './hooks.ts'
import { useField } from './vault.ts'

export const merchantInput = z.strictObject({
  name: z.string().trim().min(1),
  url: z.url({ protocol: /^https?$/ }),
  key: z.string().min(1),
  webhook: z.string().min(1),
})
export async function addMerchant(db: DB, input: z.input<typeof merchantInput>) {
  const v = merchantInput.parse(input)
  secureUrl(v.url, 'The merchant URL')
  const key = id()
  await db.all('insert into merchants(id,name,url,encrypted,webhook) values($1,$2,$3,$4,$5)', [
    key,
    v.name,
    v.url.replace(/\/$/, ''),
    seal(v.key, 'merchant:' + key),
    seal(v.webhook, 'merchant-hook:' + key),
  ])
  return { id: key, name: v.name, url: v.url }
}

const money = (minor: number, currency: string) => {
  const digits =
    new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions()
      .maximumFractionDigits ?? 2
  return new Intl.NumberFormat('en', { style: 'currency', currency }).format(minor / 10 ** digits)
}
const amount = z.int().nonnegative().describe('In minor units, such as cents.')
const currency = z.string().length(3).toUpperCase().describe('ISO 4217, such as USD.')

export const shopArgs = z.discriminatedUnion('op', [
  z.object({
    op: z.literal('compare'),
    title: z.string().min(1),
    currency,
    offers: z
      .array(
        z.object({
          vendor: z.string().min(1),
          item: z.string().min(1),
          total: amount.describe('Total to pay in minor units, including shipping and tax.'),
          details: z.record(z.string(), z.string()).optional(),
        }),
      )
      .min(1),
  }),
  z.object({
    op: z.literal('checkout'),
    merchant: z.string().describe('A merchants[].id from context.'),
    kind: z.enum(['purchase', 'reservation']),
    items: z
      .array(
        z.object({
          id: z.string(),
          name: z.string().min(1),
          quantity: z.int().positive(),
          unit_amount: amount,
        }),
      )
      .min(1),
    total: amount.describe('The total the owner approves, including shipping and tax.'),
    currency,
    payment: z.string().describe('A vault[].id of kind card with token and provider fields.'),
    details: z
      .record(z.string(), z.string())
      .optional()
      .describe('For a reservation: date, time, party size, name. Shown to the owner.'),
  }),
  z.object({ op: z.literal('orders') }),
])
type Args = z.output<typeof shopArgs>

export function compareCard(v: Extract<Args, { op: 'compare' }>) {
  const offers = [...v.offers].sort((a, b) => a.total - b.total)
  const keys = [...new Set(offers.flatMap((o) => Object.keys(o.details ?? {})))]
  return {
    type: 'compare' as const,
    title: v.title,
    columns: ['Vendor', 'Item', 'Total', ...keys],
    rows: offers.map((o) => [
      o.vendor,
      o.item,
      money(o.total, v.currency),
      ...keys.map((k) => o.details?.[k] ?? ''),
    ]),
  }
}

export const listOrders = (db: Query, rink: string) =>
  db.all(
    `select o.id,o.kind,m.name merchant,o.items,o.total,o.currency,o.state,o.details,o.tracking,o.created
     from orders o join merchants m on m.id=o.merchant where o.rink=$1 order by o.created desc`,
    [rink],
  )

export async function prepareShop(tx: Query, j: Job, v: Args): Promise<Output> {
  if (v.op === 'compare') return { value: 'Shown.', part: compareCard(v) }
  if (v.op === 'orders') return { value: await listOrders(tx, j.rink) }
  const merchant = await tx.first<{ name: string }>('select name from merchants where id=$1', [
    v.merchant,
  ])
  if (!merchant) throw new NotSent('No merchant with that id is registered.', 404)
  const card = await tx.first<{ name: string; label: string | null; version: number }>(
    "select name,label,version from vault_items where id=$1 and kind='card' and $2=any(grants) and fields ?& array['token','provider']",
    [v.payment, j.rink],
  )
  if (!card)
    throw new NotSent('No payment card with a token and provider is shared with this Rink.', 404)
  const lines = v.items.map(
    (i) => i.quantity + ' × ' + i.name + ' (' + money(i.unit_amount, v.currency) + ' each)',
  )
  const details = Object.entries(v.details ?? {}).map(([k, value]) => k + ': ' + value)
  return {
    action: {
      target: 'capability',
      kind: 'shop',
      account: v.merchant,
      label: merchant.name,
      tool: 'checkout',
      version: card.version,
      args: v,
      preview:
        (v.kind === 'reservation' ? 'Reserve with ' : 'Buy from ') +
        merchant.name +
        ' for ' +
        money(v.total, v.currency) +
        ', paid with ' +
        (card.label ?? card.name) +
        '?\n' +
        [...lines, ...details].join('\n') +
        '\nRinkie pays only if the merchant’s total is exactly ' +
        money(v.total, v.currency) +
        '.',
    },
  }
}

type Session = {
  id?: string
  status?: string
  currency?: string
  totals?: { type?: string; amount?: number }[]
  order?: { id?: string; status?: string; permalink_url?: string }
}

export async function shopCall(
  db: DB,
  j: Job,
  a: CapabilityAction,
  signal: AbortSignal | undefined,
  approved: boolean,
): Promise<Output> {
  const v = shopArgs.parse(a.args)
  if (v.op !== 'checkout') throw new Problem('Only checkout is an action.')
  if (!approved) throw new NotSent('Checkout needs the owner’s approval first.', 403)
  const m = await db.one('select * from merchants where id=$1', [v.merchant])
  const card = await db.first('select version from vault_items where id=$1 and $2=any(grants)', [
    v.payment,
    j.rink,
  ])
  if (card?.version !== a.version)
    throw new NotSent('The payment card changed after approval. Nothing was paid.', 409)
  const key = id()
  await db.all(
    `insert into orders(id,rink,run,kind,merchant,items,total,currency,payment,details,state)
     values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'approved')`,
    [
      key,
      j.rink,
      j.id,
      v.kind,
      v.merchant,
      JSON.stringify(v.items),
      v.total,
      v.currency,
      v.payment,
      v.details ?? {},
    ],
  )
  const acp = (path: string, body: object, idempotency: string) =>
    call(
      m.name,
      secureUrl(m.url + path, 'The merchant URL'),
      {
        method: 'POST',
        headers: {
          authorization: 'Bearer ' + unseal(m.encrypted, 'merchant:' + m.id),
          'content-type': 'application/json',
          'api-version': process.env.ACP_API_VERSION?.trim() || '2026-04-17',
          'idempotency-key': idempotency,
        },
        body: JSON.stringify(body),
      },
      signal,
    )
  const update = (state: string, extra: Record<string, unknown> = {}) =>
    db.all(
      `update orders set state=$2,session=coalesce($3,session),external=coalesce($4,external),
         events=events||jsonb_build_array($5::jsonb),updated=clock_timestamp() where id=$1`,
      [
        key,
        state,
        extra.session ?? null,
        extra.external ?? null,
        { at: new Date().toISOString(), state, ...extra },
      ],
    )
  let session: Session
  try {
    session = (
      await acp(
        '/checkout_sessions',
        {
          currency: v.currency.toLowerCase(),
          line_items: v.items.map((i) => ({ id: i.id, quantity: i.quantity })),
        },
        key + ':create',
      )
    ).json as Session
  } catch (error) {
    await update('failed')
    throw error instanceof Problem && !error.unconfirmed
      ? new NotSent(error.message + ' Nothing was paid.', error.status)
      : error
  }
  const total = session.totals?.find((t) => t.type === 'total')?.amount
  const mismatch =
    session.status !== 'ready_for_payment'
      ? m.name + ' is not ready for payment (' + (session.status ?? 'no status') + ').'
      : total !== v.total || session.currency?.toUpperCase() !== v.currency
        ? m.name +
          '’s total is ' +
          (total === undefined
            ? 'missing'
            : money(total, session.currency?.toUpperCase() || v.currency)) +
          ', not the approved ' +
          money(v.total, v.currency) +
          '.'
        : null
  if (mismatch) {
    await acp(
      '/checkout_sessions/' + encodeURIComponent(session.id ?? '') + '/cancel',
      {},
      key + ':cancel',
    ).catch(() => {})
    await update('refused', { session: session.id, reason: mismatch })
    throw new NotSent(
      mismatch + ' Nothing was paid. Prepare the checkout again if the new total is right.',
      409,
    )
  }
  const token = await useField(db, v.payment, 'token', j.rink)
  const provider = await useField(db, v.payment, 'provider', j.rink)
  let done: Session
  try {
    done = (
      await acp(
        '/checkout_sessions/' + encodeURIComponent(session.id!) + '/complete',
        { payment_data: { token, provider } },
        key + ':complete',
      )
    ).json as Session
  } catch (error) {
    await update('unconfirmed', { session: session.id })
    throw error instanceof Problem
      ? new Problem(
          error.message + ' Check the order with ' + m.name + ' before paying again.',
          error.status,
          true,
        )
      : error
  }
  const state = done.order?.status ?? 'created'
  await update(state, { session: session.id, external: done.order?.id })
  return {
    value: {
      order: key,
      merchant: m.name,
      state,
      total: money(v.total, v.currency),
      link: done.order?.permalink_url,
    },
  }
}

/** Merchant-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "t.body">. */
export function verifyMerchant(
  secret: string,
  body: Buffer,
  header: string | undefined,
  now = Date.now(),
) {
  const parts = Object.fromEntries(
    (header ?? '').split(',').map((p) => p.split('=') as [string, string]),
  )
  const t = Number(parts.t)
  // The spec recommends rejecting signatures more than 300 seconds old.
  if (!parts.v1 || !Number.isInteger(t) || Math.abs(now / 1000 - t) > 300) return false
  return same(parts.v1, hmac('sha256', secret, parts.t + '.' + body.toString('utf8')).digest('hex'))
}

export async function merchantHook(
  db: DB,
  merchant: string,
  body: Buffer,
  signature: string | undefined,
) {
  const m = await db.first('select id,webhook from merchants where id=$1', [merchant])
  if (!m || !verifyMerchant(unseal(m.webhook, 'merchant-hook:' + m.id), body, signature))
    return null
  const event = JSON.parse(body.toString('utf8')) as {
    type?: string
    data?: { id?: string; status?: string; fulfillments?: unknown[] }
  }
  if (!event.data?.id || !event.data.status) return { handled: false }
  return db.tx(async (tx) => {
    const o = await tx.first(
      'select id,rink,state from orders where merchant=$1 and external=$2 for update',
      [merchant, event.data!.id],
    )
    if (!o) return { handled: false }
    const { status, fulfillments } = event.data!
    await tx.all(
      `update orders set state=$2,tracking=coalesce($3::jsonb,tracking),
         events=events||jsonb_build_array($4::jsonb),updated=clock_timestamp() where id=$1`,
      [
        o.id,
        status,
        fulfillments ? JSON.stringify(fulfillments) : null,
        { at: new Date().toISOString(), type: event.type, state: status },
      ],
    )
    tx.emit('order.changed', {}, { order: o.id, state: status })
    const runs =
      status !== o.state
        ? await signalEvent(
            tx,
            'order',
            o.id + ':' + status,
            JSON.stringify({ order: o.id, state: status, tracking: fulfillments }),
          )
        : []
    return { handled: true, state: status, runs }
  })
}
