import type { Query } from '../db/index.ts'
import type { StopReason } from '@earendil-works/pi-ai'

// Diagnostics read saved records only. Nothing here sends data anywhere or
// changes what the harness records. Exports copy fields from fixed allow lists,
// so a field added to an event later stays out until it is listed here.

type Field =
  'string' | 'number' | 'boolean' | 'strings' | 'usage' | 'status' | 'statuses' | 'cause' | 'stop'
type Fields = Readonly<Record<string, Field>>

// Pi protocol values only. Provider-specific raw reasons can contain text.
const stopReasons: StopReason[] = [
  'pending',
  'stop',
  'length',
  'toolUse',
  'error',
  'aborted',
  'deferred',
]
const owner: Fields = {
  revision: 'number',
  generation: 'number',
}
const attempt: Fields = { ...owner, attempt: 'number' }
const model: Fields = {
  ...attempt,
  phase: 'string',
  model: 'string',
  actual: 'string',
  provider: 'string',
  effort: 'string',
}
const tool: Fields = { ...owner, call: 'string', tool: 'string' }
const runFields: Fields = {
  ...owner,
  kind: 'string',
  parent: 'string',
  root: 'string',
  source: 'string',
}
/** Event data fields that may leave the Instance, by event kind. Every `run.*` kind uses `runEvent`. */
export const eventFields: Readonly<Record<string, Fields>> = {
  'model.started': model,
  'model.firstText': { ...attempt, ms: 'number' },
  'model.finished': {
    ...model,
    stop: 'stop',
    overflow: 'boolean',
    status: 'status',
    priorStatuses: 'statuses',
    cause: 'cause',
    usage: 'usage',
    ms: 'number',
    firstTextMs: 'number',
  },
  'model.unavailable': { ...owner, model: 'string', phase: 'string' },
  // The judge's reason is model-written and stays on the Instance.
  'model.selected': {
    ...owner,
    model: 'string',
    error: 'string',
    judge: 'string',
    candidates: 'strings',
  },
  'group.routed': { ...owner, recipients: 'strings', runs: 'strings' },
  'context.ready': {
    ...owner,
    phase: 'string',
    model: 'string',
    profile: 'number',
    history: 'number',
    checkpoint: 'number',
    tools: 'strings',
    pi: 'string',
  },
  'tool.started': tool,
  'tool.settled': { ...tool, ok: 'boolean', ms: 'number' },
  'tool.error': { ...tool, ms: 'number' },
  'tool.late': { ...owner, call: 'string' },
  'decision.requested': { kind: 'string' },
  runEvent: runFields,
}
const usageFields = [
  'input',
  'output',
  'cacheRead',
  'cacheWrite',
  'cacheWrite1h',
  'reasoning',
  'imageOutput',
  'totalTokens',
] as const
const costFields = ['input', 'output', 'cacheRead', 'cacheWrite', 'total'] as const
export const traceFields = {
  runs: [
    'id',
    'kind',
    'state',
    'parent',
    'root',
    'rink',
    'chat',
    'model',
    'effort',
    'revision',
    'generation',
    'created',
    'updated',
  ],
  tools: ['run', 'revision', 'call', 'tool', 'state', 'started', 'finished'],
  toolResults: ['run', 'revision', 'seq', 'created', 'tool', 'call', 'error', 'ms'],
  events: ['seq', 'v', 'created', 'kind', 'chat', 'run', 'data'],
  eventData: eventFields,
  usage: [...usageFields, ...costFields.map((k) => 'cost.' + k), 'cost.totalFromProvider'],
} as const

const finite = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
const httpStatus = (v: unknown) =>
  typeof v === 'number' && Number.isInteger(v) && v >= 100 && v <= 599
function publicUsage(value: unknown) {
  if (!value || typeof value !== 'object') return undefined
  const u = value as Record<string, unknown>
  const out: Record<string, unknown> = {}
  for (const k of usageFields) if (finite(u[k]) !== undefined) out[k] = u[k]
  if (u.cost && typeof u.cost === 'object') {
    const c = u.cost as Record<string, unknown>
    const cost: Record<string, unknown> = {}
    for (const k of costFields) if (finite(c[k]) !== undefined) cost[k] = c[k]
    if (typeof c.totalFromProvider === 'boolean') cost.totalFromProvider = c.totalFromProvider
    out.cost = cost
  }
  return out
}
/** Copies only the listed fields of the listed types. Unlisted kinds keep no data. */
export function publicData(kind: string, data: unknown): Record<string, unknown> {
  const fields = eventFields[kind] ?? (kind.startsWith('run.') ? runFields : undefined)
  if (!fields || !data || typeof data !== 'object') return {}
  const source = data as Record<string, unknown>
  const out: Record<string, unknown> = {}
  for (const [key, type] of Object.entries(fields)) {
    const v = source[key]
    if (v === null && type === 'number') out[key] = null
    else if (type === 'usage') {
      const u = publicUsage(v)
      if (u) out[key] = u
    } else if (type === 'strings') {
      if (Array.isArray(v) && v.every((s) => typeof s === 'string')) out[key] = v
    } else if (type === 'cause') {
      if (v === 'http' || v === 'provider') out[key] = v
    } else if (type === 'stop') {
      if (stopReasons.some((s) => s === v)) out[key] = v
    } else if (type === 'status') {
      if (httpStatus(v)) out[key] = v
    } else if (type === 'statuses') {
      if (Array.isArray(v) && v.every(httpStatus)) out[key] = v
    } else if (type === 'number' ? finite(v) !== undefined : typeof v === type) out[key] = v
  }
  return out
}

export type TraceEvent = {
  seq: string
  v: number
  created: string
  kind: string
  chat: string | null
  run: string | null
  data: Record<string, unknown>
}
/** Every saved event in order, with data reduced to the public fields. */
export async function publicEvents(db: Query): Promise<TraceEvent[]> {
  const rows = await db.all<TraceEvent>(
    'select seq,v,created,kind,chat,run,data from events order by seq',
  )
  return rows.map((e) => ({ ...e, data: publicData(e.kind, e.data) }))
}

export const traceFormat = 'rinkie.diagnostics.trace'
export async function trace(db: Query) {
  return {
    format: traceFormat,
    version: 1,
    exported: new Date().toISOString(),
    fields: traceFields,
    runs: await db.all(`select ${traceFields.runs.join(',')} from runs order by seq`),
    tools: await db.all(`select ${traceFields.tools.join(',')} from effects order by started`),
    toolResults: await db.all(`${toolResults} order by seq`),
    events: await publicEvents(db),
  }
}
export type Trace = Awaited<ReturnType<typeof trace>>

export type ModelStats = Spend & {
  provider: string | null
  model: string | null
  actual: string | null
  runs: number
  stops: Record<string, number>
  medianMs: number | null
  p90Ms: number | null
  maxMs: number | null
  medianFirstMs: number | null
  latest: string
}
export type ToolStats = {
  tool: string
  calls: number
  errors: number
  runs: number
  timed: number
  medianMs: number | null
  p90Ms: number | null
  maxMs: number | null
  late: number
  unfinished: number
  latest: string | null
}
export type CauseKind =
  | 'run.failed'
  | 'model.error'
  | 'model.aborted'
  | 'model.length'
  | 'model.unavailable'
  | 'model.unfinished'
  | 'tool.error'
  | 'tool.late'
  | 'tool.unfinished'
  | 'run.recovered'
  | 'run.retried'
  | 'model.fallback'
  | 'model.unchosen'
  | 'context.overflow'
export type RunRef = { run: string; at: string; count: number }
export type Cause = {
  kind: CauseKind
  /** The saved error text, model or tool the occurrences share. Null when no record names one. */
  subject: string | null
  count: number
  latest: string
  runs: RunRef[]
}
export type Slice = Spend & { key: string | null }
export type Summary = {
  generated: string
  zone: string
  totals: Spend & {
    stops: Record<string, number>
    toolCalls: number
    toolErrors: number
    runs: Record<string, number>
  }
  models: ModelStats[]
  tools: ToolStats[]
  causes: Cause[]
  days: Slice[]
  kinds: Slice[]
  rinks: Slice[]
}

const num = (path: string) =>
  `case when jsonb_typeof(e.data#>'${path}')='number' then (e.data#>'${path}')::float8 end`
const text = (key: string) =>
  `case when jsonb_typeof(data->'${key}')='string' then data->>'${key}' end`
const actual = `coalesce(${text('actual')},${text('model')})`
const finished = `with f as (select e.seq,e.created,e.run,r.kind,r.rink,
  ${text('provider')} provider,${text('model')} model,${actual} actual,
  case when data->>'stop' in ('${stopReasons.join("','")}') then data->>'stop' else 'unknown' end stop,
  ${num('{ms}')} ms,${num('{firstTextMs}')} first_ms,
  coalesce(${num('{usage,input}')},0) input,coalesce(${num('{usage,output}')},0) output,
  coalesce(${num('{usage,cacheRead}')},0) cache_read,coalesce(${num('{usage,cacheWrite}')},0) cache_write,
  coalesce(${num('{usage,reasoning}')},0) reasoning,${num('{usage,cost,total}')} cost,
  coalesce(e.data#>'{usage,cost,totalFromProvider}'='true'::jsonb,false) billed,
  coalesce(jsonb_typeof(e.data->'usage')='object',false) reported
  from events e left join runs r on r.id=e.run where e.kind='model.finished')`
const ms = (expr: string) =>
  `percentile_cont(0.5) within group (order by ${expr}) "medianMs",
   percentile_cont(0.9) within group (order by ${expr}) "p90Ms",max(${expr}) "maxMs"`
const toolResults = `select run,revision,seq,created,
  case when jsonb_typeof(message->'toolName')='string' then message->>'toolName' end tool,
  case when jsonb_typeof(message->'toolCallId')='string' then message->>'toolCallId' end call,
  coalesce(message->'isError'='true'::jsonb,false) error,
  case when jsonb_typeof(message->'durationMs')='number' then (message->'durationMs')::float8 end ms
  from transcript where message->>'role'='toolResult'`

// A failed transaction leaves only Pi's result. Conversely, an already sent
// tool may settle after Stop, when the worker can no longer append a result.
const toolCalls = `select run,revision,call,coalesce(x.tool,t.tool) tool,
  coalesce(t.created,x.finished,x.started) created,
  t.error or x.receipt->'isError'='true'::jsonb error,
  coalesce((extract(epoch from x.finished-x.started)*1000)::float8,t.ms) ms,
  x.finished is null and x.state in ('started','sending')
    and (select state from runs r where r.id=x.run)<>'running' unfinished
  from effects x full join (${toolResults}) t using (run,revision,call)`

// Link a failed generation to its last model outcome before a retry can
// replace runs.error. Keep HTTP status distinct from provider stream faults.
const occurrences = `
with outcomes as (
  select run,created,kind,
    case when data->'overflow'='true'::jsonb then 'error' else data->>'stop' end stop,
    lead(seq) over (partition by run order by seq) next,
    concat_ws(' · ', ${actual},
      case when data->'overflow'='true'::jsonb then 'Input limit exceeded' end,
      case when kind='model.unavailable' then 'Unavailable'
           when data->>'cause'='http' and jsonb_typeof(data->'status')='number' then 'HTTP '||(data->>'status')
           when data->>'cause'='provider' then 'Provider error' end) subject
  from events where kind in ('run.started','run.recovered','run.failed','context.ready',
    'model.started','model.finished','model.unavailable')
), failures as (
  select e.seq,e.run,e.created,
    coalesce(case when r.state='failed' and e.seq=(select max(seq) from events x where x.run=e.run and x.kind='run.failed')
      then r.error end, o.subject) subject
  from events e left join runs r on r.id=e.run left join outcomes o on o.next=e.seq
    and (o.kind='model.unavailable' or (o.kind='model.finished' and o.stop in ('error','aborted','length')))
  where e.kind='run.failed'
)
select 'run.failed' kind,subject,run,created at from failures
union all
select 'model.'||stop,subject,run,created from outcomes
  where kind='model.finished' and stop in ('error','aborted','length')
union all
select 'model.unavailable',${text('model')},e.run,e.created from events e where e.kind='model.unavailable'
union all
select 'model.unfinished',s.model,s.run,s.created from (select run,kind,created,${text('model')} model,
  data->>'generation' generation,
  lead(kind) over (partition by run,data->>'generation',data->>'revision',data->>'attempt' order by seq) next from events
  where kind in ('model.started','model.finished') and run is not null) s join runs r on r.id=s.run
  where s.kind='model.started' and s.next is distinct from 'model.finished'
    and (r.state<>'running' or s.generation<>r.generation::text)
union all
select 'tool.error',tool,run,created from (${toolCalls}) t where error
union all
select 'tool.late',x.tool,e.run,e.created from events e join effects x on x.run=e.run and x.call=e.data->>'call'
  and x.revision::text=e.data->>'revision' where e.kind='tool.late'
union all
select 'tool.unfinished',x.tool,x.run,x.started from effects x join runs r on r.id=x.run
  where x.finished is null and x.state in ('started','sending') and r.state<>'running'
union all
select 'run.recovered',null,e.run,e.created from events e where e.kind='run.recovered'
union all
select 'run.retried',f.subject,s.run,s.created from (select run,kind,created,lag(seq) over (partition by run order by seq) prev
  from events where kind like 'run.%' and run is not null) s join failures f on f.seq=s.prev where s.kind='run.queued'
union all
select 'model.fallback',string_agg(model,' → ' order by first),run,max(last) from (
  select run,data->>'generation' generation,${text('model')} model,min(seq) first,max(created) last
  from events where kind in ('model.started','model.unavailable') and run is not null
    and data->>'phase' is distinct from 'selection'
  group by 1,2,3) s group by run,generation having count(*)>1
union all
select 'model.unchosen',data->>'error',run,created from events where kind='model.selected' and data ? 'error'
union all
select 'context.overflow',${text('model')},run,max(created) from events where kind='context.ready' and run is not null
  group by run,data->>'generation',2 having count(*)>1`

type Occurrence = { kind: CauseKind; subject: string | null; run: string | null; at: Date }
function group(rows: Occurrence[]): Cause[] {
  const causes = new Map<string, Cause & { byRun: Map<string, RunRef> }>()
  for (const o of rows) {
    const key = JSON.stringify([o.kind, o.subject])
    const at = o.at.toISOString()
    const c = causes.get(key) ?? {
      kind: o.kind,
      subject: o.subject,
      count: 0,
      latest: at,
      runs: [],
      byRun: new Map(),
    }
    c.count++
    if (at > c.latest) c.latest = at
    if (o.run) {
      const ref = c.byRun.get(o.run) ?? { run: o.run, at, count: 0 }
      ref.count++
      if (at > ref.at) ref.at = at
      c.byRun.set(o.run, ref)
    }
    causes.set(key, c)
  }
  return [...causes.values()]
    .map(({ byRun, ...c }) => ({
      ...c,
      runs: [...byRun.values()].sort((a, b) => b.at.localeCompare(a.at)),
    }))
    .sort((a, b) => b.latest.localeCompare(a.latest))
}

export type Spend = {
  calls: number
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  reasoning: number
  modelMs: number
  /** Calls whose cost is the amount the provider billed. */
  billed: number
  billedCost: number
  /** Calls priced from Pi's model catalog. */
  estimated: number
  estimatedCost: number
  /** Calls that reported tokens but no price. Pi reports zero for a model without a catalog price. */
  unpriced: number
  /** Calls that recorded no tokens, such as a stopped or rejected request. Pi reports zeros for these. */
  unreported: number
}
export type SpendSlice = Slice
export type RinkUsage = {
  generated: string
  zone: string
  totals: Spend
  models: (Spend & { provider: string | null; model: string | null; actual: string | null })[]
  kinds: SpendSlice[]
  days: SpendSlice[]
}
// Each call lands in exactly one of billed, estimated, unpriced or unreported.
// A zero estimate for reported tokens means the model has no catalog price.
const spend = `count(*)::int calls,coalesce(sum(input),0)::float8 input,coalesce(sum(output),0)::float8 output,
  coalesce(sum(cache_read),0)::float8 "cacheRead",coalesce(sum(cache_write),0)::float8 "cacheWrite",
  coalesce(sum(reasoning),0)::float8 reasoning,coalesce(sum(ms),0)::float8 "modelMs",
  (count(*) filter (where billed and cost is not null))::int billed,
  coalesce(sum(cost) filter (where billed),0)::float8 "billedCost",
  (count(*) filter (where not billed and cost<>0))::int estimated,
  coalesce(sum(cost) filter (where not billed and cost<>0),0)::float8 "estimatedCost",
  (count(*) filter (where input+output+cache_read+cache_write>0 and not (billed and cost is not null)
    and (cost is null or cost=0)))::int unpriced,
  (count(*) filter (where not reported or (input+output+cache_read+cache_write=0
    and not (billed and cost is not null) and coalesce(cost,0)=0)))::int unreported`

/** Model calls made by one Slug's runs, counted once each under the Slug that ran them. */
export async function rinkUsage(db: Query, rink: string, zone = 'UTC'): Promise<RinkUsage> {
  const known = await db.first<{ name: string }>(
    'select name from pg_timezone_names where name=$1',
    [zone],
  )
  const tz = known?.name ?? 'UTC'
  const mine = `${finished}, m as (select * from f where rink=$1)`
  return {
    generated: new Date().toISOString(),
    zone: tz,
    totals: await db.one<Spend>(`${mine} select ${spend} from m`, [rink]),
    models: await db.all(
      `${mine} select provider,model,actual,${spend} from m
       group by provider,model,actual order by count(*) desc,provider,actual`,
      [rink],
    ),
    kinds: await db.all<SpendSlice>(
      `${mine} select kind key,${spend} from m group by kind order by count(*) desc,kind`,
      [rink],
    ),
    days: await db.all<SpendSlice>(
      `${mine} select (created at time zone $2)::date::text key,${spend} from m group by 1 order by 1 desc`,
      [rink, tz],
    ),
  }
}

/** Aggregates saved model, tool and run records. Days follow `zone` when PostgreSQL knows it. */
export async function summary(db: Query, zone = 'UTC'): Promise<Summary> {
  const known = await db.first<{ name: string }>(
    'select name from pg_timezone_names where name=$1',
    [zone],
  )
  const tz = known?.name ?? 'UTC'
  const totals = await db.one<Spend>(`${finished} select ${spend} from f`)
  const stops = await db.all<{ stop: string; n: number }>(
    `${finished} select stop,count(*)::int n from f group by stop`,
  )
  const models = await db.all<Omit<ModelStats, 'stops' | 'latest'> & { latest: Date }>(
    `${finished} select provider,model,actual,${spend},count(distinct run)::int runs,
      ${ms('ms')},percentile_cont(0.5) within group (order by first_ms) "medianFirstMs",max(created) latest
      from f group by provider,model,actual order by count(*) desc,provider,actual`,
  )
  const modelStops = await db.all(
    `${finished} select provider,model,actual,stop,count(*)::int n from f group by provider,model,actual,stop`,
  )
  const tools = await db.all<Omit<ToolStats, 'latest'> & { latest: Date }>(
    `select tool,count(*)::int calls,(count(*) filter (where error))::int errors,count(distinct t.run)::int runs,
       count(ms)::int timed,${ms('ms')},(count(*) filter (where unfinished))::int unfinished,
       coalesce(sum(late),0)::int late,max(created) latest
     from (${toolCalls}) t left join (
       select run,data->>'call' call,data->>'revision' revision,count(*) late from events
       where kind='tool.late' group by 1,2,3
     ) l on l.run=t.run and l.call=t.call and l.revision=t.revision::text
     group by tool order by calls desc,tool`,
  )
  const causes = await db.all<Occurrence>(occurrences)
  const days = await db.all<Slice>(
    `${finished} select (created at time zone $1)::date::text key,${spend} from f group by 1 order by 1 desc`,
    [tz],
  )
  const kinds = await db.all<Slice>(
    `${finished} select kind key,${spend} from f group by kind order by count(*) desc`,
  )
  const rinks = await db.all<Slice>(
    `${finished} select rink key,${spend} from f group by rink order by count(*) desc`,
  )
  const runs = await db.all<{ state: string; n: number }>(
    'select state,count(*)::int n from runs group by state',
  )
  const sameModel = (a: Record<string, unknown>, b: Record<string, unknown>) =>
    a.provider === b.provider && a.model === b.model && a.actual === b.actual
  return {
    generated: new Date().toISOString(),
    zone: tz,
    totals: {
      ...totals,
      stops: Object.fromEntries(stops.map((s) => [s.stop, s.n])),
      toolCalls: tools.reduce((n, t) => n + t.calls, 0),
      toolErrors: tools.reduce((n, t) => n + t.errors, 0),
      runs: Object.fromEntries(runs.map((r) => [r.state, r.n])),
    },
    models: models.map((m) => ({
      ...m,
      latest: m.latest.toISOString(),
      stops: Object.fromEntries(
        modelStops.filter((s) => sameModel(s, m)).map((s) => [s.stop as string, s.n as number]),
      ),
    })),
    tools: tools.map((t) => ({ ...t, latest: t.latest.toISOString() })),
    causes: group(causes),
    days,
    kinds,
    rinks,
  }
}
