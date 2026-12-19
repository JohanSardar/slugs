import { spawn, execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import { harnessCommand } from '../../packages/harnesses/session.ts'
import { project } from '../../packages/harnesses/result.ts'

/**
 * Drives the installed Ozi CLI against its own server in a throwaway OZI_HOME, through the exact
 * command Rinkie sends to a Computer. Needs `ozi` on PATH. It never touches the owner's Ozi home.
 *
 *   PATH="$HOME/.ozi/bin:$PATH" node evals/checks/ozi.ts
 */
const run = promisify(execFile)
const home = await mkdtemp(join(tmpdir(), 'rinkie-ozi-'))
const env = { ...process.env, OZI_HOME: home }
const results: { name: string; pass: boolean; detail: string }[] = []
const check = (name: string, pass: boolean, detail: string) => {
  results.push({ name, pass, detail })
  console.log(`${pass ? 'PASS' : 'FAIL'} ${name}: ${detail}`)
}
const ozi = async (...args: string[]) =>
  run('ozi', [...args, '--json'], { env }).then(
    (r) => JSON.parse(r.stdout) as Record<string, unknown>,
    (e: { stdout?: string }) => JSON.parse(e.stdout || '{}') as Record<string, unknown>,
  )
type Projection = {
  messages: { role: string; text: string; runId: string }[]
  runs: { id: string; status: string }[]
}
const main = async () => (await ozi('status')).main as Projection

// Rinkie's Computer exec: one `sh -c`, stdout and exit code buffered until exit.
function exec(command: string) {
  const child = spawn('sh', ['-c', command], { env, cwd: home })
  let stdout = ''
  child.stdout.on('data', (d) => (stdout += d))
  const done = new Promise<{ stdout: string; exitCode: number }>((resolve) =>
    child.on('exit', (code) => resolve({ stdout, exitCode: code ?? 1 })),
  )
  return { child, done }
}
async function until<T>(read: () => Promise<T | undefined>, ms = 30_000) {
  const end = Date.now() + ms
  for (;;) {
    const value = await read().catch(() => undefined)
    if (value !== undefined) return value
    if (Date.now() > end) throw Error('Timed out waiting for Ozi')
    await delay(250)
  }
}

const port = await new Promise<number>((resolve) => {
  const s = createServer().listen(0, '127.0.0.1', () => {
    const { port } = s.address() as { port: number }
    s.close(() => resolve(port))
  })
})
const server = spawn(
  'ozi',
  ['serve', '--mode', 'web', '--host', '127.0.0.1', '--port', String(port), '--no-browser'],
  { env, stdio: 'ignore', detached: true },
)
server.on('error', () => {})
try {
  if (!server.pid)
    throw Error('ozi is not on PATH. Run: PATH="$HOME/.ozi/bin:$PATH" node evals/checks/ozi.ts')
  await until(async () =>
    existsSync(join(home, 'userdata', 'server-runtime.json')) && (await main()) ? true : undefined,
  )
  const version = (await run('ozi', ['--version'], { env })).stdout.trim()
  console.log(`Ozi ${version}, isolated home ${home}`)
  const canary = join(home, 'pwned')

  // 1. A new job. Leading options, quotes, newlines and substitutions must arrive as data.
  const prompt = `--help "quoted" 'single'\nsecond line $(touch ${canary}) \`touch ${canary}\``
  const job = exec(harnessCommand('ozi', prompt))
  const sent = await until(async () => {
    const m = (await main()).messages.findLast((m) => m.role === 'user')
    return m?.text === prompt ? m : undefined
  })
  check('prompt arrives verbatim as one message', sent.text === prompt, JSON.stringify(sent.text))
  check('no shell substitution ran', !existsSync(canary), canary)
  const active = (await main()).runs.find((r) => r.id === sent.runId)?.status
  // 2. Stop through Ozi's own control path while the job command is still waiting.
  const stopped = await ozi('stop')
  check(
    'ozi stop accepts the active turn',
    typeof stopped.sequence === 'number',
    JSON.stringify(stopped),
  )
  const first = await job.done
  const out = project(first, 'ozi')
  check(
    'waiting command returns the projection after the turn ends',
    first.exitCode === 0 && out.value.errors?.[0] === 'Ozi run interrupted',
    `run was ${active}; exit ${first.exitCode}; errors ${JSON.stringify(out.value.errors)}`,
  )
  check(
    'an unfinished turn yields no follow-up session',
    out.session === undefined,
    String(out.session),
  )
  check(
    'projection keeps no raw provider data',
    !JSON.stringify(out.value).includes('providerThreadId') && out.value.stdout === '',
    JSON.stringify(out.value),
  )

  // 3. A follow-up with no active turn falls back from steer to a new turn on the same thread.
  const follow = `-n follow-up 'quoted'`
  const again = exec(harnessCommand('ozi', follow, 'ozi-main'))
  const second = await until(async () => {
    const m = (await main()).messages.findLast((m) => m.role === 'user')
    return m?.text === follow ? m : undefined
  })
  check(
    'follow-up arrives verbatim on the same thread',
    second.text === follow,
    JSON.stringify(second.text),
  )
  // While that turn is active, a further follow-up asks Ozi to steer it. Ozi refuses to steer a
  // turn that has not started its provider; the command reports that and queues nothing.
  const steer = 'Use the shorter wording.'
  const steering = await exec(harnessCommand('ozi', steer, 'ozi-main')).done
  const refused = project(steering, 'ozi')
  const after = (await main()).messages.filter((m) => m.role === 'user').map((m) => m.text)
  check(
    'a follow-up during an active turn goes to steer, and a refusal is reported, not queued',
    steering.exitCode === 1 &&
      /cannot be steered/.test(refused.value.errors?.[0] ?? '') &&
      !after.includes(steer),
    JSON.stringify(refused.value.errors),
  )
  await ozi('stop')
  check('follow-up command ends once stopped', (await again.done).exitCode === 0, 'exit 0')

  // 4. The completed shape, built from the real projection above. This is a fixture: no Ozi
  // model turn completed here (see the report).
  const real = JSON.parse((await again.done).stdout.trim().split('\n').at(-1)!) as Projection & {
    turnItems: { type: string; runId: string }[]
  }
  const runId = real.messages.findLast((m) => m.role === 'user')!.runId
  real.runs = real.runs.map((r) => (r.id === runId ? { ...r, status: 'completed' } : r))
  real.messages.push({ role: 'assistant', text: 'Done.', runId })
  real.turnItems.push(
    { type: 'reasoning', runId, text: 'private' } as never,
    { type: 'command_execution', runId, command: 'secret-arg' } as never,
  )
  const done = project({ stdout: JSON.stringify(real) + '\n', exitCode: 0 }, 'ozi')
  check(
    'fixture: completed turn keeps the answer, step kinds and the thread for follow-up',
    done.value.stdout === 'Done.' &&
      done.session === 'ozi-main' &&
      JSON.stringify(done.value.events) ===
        JSON.stringify([{ type: 'command_execution' }, { type: 'text', text: 'Done.' }]),
    JSON.stringify(done),
  )

  // 5. No server: the CLI's own error is the public result and nothing is resumable.
  const empty = await mkdtemp(join(tmpdir(), 'rinkie-ozi-none-'))
  const none = await new Promise<{ stdout: string; exitCode: number }>((resolve) => {
    const c = spawn('sh', ['-c', harnessCommand('ozi', 'hello')], {
      env: { ...env, OZI_HOME: empty },
    })
    let stdout = ''
    c.stdout.on('data', (d) => (stdout += d))
    c.on('exit', (code) => resolve({ stdout, exitCode: code ?? 1 }))
  })
  const failed = project(none, 'ozi')
  check(
    'no running server reports the CLI error',
    none.exitCode === 1 && /no running server/.test(failed.value.errors?.[0] ?? ''),
    JSON.stringify(failed.value),
  )
  await rm(empty, { recursive: true, force: true })
} finally {
  if (server.pid) process.kill(-server.pid, 'SIGTERM')
  await delay(1000)
  const log = join(home, 'userdata', 'logs')
  if (process.env.KEEP_OZI_HOME)
    console.log('Kept ' + home + (existsSync(log) ? ', logs in ' + log : ''))
  else await rm(home, { recursive: true, force: true })
}
const failed = results.filter((r) => !r.pass)
console.log(`${results.length - failed.length}/${results.length} pass`)
process.exitCode = failed.length ? 1 : 0
