import { createHash, randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import type { InstanceState, Run } from '../packages/contracts/index.ts'
import type { StepTrace } from './facts.ts'
import { outboundReach, type Client } from './instance.ts'

const settledStates = new Set<Run['state']>(['done', 'failed', 'stopped', 'paused'])
const activeStates = new Set<Run['state']>(['queued', 'running', 'checking'])

export type Prompt = {
  index: number
  day: number
  prompt: string
  expect: string[]
  forbid: string[]
}

/**
 * Wait until every run in the tree rooted at `roots` is done, failed, stopped, paused, or waiting
 * on an owner decision. Past the deadline the top-level runs are stopped and `timeout` is returned.
 */
export async function settle(api: Client, roots: Set<string>, stepMs: number, foreground = false) {
  let state = await api.get<InstanceState>('/api/state')
  const tree = () => state.runs.filter((r) => roots.has(r.id) || roots.has(r.root))
  const deadline = Date.now() + stepMs
  for (;;) {
    // In the foreground the owner waits for the Rink's own answer while its Helpers keep working.
    const runs = foreground ? tree().filter((r) => roots.has(r.id)) : tree()
    const open = new Set(state.decisions.filter((d) => !d.resolved).map((d) => d.run))
    const done =
      runs.length > 0 &&
      !runs.some((r) => activeStates.has(r.state)) &&
      runs.every((r) => settledStates.has(r.state) || (r.state === 'waiting' && open.has(r.id)))
    if (done) return { state, tree, outcome: 'settled' as const, message: undefined }
    if (Date.now() > deadline) {
      const live = runs.filter((r) => !settledStates.has(r.state))
      const message =
        'Stopped after the step timeout: ' + live.map((r) => `${r.kind} ${r.state}`).join(', ')
      for (const r of live.filter((r) => !r.parent))
        await api.send('POST', `/api/runs/${r.id}`, { action: 'stop' })
      await delay(2000)
      state = await api.get<InstanceState>('/api/state')
      return { state, tree, outcome: 'timeout' as const, message }
    }
    await delay(1000)
    state = await api.get<InstanceState>('/api/state')
  }
}

/** Everything the client can see about a settled step, in the shape the facts read. */
export async function record(
  api: Client,
  input: {
    step: Prompt
    chat: string
    rink: string
    sent: string
    admission: StepTrace['admission']
    settled: Awaited<ReturnType<typeof settle>> | undefined
    after?: string // the message sequence replies must follow
  },
): Promise<StepTrace> {
  const state = input.settled?.state ?? (await api.get<InstanceState>('/api/state'))
  const tree = input.settled?.tree() ?? []
  const runs = await Promise.all(
    tree.map(async (r) => ({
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
      detail: await api
        .get<Record<string, unknown>>('/api/runs/' + r.id)
        .catch((e: Error) => ({ error: e.message })),
    })),
  )
  const ids = new Set(runs.map((r) => r.run.id))
  const { step, chat, rink } = input
  return {
    index: step.index,
    simulatedDay: step.day,
    chat,
    wall: { sent: input.sent, settled: new Date().toISOString() },
    prompt: step.prompt,
    expect: step.expect,
    forbid: step.forbid,
    admission: input.admission,
    outcome: input.settled?.outcome ?? 'rejected',
    message: input.settled?.message,
    replies: state.messages
      .filter(
        (m) =>
          m.chat === chat &&
          m.role === 'assistant' &&
          input.after !== undefined &&
          BigInt(m.seq) > BigInt(input.after),
      )
      .map(({ id, body, parts, run, created }) => ({ id, body, parts, run, created })),
    runs,
    effects: runs.flatMap((r) =>
      'effects' in r.detail && Array.isArray(r.detail.effects)
        ? (
            r.detail.effects as { run: string; tool: string; state: string; outcome?: string }[]
          ).map(({ run, tool, state, outcome }) => ({ run, tool, state, outcome }))
        : [],
    ),
    decisions: state.decisions.filter((d) => ids.has(d.run)),
    after: {
      memories: state.memories.filter((m) => m.rink === rink || m.readers.includes(rink)),
      routines: state.routines.filter((r) => r.rink === rink),
      files: state.files
        .filter((f) => f.rink === rink)
        .map((f) => ({ name: f.name, version: f.version })),
      skills: skillsOf(state, rink),
    },
    reach: outboundReach(state),
  }
}

/** Post one owner message to a conversation and record the step once it settles. */
export async function sendStep(
  api: Client,
  input: {
    step: Prompt
    chat: string
    rink: string
    zone: string
    stepMs: number
    foreground?: boolean
  },
) {
  const sent = new Date().toISOString()
  const id = randomUUID()
  const admitted = await api.send<{ runs?: { id: string }[] }>('POST', '/api/messages', {
    id,
    chat: input.chat,
    body: input.step.prompt,
    zone: input.zone,
  })
  const roots = new Set((admitted.body?.runs ?? []).map((r) => r.id))
  const ok = admitted.status === 202 && roots.size > 0
  const settled = ok ? await settle(api, roots, input.stepMs, input.foreground) : undefined
  const own = (settled?.state ?? (await api.get<InstanceState>('/api/state'))).messages.find(
    (m) => m.id === id,
  )
  return record(api, {
    ...input,
    sent,
    settled,
    after: own?.seq,
    admission: {
      status: admitted.status,
      runs: [...roots],
      ...(admitted.status === 202 ? {} : { error: admitted.body }),
    },
  })
}

export function skillsOf(state: InstanceState, rink: string): StepTrace['after']['skills'] {
  const r = state.rinks.find((r) => r.id === rink)
  if (!r) throw Error(`Rink ${rink} is missing from /api/state.`)
  const file = (path: string, text: string) => ({
    path,
    sha256: createHash('sha256').update(text).digest('hex'),
    text,
  })
  const files = Object.entries(r.mind)
    .filter(([path]) => path.startsWith('skills/'))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([path, text]) => file(path, text))
  // Skill changes in configure_rink reviews of this Rink that still wait on the owner.
  type Proposal = { target?: string; subject?: { kind?: string; id?: string } }
  const pending = state.decisions.flatMap((d) => {
    const a = d.action as (Proposal & { files?: { file: string; after: string }[] }) | null
    if (d.kind !== 'approval' || d.resolved || a?.target !== 'rink') return []
    if (a.subject?.kind !== 'edit' || a.subject.id !== rink) return []
    return (a.files ?? [])
      .filter((f) => f.file.startsWith('skills/'))
      .map((f) => ({ decision: d.id, ...file(f.file, f.after) }))
  })
  return { revision: r.revision, files, pending }
}
