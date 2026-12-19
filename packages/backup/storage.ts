import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  paginateListObjectsV2,
  PutObjectCommand,
  S3Client,
  UploadPartCommand,
} from '@aws-sdk/client-s3'
import { createHash } from 'node:crypto'
import {
  createReadStream,
  createWriteStream,
  lstatSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  unlinkSync,
} from 'node:fs'
import { devNull, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { z } from 'zod'
import { home } from '../db/index.ts'
import {
  backup,
  BackupError,
  check,
  newPath,
  outside,
  privateFile,
  publishArchive,
  safeName,
} from './index.ts'
import { capture, inspect } from './snapshot.ts'

const text = z.string().min(1)
const storage = z.strictObject({
  endpoint: text,
  region: text,
  bucket: text,
  prefix: z.string().optional(),
  credentials: z.strictObject({
    accessKeyId: text,
    secretAccessKey: text,
    sessionToken: text.optional(),
  }),
  forcePathStyle: z.boolean().optional(),
})
const schema = z.strictObject({
  keyFile: text,
  directory: text.optional(),
  s3: storage.optional(),
  schedule: z
    .strictObject({
      series: text,
      cron: text,
      timeZone: text,
      keepLast: z.number().int().positive().optional(),
    })
    .optional(),
})
export type Config = z.infer<typeof schema>

export function configuration(path: string): Config {
  const message =
    'Use a private backup configuration with keyFile and either directory or s3. See docs/backup.md.'
  if (lstatSync(home, { throwIfNoEntry: false })) outside(home, path)
  const json = privateFile(path, (fd) => readFileSync(fd, 'utf8'))
  try {
    const config = schema.parse(JSON.parse(json))
    const base = dirname(realpathSync.native(path))
    config.keyFile = resolve(base, config.keyFile)
    check(!!config.directory !== !!config.s3, message)
    if (config.directory) config.directory = realpathSync.native(resolve(base, config.directory))
    if (config.s3) {
      const { endpoint, bucket, prefix } = config.s3
      const url = new URL(endpoint)
      check(
        !url.username &&
          !url.password &&
          !url.hash &&
          !url.search &&
          (url.protocol === 'https:' ||
            (url.protocol === 'http:' &&
              ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname))),
        'Use HTTPS for S3, or HTTP on loopback for local storage.',
      )
      check(safeName(bucket, message).length === 1, message)
      if (prefix) safeName(prefix.replace(/\/$/, ''), message)
    }
    return config
  } catch (error) {
    if (error instanceof BackupError) throw error
    throw new BackupError(message)
  }
}

// Even with explicit keys, SDK settings providers open the shared credential
// file. Isolate this process from host profiles and instance metadata.
export function isolate() {
  process.env.AWS_CONFIG_FILE = devNull
  process.env.AWS_SHARED_CREDENTIALS_FILE = devNull
  process.env.AWS_EC2_METADATA_DISABLED = 'true'
}

// Never echo paths, credential material or provider diagnostics.
export function explain(error: unknown) {
  if (error instanceof BackupError) return error.message
  const code = (error as { code?: unknown })?.code
  const status = (error as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode
  if (status === 412 || code === 'EEXIST')
    return 'The destination already exists or changed during transfer.'
  if (typeof status === 'number')
    return `S3 returned HTTP ${status}. Check the destination and credentials.`
  return 'Backup operation failed. Check paths, permissions, free space, database, archive and key.'
}

async function checksum(path: string) {
  const hash = createHash('sha256')
  for await (const bytes of createReadStream(path)) hash.update(bytes)
  return hash.digest('hex')
}

async function upload(
  client: S3Client,
  target: { Bucket: string; Key: string },
  path: string,
  signal: AbortSignal,
) {
  const size = lstatSync(path).size
  const options = { abortSignal: signal }
  // S3 requires 5 MiB per non-final part and permits at most 10,000 parts.
  const partSize = Math.max(5 * 1024 * 1024, Math.ceil(size / 10000))
  if (size <= partSize) {
    await client.send(
      new PutObjectCommand({ ...target, IfNoneMatch: '*', Body: readFileSync(path) }),
      options,
    )
    return
  }
  const { UploadId } = await client.send(new CreateMultipartUploadCommand(target), options)
  check(UploadId, 'The S3 destination did not start a multipart transfer.')
  const transfer = { ...target, UploadId }
  try {
    const Parts: { PartNumber: number; ETag: string }[] = []
    for (let start = 0; start < size; start += partSize) {
      const PartNumber = Parts.length + 1
      const end = Math.min(size, start + partSize) - 1
      const Body = createReadStream(path, { start, end })
      try {
        const { ETag } = await client.send(
          new UploadPartCommand({ ...transfer, PartNumber, Body, ContentLength: end - start + 1 }),
          options,
        )
        check(ETag, 'An S3 part was not acknowledged.')
        Parts.push({ PartNumber, ETag })
      } finally {
        Body.destroy()
      }
    }
    await client.send(
      new CompleteMultipartUploadCommand({
        ...transfer,
        IfNoneMatch: '*',
        MultipartUpload: { Parts },
      }),
      options,
    )
  } catch (error) {
    await client.send(new AbortMultipartUploadCommand(transfer)).catch(() => {
      throw new BackupError(
        'S3 transfer interrupted. Check the bucket for an incomplete multipart upload.',
      )
    })
    throw error
  }
}

export function destination(config: Config, signal: AbortSignal) {
  const { directory, s3, keyFile: key } = config
  const client =
    s3 &&
    new S3Client({
      endpoint: s3.endpoint,
      region: s3.region,
      credentials: { ...s3.credentials },
      forcePathStyle: s3.forcePathStyle ?? true,
      requestChecksumCalculation: 'WHEN_REQUIRED',
    })
  const prefix = s3?.prefix ? s3.prefix.replace(/\/$/, '') + '/' : ''
  const target = (name: string) => ({ Bucket: s3!.bucket, Key: prefix + name })
  function local(name: string) {
    const message = 'Choose a single archive name within the configured destination.'
    if (directory || s3)
      check(safeName(name, message).length === 1 && !name.includes('\\'), message)
    return directory ? join(directory, name) : resolve(name)
  }
  async function read<T>(
    name: string,
    work: (path: string, remove: () => Promise<void>) => Promise<T>,
  ) {
    const path = local(name)
    if (!client) {
      const before = lstatSync(path, { bigint: true })
      return work(path, async () => {
        const now = lstatSync(path, { bigint: true })
        check(
          now.isFile() &&
            now.ino === before.ino &&
            now.dev === before.dev &&
            now.ctimeNs === before.ctimeNs,
          'An archive changed during retention. No replacement was deleted.',
        )
        unlinkSync(path)
      })
    }
    const stage = mkdtempSync(join(tmpdir(), '.rinkie-download-'))
    const temp = join(stage, 'archive')
    try {
      const { Body, ETag } = await client.send(new GetObjectCommand(target(name)), {
        abortSignal: signal,
      })
      check(Body, 'No archive data returned by S3.')
      await pipeline(
        Body as NodeJS.ReadableStream,
        createWriteStream(temp, { flags: 'wx', mode: 0o600 }),
        { signal },
      )
      return await work(temp, async () => {
        check(ETag, 'Conditional deletion needs an S3 entity tag.')
        await client.send(new DeleteObjectCommand({ ...target(name), IfMatch: ETag }), {
          abortSignal: signal,
        })
      })
    } finally {
      rmSync(stage, { recursive: true, force: true })
    }
  }
  // Names with the storage's own modification time and size, sorted by name.
  async function entries() {
    const items: { name: string; modified?: string; size?: number }[] = []
    if (client) {
      for await (const page of paginateListObjectsV2(
        { client },
        { Bucket: s3!.bucket, Prefix: prefix, Delimiter: '/' },
        { abortSignal: signal },
      )) {
        for (const { Key, LastModified, Size } of page.Contents ?? [])
          if (Key?.startsWith(prefix) && Key.length > prefix.length)
            items.push({
              name: Key.slice(prefix.length),
              modified: LastModified?.toISOString(),
              size: Size,
            })
      }
    } else {
      check(directory, 'Use --config to list a backup destination.')
      for (const item of readdirSync(directory, { withFileTypes: true }))
        if (item.isFile()) {
          const info = lstatSync(join(directory, item.name), { throwIfNoEntry: false })
          items.push({ name: item.name, modified: info?.mtime.toISOString(), size: info?.size })
        }
    }
    return items.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  }
  async function list() {
    return (await entries()).map((e) => e.name)
  }
  async function create(
    name: string,
    live: boolean,
    request?: Parameters<typeof capture>[2],
    automatic = false,
  ) {
    const path = local(name)
    const physical = !live && !request
    if (physical) {
      check(!process.env.DATABASE_URL, 'Use --live for a running or external PostgreSQL database.')
      if (!client) return { kind: 'physical', files: backup(home, path, key) }
    }
    const parent = client ? tmpdir() : dirname(path)
    outside(home, parent, key)
    if (!client) newPath(path)
    const stage = mkdtempSync(join(parent, '.rinkie-backup-'))
    const temp = join(stage, 'archive')
    try {
      if (!physical) await capture(temp, key, request, automatic ? name : undefined, signal)
      const report = physical
        ? { kind: 'physical', files: backup(home, temp, key) }
        : await inspect(temp, key)
      signal.throwIfAborted()
      if (client) {
        const expected = await checksum(temp)
        await upload(client, target(name), temp, signal)
        await read(name, async (stored) =>
          check(
            (await checksum(stored)) === expected,
            'The stored S3 object differs from the verified archive. Check the destination.',
          ),
        )
      } else publishArchive(temp, path)
      return report
    } finally {
      rmSync(stage, { recursive: true, force: true })
    }
  }
  return { create, read, list, entries, close: () => client?.destroy() }
}
