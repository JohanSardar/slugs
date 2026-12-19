// Basics core.ts does not cover: a Library file, a group chat, steering a Helper,
// and a one-time Routine. Same style as core.ts: a throwaway Instance, a real model,
// and hard facts from the records. Reply text is printed for a person to read.
//
//   node evals/more.ts --model provider/model --out DIR
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { parseArgs } from 'node:util'
import type { InstanceState, Message, Ref, Rink, Run } from '../packages/contracts/index.ts'
import { disposable } from './instance.ts'

const { values: opt } = parseArgs({ options: { model: { type: 'string' }, out: { type: 'string' } } })
if (!opt.model?.includes('/') || !opt.out) throw Error('Usage: node evals/more.ts --model provider/model --out DIR')
await mkdir(opt.out, { recursive: true })
const provider = opt.model.split('/')[0]
const signIn = JSON.parse(await readFile(join(homedir(), '.pi/agent/auth.json'), 'utf8'))[provider]
if (!signIn) throw Error(`No Pi sign-in for ${provider} on this Mac.`)
for (const name of ['RINKIE_LOCAL_BASE_URL', 'RINKIE_LOCAL_MODEL', 'RINKIE_LOCAL_API_KEY']) delete process.env[name]
const { client: api } = await disposable({
  log: join(opt.out, 'instance.log'),
  keep: false,
  startupMs: 240000,
  env: { RINKIE_USE_PI: '1' },
  files: { '.pi/agent/auth.json': JSON.stringify({ [provider]: { ...signIn, refresh: '' } }) },
})
const state = () => api.get<InstanceState>('/api/state')
const active = new Set<Run['state']>(['queued', 'running'])
const helpers = (s: InstanceState) => s.runs.filter((r) => r.kind === 'helper')
type Effect = { tool: string; state: string; args?: { file?: string; version?: number; action?: string; run?: string } }
type Detail = { run: { id: string; revision: number; state: string }; effects: Effect[]; changes: { instruction: string }[] }

const turns: { prompt: string; firstReplyMs: number | null; reply: string }[] = []
const facts: { name: string; pass: boolean; detail: string }[] = []
const skipped: { name: string; reason: string }[] = []
const fact = (name: string, pass: boolean, detail = '') => {
  facts.push({ name, pass, detail })
  console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${detail ? ': ' + detail : ''}`)
}
const skip = (name: string, reason: string) => {
  skipped.push({ name, reason })
  console.log(`SKIP ${name}: ${reason}`)
}

async function say(
  body: string,
  chat: string,
  extra: { parts?: Message['parts']; targets?: string[] } = {},
  expected = extra.targets?.length ?? 1,
) {
  const id = randomUUID()
  const sent = Date.now()
  await api.send('POST', '/api/messages', {
    id,
    chat,
    body,
    zone: 'America/New_York',
    ...extra,
  })
  let s = await state()
  let replies: Message[] = []
  while (Date.now() - sent < 180000) {
    const mine = s.messages.find((m) => m.id === id)
    replies = mine ? s.messages.filter((m) => m.chat === chat && m.role === 'assistant' && BigInt(m.seq) > BigInt(mine.seq)) : []
    const chatTurns = s.runs.filter((r) => r.chat === chat && r.kind === 'chat' && r.origin === id)
    if (
      chatTurns.length >= expected &&
      chatTurns.every((r) => !active.has(r.state)) &&
      (replies.length >= expected || chatTurns.some((r) => r.state === 'failed'))
    )
      break
    await delay(500)
    s = await state()
  }
  const reply = replies.map((m) => m.body).join('\n---\n')
  turns.push({ prompt: body, firstReplyMs: replies[0] ? Date.parse(replies[0].created) - sent : null, reply })
  console.log(`> ${body}\n  ${replies[0] ? Date.parse(replies[0].created) - sent : 'no reply'} ms: ${reply.slice(0, 240).replace(/\n+/g, ' | ')}`)
  return { id, sent, replies, s: await state() }
}
async function until(test: (s: InstanceState) => boolean, ms: number) {
  const start = Date.now()
  let s = await state()
  while (!test(s) && Date.now() - start < ms) {
    await delay(2000)
    s = await state()
  }
  return { s, ms: Date.now() - start }
}
async function details(runs: Run[]) {
  return Promise.all(runs.map((r) => api.get<Detail>('/api/runs/' + r.id)))
}

let exitCode = 1
try {
  const made = await api.send<{ rink: Rink; chat: string }>('POST', '/api/rinks', { model: opt.model })
  const rink = made.body.rink
  const chat = made.body.chat
  const start = await state()
  const computer = start.computers.find((c) => c.owner === rink.id && c.location !== 'unconfigured')
  if (!computer)
    skip(
      'uses its own computer',
      'a throwaway Instance has no configured Computer, Docker is not running here, and E2B or Daytona need an account this Instance does not have',
    )

  const token = 'library-token-' + randomUUID().slice(0, 8)
  const uploaded = await api.upload<Ref>(
    `/api/files?${new URLSearchParams({ rink: rink.id, chat, name: 'secret-note.txt' })}`,
    new TextEncoder().encode(`The secret token is ${token}.\n`),
    'text/plain',
  )
  if (uploaded.status !== 200) throw Error(`Upload failed: ${JSON.stringify(uploaded.body)}`)
  const file = uploaded.body
  const asked = await say('what is written in the attached file?', chat, {
    parts: [{ type: 'file', file: file.file, version: file.version, label: 'secret-note.txt' }],
  })
  const reads = (await details(asked.s.runs.filter((r) => r.chat === chat))).flatMap((d) => d.effects)
  fact(
    'reads an uploaded Library file',
    asked.s.files.some((f) => f.file === file.file) &&
      reads.some((e) => e.tool === 'read_file' && e.state === 'done' && e.args?.file === file.file),
    reads.filter((e) => e.tool === 'read_file').map((e) => `${e.state} ${e.args?.file}`).join('; ') || 'no read_file effect',
  )

  const other = await api.send<{ rink: Rink; chat: string }>('POST', '/api/rinks', { model: opt.model, name: 'Nova' })
  if (other.body.rink.name !== 'Nova') {
    const renamed = await api.send<{ rink: Rink }>('PATCH', '/api/rinks/' + other.body.rink.id, {
      revision: other.body.rink.revision,
      name: 'Nova',
    })
    if (renamed.status !== 200) throw Error(`Rename failed: ${JSON.stringify(renamed.body)}`)
  }
  const group = await api.send<{ id: string }>('POST', '/api/chats', {
    title: 'pair',
    members: [rink.id, other.body.rink.id],
    kind: 'group',
  })
  const addressed = await say(`@${rink.name} @Nova each reply once`, group.body.id, {
    targets: [rink.id, other.body.rink.id],
    parts: [
      { type: 'mention', rink: rink.id, at: 0, label: rink.name },
      { type: 'mention', rink: other.body.rink.id, at: rink.name.length + 2, label: 'Nova' },
    ],
  })
  const speakers = new Set(addressed.replies.map((m) => m.rink).filter(Boolean))
  fact(
    'group chat gets one reply per addressed Rink',
    speakers.has(rink.id) && speakers.has(other.body.rink.id) && speakers.size === 2,
    [...speakers].join(', ') || 'no replies',
  )

  const earlier = new Set(helpers(await state()).map((r) => r.id))
  await say('look up the full history of the metric system, very detailed, take your time', chat)
  const running = await until(
    (s) => helpers(s).some((r) => !earlier.has(r.id) && active.has(r.state)),
    60000,
  )
  const live = helpers(running.s).filter((r) => !earlier.has(r.id) && active.has(r.state))
  await say('actually only cover how the metre was defined in 1790s France', chat)
  const steered = await until((s) => {
    const now = helpers(s).filter((r) => live.some((h) => h.id === r.id))
    return now.some((r) => r.revision > 1) || now.every((r) => !active.has(r.state))
  }, 60000)
  const after = await details(helpers(steered.s).filter((r) => live.some((h) => h.id === r.id)))
  const redirected = after.some((d) => d.run.revision > 1 || d.changes.length > 0)
  fact(
    'follow-up steers the running Helper',
    live.length > 0 && redirected,
    live.length
      ? after.map((d) => `${d.run.id} rev ${d.run.revision} ${d.run.state}`).join('; ')
      : 'no Helper was running',
  )

  const sent = Date.now()
  const once = await say('remind me in 2 minutes to stretch', chat)
  const rules = once.s.routines.filter((r) => r.rink === rink.id && r.trigger.startsWith('once:'))
  const next = rules[0]?.next_at ? Date.parse(rules[0].next_at) - sent : NaN
  fact(
    'schedules a one-time stretch reminder',
    rules.length === 1 && Number.isFinite(next) && next >= 30000 && next <= 5 * 60_000,
    rules.map((r) => `${r.trigger} next ${r.next_at} zone ${r.zone}`).join('; ') || 'no once: Routine',
  )

  fact('every message got a reply', turns.every((t) => t.firstReplyMs !== null), turns.filter((t) => t.firstReplyMs === null).map((t) => t.prompt).join('; '))
  exitCode = facts.every((f) => f.pass) ? 0 : 1
} finally {
  await writeFile(join(opt.out, 'more.json'), JSON.stringify({ model: opt.model, turns, facts, skipped }, null, 2))
  await api.close()
}
process.exit(exitCode)
