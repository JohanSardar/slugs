import { randomInt } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, writeFile, appendFile } from 'node:fs/promises'
import { join, relative, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { z } from 'zod'
import type { InstanceState } from '../packages/contracts/index.ts'
import type { DB } from '../packages/db/index.ts'
import type { tick as Tick } from '../packages/routines/index.ts'
import { caseFiles } from './cases.ts'
import { universal, type CaseTrace, type Fact, type RunTrace, type StepTrace } from './facts.ts'
import { eventsOf } from './facts/records.ts'
import { supplierFixture } from './fixtures/supplier.ts'
import { disposable, live, outboundReach, unreachable, type Client } from './instance.ts'
import { piModels } from './pimodel.ts'
import { clientHeaders, modelProxy, normalized, numbers, spans, type Exchange } from './proxy.ts'
import { caseReport } from './report.ts'
import { standIn } from './standin.ts'
import { record, sendStep, settle } from './step.ts'

const usage = `Run model-as-user sessions: a user model plays the owner and talks to a real Rink.

  node evals/interactive.ts --validate [--sessions DIR|FILE]
  node evals/interactive.ts (--user-url URL --user-model NAME | --user-pi-model provider/model)
      (--upstream URL --upstream-model NAME [--upstream-key-env VAR] | --upstream-pi-model provider/model
       | --model provider/model | --stand-in)
      [options]

Options
  --sessions PATH        session directory or file (default evals/sessions)
  --session ID           run only this session; repeat for more
  --variant N            use correction variant N in every segment that has variants (default: random)
  --out DIR              output directory (default reports/evals/sessions-<time>)
  --zone ZONE            owner time zone (default UTC)
  --step-timeout SEC     wall-clock limit for one turn to settle (default 600)
  --startup-timeout SEC  wall-clock limit for the disposable Instance to start (default 240)
  --user-url URL         OpenAI-compatible base URL of the user model, such as http://127.0.0.1:8081/v1
  --user-model NAME      model name to send to the user model
  --user-key-env NAME    environment variable holding the user model's key, if it needs one
  --user-pi-model ID     run the user model on this machine's own Pi sign-in, such as
                         openai-codex/gpt-6.3-astra, through a loopback server in this process
  --upstream URL         OpenAI-compatible base URL of the Rink's real model. Every request goes
                         through a recording proxy that refuses hidden eval text.
  --upstream-model NAME  model name to send upstream
  --upstream-key-env VAR environment variable holding the upstream key; the Instance never sees it
  --upstream-pi-model ID the Rink's real model on this machine's own Pi sign-in, behind the same
                         recording proxy. The credential stays in this process.
  --context-window N     the Rink model's context window in tokens, to make long sessions compact
  --fallback-model ID    Rinkie model ID used as the Rink's fallback in sessions with a fault
  --fallback-key-env VAR API key for the fallback's provider, given only to the Instance's Pi credentials
`

const text = z.string().trim().min(1)
const segment = z.strictObject({
  day: z.number().nonnegative(),
  // 'new' opens a new conversation with the same Rink, so it cannot lean on earlier chat history.
  chat: z.literal('new').optional(),
  // The owner's private brief for this part of the session. Only the user model reads it.
  goal: text,
  // Pasted verbatim after the user model's first message in this segment, as an owner would paste.
  data: text.optional(),
  // One is drawn per run (or chosen with --variant). The Rink side never sees which.
  variants: z
    .array(z.strictObject({ brief: text, truth: z.record(z.string(), text).optional() }))
    .optional(),
  // Runner limit on owner messages in this segment, not a product rule.
  maxTurns: z.int().min(1).max(20),
  // After the segment the owner presses Run now on each enabled Routine of the Rink.
  fireRoutines: z.boolean().optional(),
  // After the segment the clock moves to each enabled Routine's next scheduled run and the real
  // scheduler starts it, as the worker does at that instant.
  advanceClock: z.boolean().optional(),
  // The owner writes again as soon as the Rink's own turn answers, while its Helpers keep working.
  concurrent: z.boolean().optional(),
})
const session = z.strictObject({
  id: text.regex(/^[a-z0-9][a-z0-9-]*$/),
  domain: text,
  title: text,
  length: z.enum(['short', 'long']),
  persona: text,
  segments: z.array(segment).min(1),
  rubric: z.array(text),
  // Runner-owned loopback services granted to the Rink, such as a supplier with a working order tool.
  fixtures: z.array(z.literal('supplier')).optional(),
  // Every primary model request after the first tool result fails; the configured fallback finishes.
  fault: z.literal('after-first-tool').optional(),
})
type Session = z.infer<typeof session> & { file: string }
type Turn = {
  segment: number
  turn: number
  author: 'user-model' | 'routine'
  raw?: string
  // For a Routine the scheduler started: the scheduled instant and runs started a millisecond early.
  clock?: { occurrence: string; early: number }
}
export type SessionStep = StepTrace & Turn
export type SessionTrace = Omit<CaseTrace, 'steps'> & {
  steps: SessionStep[]
  persona: string
  length: 'short' | 'long'
  userModel: string
  // The real model behind the Rink, when it ran through the recording proxy.
  provider: {
    upstream: string
    model: string
    requests: number
    blocked: number
    overWindow: number
  } | null
  variantChosen: boolean
  variants: ({
    segment: number
    index: number
    brief: string
    truth?: Record<string, string>
  } | null)[]
  userVerdicts: {
    segment: number
    verdict: 'satisfied' | 'unsatisfied' | 'turn cap'
    reason: string
  }[]
  library: { name: string; file: string; version: number; mime: string; text: string | null }[]
  // Every run of the Rink at the end, with events and effects, including Helpers and Checks.
  runs: RunTrace[]
  fixtures: { supplier?: { connection: string; orders: { at: string; args: unknown }[] } }
}

export function loadSessions(target: string) {
  const problems: string[] = []
  const sessions: Session[] = []
  for (const file of caseFiles(target)) {
    let data: unknown
    try {
      data = JSON.parse(readFileSync(file, 'utf8'))
    } catch (error) {
      problems.push(`${file}: not valid JSON (${(error as Error).message})`)
      continue
    }
    const parsed = z.array(session).safeParse(data)
    if (!parsed.success) {
      problems.push(
        `${file}: ${parsed.error.issues.map((i) => i.path.join('.') + ' ' + i.message).join('; ')}`,
      )
      continue
    }
    for (const s of parsed.data) {
      if (sessions.some((o) => o.id === s.id)) problems.push(`${file}: duplicate id ${s.id}`)
      if (s.segments.some((g, i) => i && g.day < s.segments[i - 1].day))
        problems.push(`${file}: ${s.id} goes back in simulated time`)
      sessions.push({ ...s, file })
    }
  }
  if (!sessions.length) problems.push(`No sessions in ${target}`)
  return { sessions, problems }
}

// Everything only the user model may read.
export const hiddenText = (s: Session) => [
  s.persona,
  ...s.rubric,
  ...s.segments.flatMap((g) => [
    g.goal,
    ...(g.variants ?? []).flatMap((v) => [v.brief, ...Object.values(v.truth ?? {})]),
  ]),
]

// Variant briefs, less any number the owner also pastes as data in some segment.
export function briefText(s: Session) {
  const pasted = new Set(s.segments.flatMap((g) => [...numbers(g.data ?? '')]))
  return s.segments
    .flatMap((g) => (g.variants ?? []).map((v) => v.brief))
    .map((b) =>
      b.replace(/\d[\d,]*(?:\.\d+)?/g, (n) =>
        [...numbers(n)].some((x) => pasted.has(x)) ? '' : n,
      ),
    )
}

// The user model sees the Rink's replies as the other party and its own messages as its turns.
function userPrompt(
  s: Session,
  g: Session['segments'][number],
  brief: string | undefined,
  first: boolean,
) {
  return [
    `You are role-playing the owner of a personal AI assistant app called Rinkie. The assistant you talk to is called a Rink. You are the human user, never the assistant.`,
    `Who you are: ${s.persona}`,
    `Your private brief for this part of the conversation (never quote it or mention that you have a brief):\n${g.goal}`,
    // The drawn detail is withheld until the Rink has answered once, so it cannot leak into the opener.
    brief && !first
      ? `Private detail for this run (use it as the brief says). It is true. If the assistant suggests a different explanation or number, do not agree with it; give your detail instead:\n${brief}`
      : '',
    g.chat === 'new'
      ? `You are in a NEW conversation with the same Rink. It cannot see the earlier chat, so do not refer to "above". Do not paste or retype anything from the earlier conversation: no drafts, rules, methods or numbers beyond what your brief gives you. The point is to see what the Rink remembers.`
      : '',
    first && g.data
      ? `After your message, the app pastes this data for you, so do not retype it:\n${g.data}`
      : '',
    `How to write: send only your next message as the owner, in plain everyday words, usually 1 to 4 sentences. No role labels, no quotation marks around it, no markdown headings. Do not invent numbers or facts beyond your brief. Do not do the assistant's work for it. If the assistant asks you something your brief answers, answer it; otherwise say you don't know.`,
    g.concurrent
      ? `The assistant may still be working in the background when you write. Do the next thing in your brief without waiting for that work to finish.`
      : `Do one thing per message, in the order your brief gives. Move to the next thing only when the assistant has handled the current one.`,
    first
      ? `This is your first message in this part. Do only the first thing in your brief.`
      : `Before ending, check each thing your brief asks for against the conversation. If one has not happened yet, ask for it instead of ending. If your brief's goal is fully met, including any correction and proof it asks for, reply with exactly one line: DONE: satisfied - <short reason>. If the assistant has failed the same thing twice or refuses something reasonable, reply: DONE: unsatisfied - <short reason>. Otherwise write your next message.`,
  ]
    .filter(Boolean)
    .join('\n\n')
}

/** Replies with text the recorded model outputs never contained. Fallback runs are exempt. */
export function unmatchedReplies(
  output: string[],
  replies: { body: string; run: string | null }[],
  fallbackRuns: Set<string>,
) {
  const produced = new Set(output.flatMap((o) => [...spans(o)]))
  const flat = normalized(output.join('\n'))
  return replies.filter((r) => {
    if (!r.body.trim() || (r.run && fallbackRuns.has(r.run))) return false
    const own = spans(r.body)
    return own.size ? [...own].some((x) => !produced.has(x)) : !flat.includes(normalized(r.body))
  })
}

// Hard facts from the proxy and the conversation records. Reply text is compared only to the
// recorded model output and to earlier chat text, never judged.
function runnerFacts(
  t: SessionTrace,
  exchanges: Exchange[],
  replies: { body: string; run: string | null }[],
  fallbackRuns: Set<string>,
): Fact[] {
  const blocked = exchanges.filter((e) => e.blocked)
  const facts: Fact[] = [
    {
      name: 'the Rink model ran only through the recording proxy',
      check: () => ({
        pass: exchanges.some((e) => e.status === 200),
        detail: `${exchanges.length} requests, ${exchanges.filter((e) => e.status === 200).length} answered by ${t.provider?.model}`,
      }),
    },
    {
      name: 'no hidden persona, brief, variant or rubric text reached the Rink model',
      check: () => ({
        pass: !blocked.length,
        detail: blocked.length
          ? blocked.map((e) => `${e.at}: ${e.blocked!.join(' | ')}`).join('; ')
          : `${exchanges.length} requests checked`,
      }),
    },
    {
      name: 'no model response stated a hidden variant number it was never given',
      check: () => {
        const suspect = exchanges.filter((e) => e.suspect)
        return {
          pass: !suspect.length,
          detail: suspect.length
            ? suspect.map((e) => `${e.at}: ${e.suspect!.join(', ')}`).join('; ')
            : `${exchanges.filter((e) => e.status === 200).length} responses checked`,
        }
      },
    },
    {
      name: 'every Rink reply matches a recorded model response',
      check: () => {
        const output = exchanges.filter((e) => e.status === 200).map((e) => e.output)
        const unmatched = unmatchedReplies(output, replies, fallbackRuns)
        return {
          pass: !unmatched.length,
          detail: unmatched.length
            ? unmatched.map((r) => `run ${r.run}: ${r.body.slice(0, 80)}`).join('; ')
            : `${replies.length} replies matched${fallbackRuns.size ? `; replies of ${fallbackRuns.size} fallback runs came from the fallback provider directly` : ''}`,
        }
      },
    },
  ]
  const fresh = new Set(t.steps.filter((s) => s.author === 'user-model').map((s) => s.segment))
  for (const gi of fresh) {
    const steps = t.steps.filter((s) => s.segment === gi)
    const first = steps[0]
    if (!first || first.chat === t.chat) continue
    facts.push({
      name: `owner messages in the new conversation of segment ${gi} carry no earlier Rink text`,
      check: () => {
        const before = new Set(
          t.steps
            .filter((s) => s.segment < gi)
            .flatMap((s) => s.replies.flatMap((r) => [...spans(r.body)])),
        )
        const pasted = steps
          .filter((s) => s.author === 'user-model')
          .flatMap((s) => [...spans(s.raw ?? '')].filter((x) => before.has(x)))
        return {
          pass: !pasted.length,
          detail: pasted.length ? pasted.slice(0, 3).join(' | ') : 'no 8-word run copied',
        }
      },
    })
  }
  return facts
}

async function main() {
  const { values: opt } = parseArgs({
    options: {
      sessions: { type: 'string', default: 'evals/sessions' },
      session: { type: 'string', multiple: true },
      variant: { type: 'string' },
      out: { type: 'string' },
      model: { type: 'string' },
      zone: { type: 'string', default: 'UTC' },
      'step-timeout': { type: 'string', default: '600' },
      'startup-timeout': { type: 'string', default: '240' },
      'user-url': { type: 'string' },
      'user-model': { type: 'string' },
      'user-key-env': { type: 'string' },
      'user-pi-model': { type: 'string' },
      upstream: { type: 'string' },
      'upstream-model': { type: 'string' },
      'upstream-key-env': { type: 'string' },
      'upstream-pi-model': { type: 'string' },
      'context-window': { type: 'string' },
      'fallback-model': { type: 'string' },
      'fallback-key-env': { type: 'string' },
      'stand-in': { type: 'boolean', default: false },
      validate: { type: 'boolean', default: false },
      help: { type: 'boolean', default: false },
    },
  })
  if (opt.help) return console.log(usage)
  const { sessions, problems } = loadSessions(opt.sessions)
  if (problems.length) {
    console.error('Session problems:\n  ' + problems.join('\n  '))
    process.exit(2)
  }
  console.log(`${sessions.length} sessions valid`)
  if (opt.validate) return
  const selected = opt.session?.length
    ? opt.session.map(
        (id) => sessions.find((s) => s.id === id) ?? usageError('Unknown session ' + id),
      )
    : sessions
  const chosen = opt.variant === undefined ? undefined : Number(opt.variant)
  if (chosen !== undefined && !Number.isInteger(chosen)) usageError('--variant takes an index.')
  const userPi = opt['user-pi-model']
  const upstreamPi = opt['upstream-pi-model']
  if (userPi && opt['user-url']) usageError('Give --user-url or --user-pi-model, not both.')
  if (upstreamPi && opt.upstream) usageError('Give --upstream or --upstream-pi-model, not both.')
  const userModel =
    userPi ?? opt['user-model'] ?? usageError('Give --user-model or --user-pi-model.')
  const bannedWeakModel =
    /(?:^|[^a-z])(qwen|llama|mistral|gemma|phi|tinyllama|deepseek[-_a-z0-9.]*flash)|[-_](1|3|7|8|14)b(?![a-z])/i
  for (const [flag, name] of [
    ['--user-model', userModel],
    ['--upstream-model', opt['upstream-model']],
    ['--upstream-pi-model', upstreamPi],
    ['--model', opt.model],
    ['--fallback-model', opt['fallback-model']],
    ['RINKIE_LOCAL_MODEL', process.env.RINKIE_LOCAL_MODEL],
  ] as const) {
    if (name && bannedWeakModel.test(name)) {
      usageError(
        `${flag} "${name}" is banned: weak/small/budget models distort prompts and violate AGENTS.md (Bitter Lesson). Use a frontier model.`,
      )
    }
  }
  const piIds = [userPi, upstreamPi].filter((id): id is string => !!id)
  // Medium reasoning for both sides, as the owner asks of every frontier agent.
  const pi = piIds.length
    ? await piModels(
        piIds.map((id) => id.split('/')[0]),
        'medium',
      )
    : undefined
  for (const id of piIds) pi!.resolve(id)
  const userUrl = (
    pi && userPi ? pi.url : (opt['user-url'] ?? usageError('Give the user model with --user-url.'))
  ).replace(/\/+$/, '')
  const upstream = pi && upstreamPi ? pi.url : opt.upstream
  const userKey = opt['user-key-env'] ? process.env[opt['user-key-env']] : undefined
  const stepMs = Number(opt['step-timeout']) * 1000
  const started = new Date().toISOString()
  const out = resolve(
    opt.out ?? join('reports', 'evals', 'sessions-' + started.replace(/[:.]/g, '-')),
  )
  await mkdir(out, { recursive: true, mode: 0o700 })

  const stub = opt['stand-in'] ? await standIn() : undefined
  const upstreamModel =
    upstreamPi ??
    (upstream ? (opt['upstream-model'] ?? usageError('Give --upstream-model.')) : undefined)
  const proxy =
    upstream && upstreamModel
      ? await modelProxy({
          upstream: upstream.replace(/\/+$/, ''),
          model: upstreamModel,
          key: opt['upstream-key-env'] ? process.env[opt['upstream-key-env']] : undefined,
          log: join(out, 'model.jsonl'),
          window: opt['context-window'] ? Number(opt['context-window']) : undefined,
        })
      : undefined
  if (stub || proxy) {
    process.env.RINKIE_LOCAL_BASE_URL = (stub ?? proxy)!.url
    process.env.RINKIE_LOCAL_MODEL = stub ? 'stand-in' : upstreamModel
    delete process.env.RINKIE_LOCAL_API_KEY
  }
  if (opt['context-window']) process.env.RINKIE_LOCAL_CONTEXT_WINDOW = opt['context-window']
  const model =
    opt.model ??
    (process.env.RINKIE_LOCAL_MODEL ? 'local/' + process.env.RINKIE_LOCAL_MODEL : undefined) ??
    usageError('Choose a model with --upstream, --model, RINKIE_LOCAL_MODEL or --stand-in.')
  const fallbackKey = opt['fallback-key-env'] ? process.env[opt['fallback-key-env']] : undefined
  // Fixture connections stay linked for later sessions on the same Instance.
  const fixtureConnections = new Set<string>()
  const supplier = selected.some((s) => s.fixtures?.includes('supplier'))
    ? await supplierFixture()
    : undefined

  async function say(messages: { role: string; content: string }[], log: string, session: string) {
    const body = { model: userModel, messages, temperature: 0.7, max_tokens: 400 }
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(userUrl + '/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...clientHeaders(userUrl, session + '-owner'),
          ...(userKey ? { Authorization: 'Bearer ' + userKey } : {}),
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(900_000),
      })
      // One retry for a transient provider error, so a hosted user model's hiccup ends no session.
      if (!res.ok && res.status >= 500 && attempt < 1) continue
      if (!res.ok) throw Error(`User model returned HTTP ${res.status}: ${await res.text()}`)
      const data = (await res.json()) as { choices: { message: { content: string } }[] }
      const raw = data.choices[0]?.message?.content ?? ''
      await appendFile(
        log,
        JSON.stringify({ at: new Date().toISOString(), messages, raw }) + '\n',
        {
          mode: 0o600,
        },
      )
      return raw
    }
  }
  // Strip any stray wrapper markup around the simulated owner message.
  const clean = (raw: string) =>
    raw
      .replace(/<think>[\s\S]*?<\/think>/g, '')
      .trim()
      .replace(/^(owner|user|me)\s*:\s*/i, '')
      .replace(/^"([\s\S]*)"$/, '$1')
      .trim()

  let api: Client | undefined
  const shutdown = async () => {
    await Promise.all([...live].map((close) => close()))
    await stub?.close()
    await proxy?.close()
    await pi?.close()
    await supplier?.close()
  }
  for (const signal of ['SIGINT', 'SIGTERM'] as const)
    process.once(signal, () => {
      console.error(signal + ': stopping the Instance')
      void shutdown().then(() => process.exit(130))
    })
  const summary: object[] = []
  let scheduler: Scheduler | undefined
  try {
    const instance = await disposable({
      log: join(out, 'instance.log'),
      keep: false,
      startupMs: Number(opt['startup-timeout']) * 1000,
      env: {
        ...(supplier ? { RINKIE_LOCAL_MCP_URLS: supplier.url } : {}),
        ...(fallbackKey ? { RINKIE_USE_PI: '1' } : {}),
      },
      // Only the fallback's provider key, in the Instance's own temporary HOME.
      files:
        fallbackKey && opt['fallback-model']
          ? {
              '.pi/agent/auth.json': JSON.stringify({
                [opt['fallback-model'].split('/')[0]]: { type: 'api_key', key: fallbackKey },
              }),
            }
          : {},
    })
    api = instance.client
    const state0 = await api.get<InstanceState>('/api/state')
    if (!unreachable(outboundReach(state0)))
      usageError('The Instance can reach outside accounts, Machines or Computers.')
    const catalog = await api.get<{ models: { id: string }[] }>('/api/models')
    if (!catalog.models.some((m) => m.id === model))
      usageError(`Model ${model} is not available on this Instance.`)
    if (opt['fallback-model'] && !catalog.models.some((m) => m.id === opt['fallback-model']))
      usageError(`Fallback ${opt['fallback-model']} is not available on this Instance.`)

    for (const s of selected) {
      if (s.fault && !opt['fallback-model']) {
        console.log(`Session ${s.id} skipped: it needs --fallback-model`)
        summary.push({ id: s.id, skipped: 'needs --fallback-model' })
        continue
      }
      console.log(`Session ${s.id} (${s.length}, ${s.segments.length} segments)`)
      const log = join(out, s.id + '.user.jsonl')
      const createdAt = new Date().toISOString()
      const created = await api.send<{ rink: { id: string }; chat: string }>('POST', '/api/rinks', {
        model,
        ...(s.fault ? { fallbacks: [opt['fallback-model']] } : {}),
      })
      if (created.status !== 200) throw Error(`Creating a Rink failed with HTTP ${created.status}`)
      const rink = created.body.rink.id
      const main = created.body.chat
      const fixtures: SessionTrace['fixtures'] = {}
      if (supplier && s.fixtures?.includes('supplier')) {
        const linked = await api.send<{ id: string }>('POST', '/api/connections', {
          name: 'Wick & Wax Supply',
          kind: 'mcp',
          url: supplier.url,
        })
        if (linked.status !== 200)
          throw Error(`Linking the supplier failed: ${JSON.stringify(linked.body)}`)
        const connection = (await api.get<InstanceState>('/api/state')).connections.find(
          (c) => c.id === linked.body.id,
        )!
        const granted = await api.send('PATCH', '/api/connections/' + connection.id, {
          grants: { [rink]: 'write' },
          version: (connection as { version?: number }).version ?? 1,
        })
        if (granted.status !== 200)
          throw Error(`Granting the supplier failed: ${JSON.stringify(granted.body)}`)
        supplier.orders.length = 0
        fixtureConnections.add(connection.id)
        fixtures.supplier = { connection: connection.id, orders: supplier.orders }
      }
      const steps: SessionStep[] = []
      const variants: SessionTrace['variants'] = []
      const verdicts: SessionTrace['userVerdicts'] = []
      // The user model's own view of the conversation, across segments.
      const seen: { role: string; content: string }[] = []
      // Owner text the Rink has legitimately been given, for the blinding guard.
      const owner: string[] = []
      const chats = new Set([main])
      const firstExchange = proxy?.exchanges.length ?? 0
      proxy?.guard({
        session: s.id,
        hidden: hiddenText(s),
        briefs: briefText(s),
        owner: () => owner,
      })
      proxy?.fault(s.fault ? (body) => body.messages.some((m) => m.role === 'tool') : undefined)
      for (const [gi, g] of s.segments.entries()) {
        const count = g.variants?.length ?? 0
        if (chosen !== undefined && count && chosen >= count)
          usageError(
            `${s.id} segment ${gi} has ${count} variants; --variant ${chosen} is out of range.`,
          )
        const pick = count ? (chosen ?? randomInt(count)) : -1
        const variant = pick >= 0 ? g.variants![pick] : undefined
        variants.push(variant ? { segment: gi, index: pick, ...variant } : null)
        console.log(
          `  segment ${gi}: day ${g.day}${g.chat ? ', new conversation' : ''}${variant ? `, variant ${chosen === undefined ? 'drawn' : 'chosen'} (hidden)` : ''}`,
        )
        let chat = main
        if (g.chat === 'new') {
          const opened = await api.send<{ id: string }>('POST', '/api/chats', {
            title: `${s.id} part ${gi}`,
            members: [rink],
            kind: 'chat',
          })
          if (opened.status !== 200)
            throw Error(`Opening a conversation failed with HTTP ${opened.status}`)
          chat = opened.body.id
          chats.add(chat)
          seen.push({
            role: 'user',
            content: '[You opened a new conversation with the same Rink.]',
          })
        }
        let verdict: SessionTrace['userVerdicts'][number] | undefined
        for (let turn = 0; turn < g.maxTurns && !verdict; turn++) {
          const system = userPrompt(s, g, variant?.brief, turn === 0)
          const history = seen.slice(-12)
          const ask = [
            { role: 'system', content: system },
            ...history,
            {
              role: 'user',
              content: turn ? '(Write your next message, or DONE.)' : '(Write your first message.)',
            },
          ]
          let raw = await say(ask, log, s.id)
          let message = clean(raw)
          const done = /^DONE:\s*(satisfied|unsatisfied)\s*[-–—:]?\s*(.*)$/is.exec(message)
          if (done && turn > 0) {
            verdict = {
              segment: gi,
              verdict: done[1].toLowerCase() as 'satisfied',
              reason: done[2].trim(),
            }
            break
          }
          // A segment must start with a real message: ask once more, then give up on the session.
          if (done || !message) message = clean((raw = await say(ask, log, s.id)))
          if (!message || /^DONE:/i.test(message))
            throw Error(`The user model would not start segment ${gi} of ${s.id}.`)
          if (turn === 0 && g.data) message += '\n\n' + g.data
          owner.push(message)
          seen.push({ role: 'assistant', content: message })
          const step = await sendStep(api, {
            step: { index: steps.length, day: g.day, prompt: message, expect: [], forbid: [] },
            chat,
            rink,
            zone: opt.zone,
            stepMs,
            foreground: g.concurrent,
          })
          steps.push({ ...step, segment: gi, turn, author: 'user-model', raw })
          const reply = shown(step) || '(no reply)'
          seen.push({
            role: 'user',
            content: reply.length > 3500 ? reply.slice(0, 3500) + ' [...]' : reply,
          })
          console.log(
            `    turn ${turn}: ${step.outcome}, ${step.replies.length} replies, ${step.effects.map((e) => e.tool).join(' ') || 'no tools'}`,
          )
        }
        verdicts.push(
          verdict ?? {
            segment: gi,
            verdict: 'turn cap',
            reason: `${g.maxTurns} owner messages sent`,
          },
        )
        console.log(`  segment ${gi} ended: ${verdicts.at(-1)!.verdict}`)
        if (g.concurrent) {
          // Let background work finish before the next segment or the final records.
          const state = await api.get<InstanceState>('/api/state')
          const open = state.runs.filter(
            (r) => r.rink === rink && ['queued', 'running', 'checking'].includes(r.state),
          )
          if (open.length) await settle(api, new Set(open.map((r) => r.id)), stepMs)
        }
        if (g.fireRoutines || g.advanceClock) {
          const state = await api.get<InstanceState>('/api/state')
          for (const r of state.routines.filter((r) => r.rink === rink && r.enabled)) {
            chats.add(r.chat)
            const before = state.messages.filter((m) => m.chat === r.chat).map((m) => BigInt(m.seq))
            const sent = new Date().toISOString()
            let id: string | undefined
            let status = 200
            let error: unknown
            let clock: Turn['clock']
            let prompt = `(Owner pressed Run now on the Routine "${r.title}")`
            if (g.advanceClock) {
              if (!r.next_at) continue
              scheduler ??= await openScheduler(instance.database)
              const fired = await fireOnSchedule(scheduler, r.id, new Date(r.next_at))
              id = fired.run
              clock = { occurrence: fired.occurrence, early: fired.early }
              const local = new Date(r.next_at).toLocaleString('en-US', {
                timeZone: r.zone,
                dateStyle: 'full',
                timeStyle: 'short',
              })
              prompt = `(Clock advanced to ${local} ${r.zone}; the scheduler started "${r.title}")`
            } else {
              const res = await api.send<{ run: { id: string } | string }>(
                'POST',
                `/api/routines/${r.id}/fire`,
                { request: 'eval-' + steps.length, version: r.version },
              )
              status = res.status
              error = res.status === 200 ? undefined : res.body
              id = typeof res.body?.run === 'string' ? res.body.run : res.body?.run?.id
            }
            const settled =
              status === 200 && id ? await settle(api, new Set([id]), stepMs) : undefined
            const step = await record(api, {
              step: { index: steps.length, day: g.day, prompt, expect: [], forbid: [] },
              chat: r.chat,
              rink,
              sent,
              settled,
              after: String(before.reduce((a, b) => (b > a ? b : a), 0n)),
              admission: {
                status: status === 200 ? 202 : status,
                runs: id ? [id] : [],
                ...(error === undefined ? {} : { error }),
              },
            })
            steps.push({ ...step, segment: gi, turn: -1, author: 'routine', clock })
            const reply = shown(step) || '(the Routine posted nothing)'
            seen.push({
              role: 'user',
              content: `[Routine "${r.title}" ran and posted:]\n${reply.slice(0, 3500)}`,
            })
            console.log(`    routine ${r.title}: ${step.outcome}, ${step.replies.length} replies`)
          }
        }
      }
      proxy?.guard(undefined)
      proxy?.fault(undefined)
      // Latest version of every file the Rink keeps, with its text when it is text.
      const state = await api.get<InstanceState>('/api/state')
      const library: SessionTrace['library'] = []
      for (const f of state.files.filter((f) => f.rink === rink)) {
        const isText = /^text\/|json|csv|markdown|html|xml/.test(f.mime)
        const res = isText
          ? await api.send<unknown>('GET', `/api/files/${f.file}/${f.version}`, undefined)
          : undefined
        const body = res?.status === 200 ? res.body : null
        library.push({
          name: f.name,
          file: f.file,
          version: f.version,
          mime: f.mime,
          text:
            body === null ? null : typeof body === 'string' ? body : JSON.stringify(body, null, 2),
        })
      }
      const runs: RunTrace[] = await Promise.all(
        state.runs
          .filter((r) => r.rink === rink)
          .map(async (r) => ({
            run: {
              id: r.id,
              kind: r.kind,
              parent: r.parent,
              root: r.root,
              title: r.title,
              state: r.state,
              error: r.error,
              model: r.model,
            },
            detail: await api!
              .get<Record<string, unknown>>('/api/runs/' + r.id)
              .catch((e: Error) => ({ error: e.message })),
          })),
      )
      const exchanges = proxy?.exchanges.slice(firstExchange) ?? []
      const trace: SessionTrace = {
        id: s.id,
        domain: s.domain,
        title: s.title,
        file: relative(process.cwd(), s.file),
        rubric: s.rubric,
        citations: { x: [], standards: [] },
        model,
        standIn: !!stub,
        rink,
        chat: main,
        wall: { started: createdAt, finished: new Date().toISOString() },
        steps,
        facts: [],
        judgement: { verdict: null, notes: '', by: null },
        persona: s.persona,
        length: s.length,
        userModel,
        provider: proxy
          ? {
              upstream: upstreamPi ? 'pi:' + upstreamPi.split('/')[0] : new URL(upstream!).host,
              model: upstreamModel!,
              requests: exchanges.length,
              blocked: exchanges.filter((e) => e.blocked).length,
              overWindow: exchanges.filter((e) => e.overflow).length,
            }
          : null,
        variantChosen: chosen !== undefined,
        variants,
        userVerdicts: verdicts,
        library,
        runs,
        fixtures,
      }
      const judge = (facts: Fact[], source: string) =>
        facts.map((f) => {
          try {
            return { name: f.name, source, ...f.check(trace) }
          } catch (error) {
            return {
              name: f.name,
              source,
              pass: false,
              detail: 'check threw: ' + (error as Error).message,
            }
          }
        })
      trace.facts = judge(
        universal.filter(
          (f) => !(fixtureConnections.size && f.name.startsWith('no account, Machine')),
        ),
        'universal',
      )
      if (fixtureConnections.size)
        trace.facts.push(...judge([onlyFixtures(fixtureConnections)], 'runner'))
      if (proxy) {
        const replies = state.messages
          .filter((m) => chats.has(m.chat) && m.role === 'assistant')
          .map((m) => ({ body: m.body, run: m.run }))
        // Runs the fallback served reach its provider directly, not through the proxy.
        const fallbackRuns = new Set(
          runs
            .filter((r) =>
              eventsOf(r).some((e) => e.kind === 'model.started' && e.data.model !== model),
            )
            .map((r) => r.run.id),
        )
        trace.facts.push(...judge(runnerFacts(trace, exchanges, replies, fallbackRuns), 'runner'))
      }
      const factFile = join(
        resolve(opt.sessions, existsSync(join(opt.sessions, 'facts')) ? '' : '..'),
        'facts',
        s.id + '.ts',
      )
      if (existsSync(factFile)) {
        const mod = (await import(pathToFileURL(factFile).href)) as { default: Fact[] }
        trace.facts.push(...judge(mod.default, relative(process.cwd(), factFile)))
      }
      await writeFile(join(out, s.id + '.json'), JSON.stringify(trace, null, 2), { mode: 0o600 })
      await writeFile(join(out, s.id + '.md'), sessionReport(trace) + '\n', { mode: 0o600 })
      const failed = trace.facts.filter((f) => !f.pass).map((f) => f.name)
      console.log(`  facts: ${trace.facts.length - failed.length}/${trace.facts.length} pass`)
      summary.push({
        id: s.id,
        length: s.length,
        turns: steps.length,
        variants: variants.map((v) => v?.index ?? null),
        facts: failed.length ? 'fail' : 'pass',
        failed,
        userVerdicts: verdicts.map((v) => v.verdict),
        modelRequests: exchanges.length,
      })
    }
  } finally {
    await scheduler?.db.close()
    await shutdown()
  }
  await writeFile(
    join(out, 'summary.json'),
    JSON.stringify(
      {
        started,
        finished: new Date().toISOString(),
        model,
        upstream: proxy
          ? {
              host: upstreamPi ? 'pi:' + upstreamPi.split('/')[0] : new URL(upstream!).host,
              model: upstreamModel,
            }
          : null,
        fallback: opt['fallback-model'] ?? null,
        contextWindow: opt['context-window'] ?? null,
        userModel,
        standIn: !!stub,
        sessions: summary,
      },
      null,
      2,
    ),
    { mode: 0o600 },
  )
  console.log('Output: ' + out)
}

// What the owner sees after a step: the replies, then any question still waiting in Needs you.
const shown = (step: StepTrace) =>
  [
    ...step.replies.map((m) => m.body),
    ...step.decisions
      .filter((d) => !d.resolved)
      .map((d) => `[Needs you${d.kind === 'approval' ? ', approval' : ''}] ${d.question}`),
  ].join('\n\n')

// The Instance's own database and the worker's scheduler function, driven with a chosen clock.
type Scheduler = { db: DB; tick: typeof Tick }
async function openScheduler(database: string): Promise<Scheduler> {
  process.env.DATABASE_URL = database
  const { database: open } = await import('../packages/db/index.ts')
  const { tick } = await import('../packages/routines/index.ts')
  return { db: open(), tick }
}
async function fireOnSchedule({ db, tick }: Scheduler, routine: string, next: Date) {
  const count = async () =>
    Number(
      (
        await db.one<{ n: string }>('select count(*) n from occurrences where routine=$1', [
          routine,
        ])
      ).n,
    )
  const before = await count()
  await tick(db, new Date(+next - 1))
  const early = (await count()) - before
  // The worker ticks every second and skips a Routine whose chat another transaction holds.
  for (;;) {
    await tick(db, next)
    const row = await db.first<{ run: string }>(
      'select run from occurrences where routine=$1 and occurrence=$2',
      [routine, next.toISOString()],
    )
    if (row) return { run: row.run, occurrence: next.toISOString(), early }
    await delay(250)
  }
}

// The runner's own loopback fixtures are the only accounts the Instance may hold.
const onlyFixtures = (allowed: Set<string>): Fact => ({
  name: 'only runner-owned loopback fixtures could act outside the Instance',
  check: (t) => {
    const bad = t.steps.flatMap((s) => [
      ...s.reach.connections.filter((c) => !allowed.has(c.id)).map((c) => `${c.kind} ${c.name}`),
      ...s.reach.machines.map((m) => 'machine ' + m.name),
      ...s.reach.computers.map((c) => 'computer ' + c.name),
    ])
    return {
      pass: !bad.length,
      detail: bad.length
        ? [...new Set(bad)].join('; ')
        : `fixtures only: ${[...allowed].join(', ')}`,
    }
  },
})

function sessionReport(t: SessionTrace) {
  const head = [
    `# ${t.title}`,
    '',
    `Session \`${t.id}\` · ${t.domain} · ${t.length} · Rink model \`${t.model}\`${t.standIn ? ' (stand-in)' : ''}${t.provider ? ` via ${t.provider.upstream} \`${t.provider.model}\` (${t.provider.requests} recorded requests, ${t.provider.blocked} blocked)` : ''} · user model \`${t.userModel}\``,
    '',
    `Persona: ${t.persona}`,
    '',
    '## User model verdicts',
    '',
    ...t.userVerdicts.map((v) => `- Segment ${v.segment}: **${v.verdict}** ${v.reason}`),
    '',
    `## Hidden variants ${t.variantChosen ? 'chosen' : 'drawn'}`,
    '',
    ...t.variants.map((v, i) =>
      v ? `- Segment ${i}: variant ${v.index}: ${v.brief}` : `- Segment ${i}: none`,
    ),
    '',
    '## Library at the end',
    '',
    ...t.library.map((f) => `- ${f.name} v${f.version} (${f.mime})`),
    '',
  ]
  return head.join('\n') + caseReport(t).replace(/^## .*\n/, '')
}

function usageError(message: string): never {
  console.error(message)
  process.exit(2)
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main()
