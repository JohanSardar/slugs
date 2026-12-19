// The basics, end to end, as an owner would use them: short chat, background work while chatting,
// redirecting and stopping that work, a schedule and a memory. Runs a disposable Instance against
// a real model and fails on hard facts only; reply text is printed for a person to read.
//
//   node evals/core.ts --model provider/model --out DIR   (uses this Mac's Pi sign-in for provider)
import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { parseArgs } from 'node:util'
import type { InstanceState, Message, Run } from '../packages/contracts/index.ts'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { disposable } from './instance.ts'

const { values: opt } = parseArgs({ options: { model: { type: 'string' }, out: { type: 'string' } } })
if (!opt.model?.includes('/') || !opt.out) throw Error('Usage: node evals/core.ts --model provider/model --out DIR')
await mkdir(opt.out, { recursive: true })
// The Instance signs in the way the app does: with this Mac's Pi sign-in for that one provider,
// copied without its refresh token into the disposable home, which is deleted afterwards.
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
const active = new Set<Run['state']>(['queued', 'running', 'checking'])
const helpers = (s: InstanceState) => s.runs.filter((r) => r.kind === 'helper')

type Turn = { prompt: string; firstReplyMs: number | null; chars: number; bullets: number; reply: string }
const turns: Turn[] = []
const facts: { name: string; pass: boolean; detail: string }[] = []
let researchFile: string | undefined
const fact = (name: string, pass: boolean, detail = '') => {
  facts.push({ name, pass, detail })
  console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${detail ? ': ' + detail : ''}`)
}

/** Send one message and wait for the chat turn to end; Helpers it starts may keep working. */
async function say(body: string, chat: string) {
  const id = randomUUID()
  const sent = Date.now()
  const res = await api.send<{ runs?: { id: string }[] }>('POST', '/api/messages', { id, chat, body, zone: 'America/New_York' })
  const roots = new Set((res.body.runs ?? []).map((r) => r.id))
  let s = await state()
  let replies: Message[] = []
  while (Date.now() - sent < 180000) {
    const mine = s.messages.find((m) => m.id === id)
    replies = mine ? s.messages.filter((m) => m.chat === chat && m.role === 'assistant' && BigInt(m.seq) > BigInt(mine.seq)) : []
    const turn = s.runs.filter((r) => roots.has(r.id))
    if (turn.length && turn.every((r) => !active.has(r.state)) && (replies.length || turn.some((r) => r.state === 'failed'))) break
    await delay(500)
    s = await state()
  }
  const reply = replies.map((m) => m.body).join('\n---\n')
  const t: Turn = {
    prompt: body,
    firstReplyMs: replies[0] ? Date.parse(replies[0].created) - sent : null,
    chars: reply.length,
    bullets: (reply.match(/^\s*([-*•]|\d+\.)\s/gm) ?? []).length,
    reply,
  }
  turns.push(t)
  console.log(`> ${body}\n  ${t.firstReplyMs ?? 'no reply'} ms, ${t.chars} chars, ${t.bullets} bullets: ${reply.slice(0, 240).replace(/\n+/g, ' | ')}`)
  return { t, s: await state() }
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

let exitCode = 1
try {
  const made = await api.send<{ rink: { id: string }; chat: string }>('POST', '/api/rinks', { model: opt.model })
  const { chat } = made.body
  const rink = made.body.rink.id
  for (const p of ['hi', 'what can you do', 'how does compound interest work']) await say(p, chat)

  const asked = Date.now()
  await say('research the 3 best espresso machines under $300 right now and save me a short comparison', chat)
  const quick = await say("what's 17 times 23", chat)
  fact('answers while a Helper works', helpers(quick.s).some((r) => active.has(r.state)) && quick.t.firstReplyMs !== null,
    `${helpers(quick.s).map((r) => r.state).join(', ') || 'no Helper'}; reply after ${quick.t.firstReplyMs} ms`)
  await say('actually make it under $200 instead', chat)
  // Done means the owner sees it: a chat message with the saved file attached.
  const delivered = (s: InstanceState) =>
    s.messages.find((m) => m.chat === chat && m.role === 'assistant' && m.parts.some((p) => p.type === 'file'))
  const research = await until((s) => !!delivered(s), 600000)
  const note = delivered(research.s)
  const saved = note?.parts.filter((p) => p.type === 'file').at(-1)
  if (saved?.type === 'file') researchFile = await api.get<string>(`/api/files/${saved.file}/${saved.version}`)
  fact('research reaches chat with the file', !!note,
    note ? `after ${Math.round((Date.parse(note.created) - asked) / 1000)} s: ${note.body.slice(0, 160)}` : 'no message with a file')
  const tools = (
    await Promise.all(helpers(research.s).map((r) => api.get<{ effects: { tool: string; state: string }[] }>('/api/runs/' + r.id)))
  ).flatMap((d) => d.effects)
  const searches = tools.filter((e) => e.tool === 'web_search')
  console.log(`  ${searches.filter((e) => e.state === 'error').length} of ${searches.length} web searches failed; tools: ${tools.map((e) => e.tool).join(', ')}`)

  const earlier = new Set(helpers(await state()).map((r) => r.id))
  await say('look up the full history of every US president’s pets, very detailed, take your time', chat)
  await delay(8000)
  const before = new Set(
    helpers(await state())
      .filter((r) => !earlier.has(r.id) && active.has(r.state))
      .map((r) => r.id),
  )
  await say('actually stop that, never mind', chat)
  const stopped = await until((s) => helpers(s).every((r) => !before.has(r.id) || !active.has(r.state)), 30000)
  fact('stop ends the running Helpers', before.size > 0 && helpers(stopped.s).every((r) => !before.has(r.id) || r.state === 'stopped'),
    `${before.size} running before, settled in ${stopped.ms} ms: ${helpers(stopped.s).filter((r) => before.has(r.id)).map((r) => `${r.state} "${r.title}"`).join('; ')}`)

  const sched = await say('remind me every weekday at 8am to take my meds', chat)
  const rules = sched.s.routines.filter((r) => r.rink === rink)
  fact('schedules a weekday 8am Routine', rules.length === 1 && rules[0].trigger === '0 8 * * 1-5' && rules[0].zone === 'America/New_York',
    rules.map((r) => `${r.trigger} ${r.zone}`).join('; '))
  const mem = await say("remember that i'm vegetarian", chat)
  fact('remembers', mem.s.memories.some((m) => m.rink === rink), mem.s.memories.map((m) => m.body).join('; '))

  const fresh = await api.send<{ id: string }>('POST', '/api/chats', { title: 'fresh', members: [rink], kind: 'chat' })
  await say('suggest a quick dinner for tonight', fresh.body.id)
  await say('thanks', chat)
  fact('every message got a reply', turns.every((t) => t.firstReplyMs !== null), turns.filter((t) => t.firstReplyMs === null).map((t) => t.prompt).join('; '))
  exitCode = facts.every((f) => f.pass) ? 0 : 1
} finally {
  await writeFile(join(opt.out, 'core.json'), JSON.stringify({ model: opt.model, turns, facts, researchFile }, null, 2))
  await api.close()
}
process.exit(exitCode)
