import { execFile } from 'node:child_process'
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { promisify } from 'node:util'
import { type DB, digest, id, localKey, Problem, secret } from '../db/index.ts'

export async function pair(db: DB, name: string): Promise<string> {
  const code = secret()
  await db.all('insert into pairings(digest,name) values($1,$2)', [digest(code), name])
  return code
}

export async function redeem(db: DB, code: string): Promise<{ token: string; device: string }> {
  const token = secret()
  // Only the request that consumes the pairing can insert a device. Both changes commit together.
  const device = await db.first<{ id: string }>(
    `with claimed as (delete from pairings where digest=$1 returning name)
     insert into devices(id,name,digest) select $2,name,$3 from claimed returning id`,
    [digest(code), id(), digest(token)],
  )
  if (!device) throw new Problem('Invalid or already used pairing code', 401)
  return { token, device: device.id }
}

export async function authenticate(db: DB, token: string): Promise<string> {
  const device = await db.first<{ id: string }>(
    'select id from devices where digest=$1 and revoked is null',
    [digest(token)],
  )
  if (!device) throw new Problem('Device authentication required', 401)
  return device.id
}

export async function revoke(db: DB, device: string): Promise<void> {
  await db.all('update devices set revoked=now() where id=$1 and revoked is null', [device])
}

function vaultKey() {
  const key = process.env.RINKIE_VAULT_KEY ?? localKey('vault.key')
  if (!/^[0-9a-f]{64}$/i.test(key)) throw new Error('Expected a 32-byte hexadecimal vault key')
  return Buffer.from(key, 'hex')
}

export function seal(value: string, context: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', vaultKey(), iv)
  cipher.setAAD(Buffer.from(context))
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64url')
}

export function unseal(value: string, context: string): string {
  return unsealWithKey(value, context, vaultKey())
}

export function unsealWithKey(value: string, context: string, key: Buffer): string {
  const bytes = Buffer.from(value, 'base64url')
  if (bytes.length < 28 || bytes.toString('base64url') !== value)
    throw new Error('Invalid sealed value')
  const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12), {
    authTagLength: 16,
  })
  decipher.setAAD(Buffer.from(context))
  decipher.setAuthTag(bytes.subarray(12, 28))
  return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8')
}

// Only seal references supplied by the owner. The service account defines which vaults are readable.
export async function resolveSecret(text: string, context: string): Promise<string> {
  const value = unseal(text, context)
  if (!value.startsWith('op://')) return value
  const token = process.env.OP_SERVICE_ACCOUNT_TOKEN
  if (!token?.trim())
    throw new Problem('Configure a 1Password service account to read this reference')
  try {
    const read = promisify(execFile)('op', ['read', '--no-newline', value], {
      env: {
        PATH: process.env.PATH,
        OP_SERVICE_ACCOUNT_TOKEN: token,
        OP_BIOMETRIC_UNLOCK_ENABLED: 'false',
      },
      maxBuffer: Infinity,
    })
    read.child.stdin?.end()
    return (await read).stdout
  } catch {
    // CLI failures can include the full command, reference and secret output.
    throw new Problem('Could not read the 1Password reference')
  }
}
