import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import type { InstanceState } from '../packages/contracts/index.ts'
import { factsDir, loadCases, type EvalCase } from './cases.ts'
import { universal, type CaseTrace, type Fact, type FactResult, type StepTrace } from './facts.ts'
import { disposable, existing, live, outboundReach, unreachable, type Client } from './instance.ts'
import { caseReport, runReport } from './report.ts'
import { standIn } from './standin.ts'
import { sendStep } from './step.ts'

const usage = `Run Rinkie evaluation cases against a real Instance through its client API.

  node evals/run.ts --validate [--cases DIR|FILE]
  node evals/run.ts --model provider/model [--provider ID --key-env NAME] [options]
  node evals/run.ts --stand-in [options]          plumbing check with a scripted model

Options
  --cases PATH           case directory or file (default evals/cases)
  --sources PATH         source catalogue (default docs/evals/sources.json)
  --case ID              run only this case; repeat for more
  --out DIR              output directory (default reports/evals/<time>)
  --zone ZONE            owner time zone sent with each message (default this machine's)
  --step-timeout SEC     wall-clock limit for one step to settle (default 600)
  --startup-timeout SEC  wall-clock limit for the disposable Instance to start (default 240)
  --keep                 keep the disposable Instance home for inspection
  --instance URL         use an existing test Instance instead of a disposable one
  --token-env NAME       environment variable holding that Instance's device token
`

const { values: opt } = parseArgs({
  options: {
    cases: { type: 'string', default: 'evals/cases' },
    sources: { type: 'string', default: 'docs/evals/sources.json' },
    case: { type: 'string', multiple: true },
    out: { type: 'string' },
    model: { type: 'string' },
    provider: { type: 'string' },
    'key-env': { type: 'string' },
    zone: { type: 'string', default: Intl.DateTimeFormat().resolvedOptions().timeZone },
    'step-timeout': { type: 'string', default: '600' },
    'startup-timeout': { type: 'string', default: '240' },
    keep: { type: 'boolean', default: false },
    instance: { type: 'string' },
    'token-env': { type: 'string' },
    'stand-in': { type: 'boolean', default: false },
    validate: { type: 'boolean', default: false },
    help: { type: 'boolean', default: false },
  },
})
// A setup or usage problem. Thrown so the disposable Instance always stops first.
class Stop extends Error {}
let interrupted: 'SIGINT' | 'SIGTERM' | undefined
const fail = (message: string): never => {
  throw new Stop(message)
}
if (opt.help) {
  console.log(usage)
  process.exit(0)
}

try {
  const loaded = loadCases(opt.cases, opt.sources)
  if (loaded.problems.length) {
    console.error('Case problems:\n' + loaded.problems.map((p) => '  ' + p).join('\n'))
    process.exit(2)
  }
  const synthetic = loaded.cases.filter((c) => !c.citations.x.length).length
  console.log(
    `${loaded.cases.length} cases valid, ${loaded.cases.length - synthetic} citing X evidence and ` +
      `${synthetic} synthetic, sources checked against ${loaded.catalogue}`,
  )
  if (opt.validate) process.exit(0)

  const selected = opt.case?.length
    ? opt.case.map((id) => loaded.cases.find((c) => c.id === id) ?? fail('Unknown case ' + id))
    : loaded.cases
  if (!selected.length) fail('No cases to run.')
  const stepMs = Number(opt['step-timeout']) * 1000
  const startupMs = Number(opt['startup-timeout']) * 1000
  if (!(stepMs > 0) || !(startupMs > 0)) fail('Timeouts are positive numbers of seconds.')
  if (opt.instance && (opt['stand-in'] || opt.keep))
    fail('--stand-in and --keep apply only to a disposable Instance.')
  if (opt.provider && !opt['key-env']) fail('--provider needs --key-env NAME.')
  if (opt.instance && opt.provider) fail('Configure models on an existing Instance in Models.')

  const started = new Date().toISOString()
  const out = resolve(opt.out ?? join('reports', 'evals', started.replace(/[:.]/g, '-')))
  await mkdir(out, { recursive: true, mode: 0o700 })

  let stub: Awaited<ReturnType<typeof standIn>> | undefined
  if (opt['stand-in']) {
    stub = await standIn()
    process.env.RINKIE_LOCAL_BASE_URL = stub.url
    process.env.RINKIE_LOCAL_MODEL = 'stand-in'
    delete process.env.RINKIE_LOCAL_API_KEY
  }
  const model =
    opt.model ??
    (process.env.RINKIE_LOCAL_MODEL ? 'local/' + process.env.RINKIE_LOCAL_MODEL : undefined) ??
    fail('Choose a model with --model provider/model, RINKIE_LOCAL_MODEL or --stand-in.')

  let instance: Client | undefined
  async function shutdown() {
    await Promise.all([...live].map((close) => close()))
    await stub?.close()
  }
  // Stop the Instance; the run then ends at its next request and keeps the traces written so far.
  for (const signal of ['SIGINT', 'SIGTERM'] as const)
    process.once(signal, () => {
      interrupted ??= signal
      console.error(signal + ': stopping the Instance')
      void shutdown()
    })

  async function prepare() {
    if (opt.instance) {
      const token =
        process.env[opt['token-env'] ?? ''] ?? fail('--instance needs --token-env NAME.')
      instance = existing(opt.instance, token)
    } else {
      console.log('Starting a disposable Instance')
      instance = (await disposable({ log: join(out, 'instance.log'), keep: opt.keep, startupMs }))
        .client
      if (opt.provider) {
        const key = process.env[opt['key-env']!] ?? fail(`${opt['key-env']} is not set.`)
        const r = await instance.send(
          'POST',
          `/api/models/${encodeURIComponent(opt.provider)}/key`,
          {
            key,
          },
        )
        if (r.status !== 200) fail(`Saving the ${opt.provider} key failed with HTTP ${r.status}.`)
      }
    }
    const first = await instance.send<InstanceState>('GET', '/api/state', undefined)
    if (first.status !== 200)
      fail(
        `The Instance refused the device token: HTTP ${first.status} ${JSON.stringify(first.body)}`,
      )
    const state = first.body
    const reach = outboundReach(state)
    if (!unreachable(reach))
      fail(
        'This Instance can reach outside accounts, Machines or Computers, so it is not a test Instance: ' +
          JSON.stringify(reach),
      )
    const catalog = await instance.get<{ models: { id: string }[] }>('/api/models')
    if (!catalog.models.some((m) => m.id === model))
      fail(
        `Model ${model} is not available on this Instance. Available: ` +
          (catalog.models.map((m) => m.id).join(', ') || 'none'),
      )
    return instance
  }

  async function caseFacts(c: EvalCase): Promise<{ facts: Fact[]; source: string } | undefined> {
    const file = join(factsDir(opt.cases), c.id + '.ts')
    if (!existsSync(file)) return
    const mod = (await import(pathToFileURL(file).href)) as { default?: Fact[] }
    if (!Array.isArray(mod.default)) fail(`${file} must export default an array of facts.`)
    return { facts: mod.default!, source: relative(process.cwd(), file) }
  }

  function judge(trace: CaseTrace, facts: Fact[], source: string): FactResult[] {
    return facts.map((f) => {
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
  }

  const traces: CaseTrace[] = []
  try {
    const api = await prepare()
    for (const c of selected) {
      console.log(`Case ${c.id}: ${c.steps.length} steps`)
      const caseStarted = new Date().toISOString()
      // A new Rink per case keeps memories, Routines and history from leaking between cases.
      const created = await api.send<{ rink: { id: string }; chat: string }>('POST', '/api/rinks', {
        model,
      })
      if (created.status !== 200) fail(`Creating a Rink failed with HTTP ${created.status}.`)
      const { rink, chat } = { rink: created.body.rink.id, chat: created.body.chat }
      const steps: StepTrace[] = []
      for (let i = 0; i < c.steps.length; i++) {
        let to = chat
        if (c.steps[i].chat === 'new') {
          const opened = await api.send<{ id: string }>('POST', '/api/chats', {
            title: `${c.id} step ${i}`,
            members: [rink],
            kind: 'chat',
          })
          if (opened.status !== 200)
            fail(`Opening a new conversation failed with HTTP ${opened.status}.`)
          to = opened.body.id
        }
        const { day, prompt, expect, forbid = [] } = c.steps[i]
        const step = await sendStep(api, {
          step: { index: i, day, prompt, expect, forbid },
          chat: to,
          rink,
          zone: opt.zone,
          stepMs,
        })
        console.log(
          `  step ${i} (simulated day ${step.simulatedDay}${to === chat ? '' : ', new conversation'}): ${step.outcome}, ${step.replies.length} replies`,
        )
        steps.push(step)
      }
      const trace: CaseTrace = {
        id: c.id,
        domain: c.domain,
        title: c.title,
        file: relative(process.cwd(), c.file),
        rubric: c.rubric,
        citations: c.citations,
        model,
        standIn: !!stub,
        rink,
        chat,
        wall: { started: caseStarted, finished: new Date().toISOString() },
        steps,
        facts: [],
        judgement: { verdict: null, notes: '', by: null },
      }
      trace.facts = judge(trace, universal, 'universal')
      const specific = await caseFacts(c)
      if (specific) trace.facts.push(...judge(trace, specific.facts, specific.source))
      for (const f of trace.facts)
        console.log(`  ${f.pass ? 'PASS' : 'FAIL'} ${f.name}: ${f.detail}`)
      await writeFile(join(out, c.id + '.json'), JSON.stringify(trace, null, 2), { mode: 0o600 })
      await writeFile(join(out, c.id + '.md'), caseReport(trace) + '\n', { mode: 0o600 })
      traces.push(trace)
    }
  } finally {
    await shutdown()
  }

  const finished = new Date().toISOString()
  const meta = {
    started,
    finished,
    model,
    standIn: !!stub,
    instance: opt.instance ? 'existing test Instance' : 'disposable',
  }
  await writeFile(join(out, 'report.md'), runReport(meta, traces), { mode: 0o600 })
  await writeFile(
    join(out, 'summary.json'),
    JSON.stringify(
      {
        ...meta,
        clock:
          'Simulated days are labels. The Instance ran on the wall clock, which was not advanced.',
        cases: traces.map((t) => ({
          id: t.id,
          facts: t.facts.every((f) => f.pass) ? 'pass' : 'fail',
          failed: t.facts.filter((f) => !f.pass).map((f) => f.name),
          judgement: 'pending',
        })),
      },
      null,
      2,
    ),
    { mode: 0o600 },
  )
  console.log('Report: ' + join(out, 'report.md'))
  process.exitCode = traces.every((t) => t.facts.every((f) => f.pass)) ? 0 : 1
} catch (error) {
  if (interrupted) {
    console.error('Interrupted. Finished cases are kept in the output directory.')
    process.exitCode = interrupted === 'SIGINT' ? 130 : 143
  } else if (error instanceof Stop) {
    console.error(error.message)
    process.exitCode = 2
  } else throw error
}
