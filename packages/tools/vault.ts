// Owner-held credentials. Values are sealed with AES-256-GCM (packages/access) and
// bound to their item and field. A value may instead be an op:// reference, read
// from 1Password at the moment of use. Rinks see names, field names and labels,
// never values. The only use is typing a value into a Computer after the owner
// approves that exact fill, and the receipt says only that it was typed.
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { z } from 'zod'
import { resolveSecret, seal } from '../access/index.ts'
import { id, NotSent, Problem, type DB, type Query } from '../db/index.ts'
import { operate } from '../computers/service.ts'
import type { Job } from '../agent/work.ts'
import type { Output } from '../agent/effects.ts'
import type { CapabilityAction } from './capabilities.ts'

const name = z.string().trim().min(1).max(200)
export const item = z.strictObject({
  name,
  kind: z.enum(['login', 'card', 'note']),
  fields: z.record(name, z.string().min(1)).refine((f) => Object.keys(f).length > 0),
  label: z.string().trim().max(200).optional(),
  grants: z.array(z.string()).optional(),
})
const context = (item: string, field: string) => 'vault:' + item + ':' + field

export type VaultItem = {
  id: string
  name: string
  kind: 'login' | 'card' | 'note'
  label: string | null
  fields: string[]
  grants: string[]
  version: number
}
const columns = `id,name,kind,label,array(select jsonb_object_keys(fields) order by 1) fields,grants,version`

export async function saveItem(db: DB, input: z.input<typeof item>, key: string = id()) {
  const v = item.parse(input)
  const sealed = Object.fromEntries(
    Object.entries(v.fields).map(([field, value]) => [field, seal(value, context(key, field))]),
  )
  return db.tx(async (tx) => {
    const row = await tx.one<VaultItem>(
      `insert into vault_items(id,name,kind,fields,label,grants) values($1,$2,$3,$4,$5,$6)
       on conflict(id) do update set name=excluded.name,kind=excluded.kind,fields=excluded.fields,
         label=excluded.label,grants=excluded.grants,version=vault_items.version+1
       returning ${columns}`,
      [key, v.name, v.kind, sealed, v.label ?? null, v.grants ?? []],
    )
    tx.emit('vault.changed', {}, { item: key })
    return row
  })
}

export async function grantItem(db: DB, key: string, grants: string[]) {
  return db.tx(async (tx) => {
    const row = await tx.first<VaultItem>(
      `update vault_items set grants=$2,version=version+1 where id=$1 returning ${columns}`,
      [key, [...new Set(grants)]],
    )
    if (!row) throw new Problem('Vault item not found.', 404)
    tx.emit('vault.changed', {}, { item: key })
    return row
  })
}

export async function deleteItem(db: DB, key: string) {
  await db.tx(async (tx) => {
    await tx.all('delete from vault_items where id=$1', [key])
    tx.emit('vault.changed', {}, { item: key })
  })
}

export const listItems = (db: Query, rink?: string) =>
  db.all<VaultItem>(
    `select ${columns} from vault_items where $1::text is null or $1=any(grants) order by name`,
    [rink ?? null],
  )

/** For adapters that hand a value to a provider (payment tokens). Never return it to a Rink. */
export async function useField(db: Query, key: string, field: string, rink: string) {
  const row = await db.first<{ value: string | null }>(
    'select fields->>$2 as value from vault_items where id=$1 and $3=any(grants)',
    [key, field, rink],
  )
  if (!row?.value) throw new NotSent('That vault field is not available to this Rink.', 404)
  return resolveSecret(row.value, context(key, field))
}

// 1Password: list items and the references of their fields, never the values.
// The owner then saves an item whose fields are those op:// references.
const op = async (args: string[]) => {
  const token = process.env.OP_SERVICE_ACCOUNT_TOKEN
  if (!token?.trim())
    throw new NotSent('Configure a 1Password service account (OP_SERVICE_ACCOUNT_TOKEN).', 503)
  try {
    const run = promisify(execFile)('op', args, {
      env: {
        PATH: process.env.PATH,
        OP_SERVICE_ACCOUNT_TOKEN: token,
        OP_BIOMETRIC_UNLOCK_ENABLED: 'false',
      },
      maxBuffer: Infinity,
    })
    run.child.stdin?.end()
    return JSON.parse((await run).stdout)
  } catch {
    // The CLI's own errors can repeat the item and its values.
    throw new Problem(
      '1Password could not list that. Check the service account’s vault access.',
      502,
    )
  }
}

export async function onePasswordItems(vault?: string) {
  const items: { id: string; title: string; category: string; vault: { name: string } }[] =
    await op(['item', 'list', '--format', 'json', ...(vault ? ['--vault', vault] : [])])
  return items.map((i) => ({
    id: i.id,
    title: i.title,
    category: i.category,
    vault: i.vault?.name,
  }))
}

export async function onePasswordFields(itemId: string) {
  const item: {
    title: string
    fields?: { id: string; label?: string; type?: string; reference?: string }[]
  } = await op(['item', 'get', itemId, '--format', 'json'])
  return {
    title: item.title,
    fields: (item.fields ?? [])
      .filter((f) => f.reference?.startsWith('op://'))
      .map((f) => ({ label: f.label || f.id, type: f.type, reference: f.reference! })),
  }
}

export const fillArgs = z.object({
  op: z.literal('fill'),
  item: z.string().describe('A vault[].id from context.'),
  field: z.string().describe('One of that item’s fields, such as password.'),
  computer: z.string().describe('The Computer whose focused field receives the value.'),
  target: z
    .string()
    .min(1)
    .describe('What is focused now, as you see it, such as “Password field on github.com/login”.'),
})

export async function prepareFill(
  tx: Query,
  j: Job,
  v: z.output<typeof fillArgs>,
): Promise<CapabilityAction> {
  const row = await tx.first<{ name: string; version: number; has: boolean }>(
    'select name,version,fields ? $3 has from vault_items where id=$1 and $2=any(grants)',
    [v.item, j.rink, v.field],
  )
  if (!row) throw new NotSent('No vault item with that id is shared with this Rink.', 404)
  if (!row.has) throw new NotSent(row.name + ' has no field named ' + v.field + '.', 404)
  const computer = await tx.first<{ name: string; grant: string | null }>(
    `select name,access_grants->>$2 as grant from computers where id=$1 and (owner=$2 or $2=any(members))`,
    [v.computer, j.rink],
  )
  if (!computer) throw new NotSent('No Computer with that id grants this Rink access.', 404)
  return {
    target: 'capability',
    kind: 'vault',
    account: v.item,
    label: row.name,
    tool: 'fill',
    version: row.version,
    args: { ...v, grant: computer.grant ?? undefined },
    preview:
      'Type the ' +
      v.field +
      ' from “' +
      row.name +
      '” into Computer “' +
      computer.name +
      '”? The Rink says the focused field is: ' +
      v.target +
      '. The value is never shown to the Rink.',
  }
}

export async function fillCall(
  db: DB,
  j: Job,
  a: CapabilityAction,
  signal: AbortSignal | undefined,
  approved: boolean,
): Promise<Output> {
  // The approval preview is the only gate for a secret. Never type one unreviewed.
  if (!approved) throw new NotSent('A vault fill needs the owner’s approval first.', 403)
  const v = fillArgs.extend({ grant: z.string().optional() }).parse(a.args)
  const row = await db.first<{ value: string | null; version: number }>(
    'select fields->>$2 as value,version from vault_items where id=$1 and $3=any(grants)',
    [v.item, v.field, j.rink],
  )
  if (!row?.value || row.version !== a.version)
    throw new NotSent(
      a.label + ' changed or is no longer shared since the approval. Nothing was typed.',
      409,
    )
  const value = await resolveSecret(row.value, context(v.item, v.field))
  await operate(
    db,
    v.computer,
    {
      rink: j.rink,
      run: j.id,
      generation: j.generation,
      revision: j.revision,
      approved: true,
      grant: v.grant,
    },
    { op: 'type', text: value },
    signal,
  )
  return { value: { typed: true, item: a.label, field: v.field } }
}
