import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { EventRecord, InstanceState, Run } from '../../packages/contracts/index.ts'
import { api, describe, post, RequestError, type Catalog } from './client.ts'
import { describeAction } from './activity/actions.ts'

type StreamUpdate = Pick<Run, 'id' | 'partial' | 'firstOutput' | 'streamStart' | 'revision'>

// Only the readers of a growing answer need to render each prefix. Key by
// snapshot object, never by ID shared across devices, revisions or windows.
class TextStream {
  text: string
  listeners = new Set<() => void>()
  constructor(text: string) {
    this.text = text
  }
  read = () => this.text
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
}
const textStreams = new WeakMap<Run, TextStream>()
const idle = new TextStream('')
export function usePartial(run?: Run) {
  const stream = (run && textStreams.get(run)) ?? idle
  const text = useSyncExternalStore(stream.subscribe, stream.read)
  return stream === idle ? (run?.partial ?? '') : text
}

function track(run: Run) {
  if (run.state === 'running') textStreams.set(run, new TextStream(run.partial))
  return run
}

function advances(prior: StreamUpdate, update: StreamUpdate, text = prior.partial) {
  if (prior.revision !== update.revision) return update.revision > prior.revision
  if (prior.streamStart !== update.streamStart)
    return BigInt(update.streamStart ?? 0) > BigInt(prior.streamStart ?? 0)
  return !text.startsWith(update.partial)
}

function withStream(run: Run, update?: StreamUpdate) {
  if (!update || run.state !== 'running' || update.revision !== run.revision) return run
  const stream = textStreams.get(run)
  if (!advances(run, update, stream?.text)) return run
  if (
    stream?.text &&
    update.streamStart === run.streamStart &&
    update.firstOutput === run.firstOutput
  ) {
    stream.text = update.partial
    for (const listener of stream.listeners) listener()
    return run
  }
  return { ...run, ...update }
}

export function useInstance() {
  const [state, setState] = useState<InstanceState>()
  const [catalog, setCatalog] = useState<Catalog>({ models: [], providers: [] })
  const [status, setStatus] = useState<'loading' | 'pair' | 'online' | 'offline'>('loading')
  const [error, setError] = useState('')
  const task = useRef<Promise<InstanceState | undefined> | null>(null)
  const again = useRef(false)
  const current = useRef<InstanceState | undefined>(undefined)
  const pending = useRef<Map<string, StreamUpdate> | undefined>(undefined)
  const models = useRef<AbortController | undefined>(undefined)
  const request = useRef<AbortController | undefined>(undefined)
  const refreshModels = useCallback(async () => {
    models.current?.abort()
    const controller = (models.current = new AbortController())
    try {
      const catalog = await api<Catalog>('models', 'GET', undefined, controller.signal)
      if (!controller.signal.aborted) setCatalog(catalog)
    } catch (reason) {
      if (!controller.signal.aborted) throw reason
    }
  }, [])
  const refresh = useCallback(() => {
    if (task.current) {
      again.current = true
      return task.current
    }
    const controller = (request.current = new AbortController())
    const read = async () => {
      try {
        let snapshot: InstanceState
        do {
          again.current = false
          const changes = (pending.current = new Map<string, StreamUpdate>())
          snapshot = await api<InstanceState>('state', 'GET', undefined, controller.signal)
          if (controller.signal.aborted) return
          const sameDevice = current.current?.device === snapshot.device
          if (!sameDevice) {
            models.current?.abort()
            setCatalog({ models: [], providers: [] })
          }
          for (const [i, run] of snapshot.runs.entries())
            snapshot.runs[i] = track(withStream(run, sameDevice ? changes.get(run.id) : undefined))
          current.current = snapshot
          setState(snapshot)
          setStatus('online')
          setError('')
        } while (again.current)
        return snapshot
      } catch (reason) {
        if (controller.signal.aborted) return
        if (reason instanceof RequestError && reason.status === 401) {
          models.current?.abort()
          current.current = undefined
          setState(undefined)
          setCatalog({ models: [], providers: [] })
          setStatus('pair')
        } else {
          setStatus('offline')
          setError(describe(reason))
        }
      } finally {
        if (!controller.signal.aborted) {
          pending.current = undefined
          task.current = null
        }
      }
    }
    task.current = read()
    return task.current
  }, [])
  useEffect(() => {
    void refresh()
    return () => {
      request.current?.abort()
      models.current?.abort()
      task.current = null
    }
  }, [refresh])
  const device = state?.device
  useEffect(() => {
    if (!device) return
    const loadModels = () => void refreshModels().catch((e) => setError(describe(e)))
    loadModels()
    let reconnecting = false
    const feed = new EventSource('/api/events?after=' + current.current!.cursor)
    let closed = false
    const active = () => !closed && current.current?.device === device
    feed.addEventListener('session', (event) => {
      if (!active()) return
      if (event.data !== device) {
        feed.close()
        void refresh()
        return
      }
      if (reconnecting) {
        loadModels()
        void refresh()
      }
      reconnecting = false
      setStatus('online')
    })
    feed.onerror = () => {
      if (!active()) return
      reconnecting = true
      setStatus('offline')
      if (feed.readyState === EventSource.CLOSED) void refresh()
    }
    let paint: number | undefined
    let dirty = 0n
    feed.addEventListener('change', (e) => {
      if (!active()) return
      const change: EventRecord = JSON.parse(e.data)
      if (change.kind === 'models.changed') return loadModels()
      const seq = BigInt(change.seq)
      if (seq <= BigInt(current.current!.cursor)) return
      if (
        change.kind.startsWith('transcript.') ||
        change.kind === 'context.ready' ||
        change.kind === 'model.started' ||
        change.kind === 'model.firstText' ||
        change.kind === 'model.finished'
      )
        return
      dirty = seq
      if (paint === undefined)
        paint = requestAnimationFrame(async () => {
          // A concurrent manual read may already cover the whole burst.
          if (task.current) await task.current
          paint = undefined
          if (active() && dirty > BigInt(current.current!.cursor)) void refresh()
        })
    })
    feed.addEventListener('stream', (e) => {
      if (!active()) return
      const snapshot = current.current!
      let runs: Run[] | undefined
      for (const update of JSON.parse(e.data) as StreamUpdate[]) {
        const prior = pending.current?.get(update.id)
        if (!prior || advances(prior, update)) pending.current?.set(update.id, update)
        const i = snapshot.runs.findIndex((run) => run.id === update.id)
        if (i < 0) continue
        const run = snapshot.runs[i]
        const next = withStream(run, update)
        if (run !== next) {
          runs ??= snapshot.runs.slice()
          runs[i] = track(next)
        }
      }
      if (runs) {
        // Keep open execution histories live without acknowledging a
        // durable change whose snapshot is still outstanding.
        const cursor =
          dirty <= BigInt(snapshot.cursor) && BigInt(e.lastEventId || 0) > BigInt(snapshot.cursor)
            ? e.lastEventId
            : snapshot.cursor
        current.current = { ...snapshot, cursor, runs }
        setState(current.current)
      }
    })
    const sync = () => {
      if (!document.hidden) {
        void refresh()
        loadModels()
      }
    }
    document.addEventListener('visibilitychange', sync)
    window.addEventListener('online', sync)
    return () => {
      closed = true
      feed.close()
      if (paint !== undefined) cancelAnimationFrame(paint)
      document.removeEventListener('visibilitychange', sync)
      window.removeEventListener('online', sync)
    }
  }, [device, refresh, refreshModels])
  async function pair(code: string) {
    const joined = await post<{ device: string; workspace?: string }>('redeem', {
      code: code.trim(),
    })
    // An invitation opens the Workspace it was for.
    if (joined.workspace) writeLocal('rk:' + joined.device + ':workspace', joined.workspace)
    await refresh()
  }
  return { state, status, error, refresh, pair, refreshModels, ...catalog }
}
export type Instance = ReturnType<typeof useInstance>

export function readLocal<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') ?? fallback
  } catch {
    return fallback
  }
}
export function writeLocal(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
    return true
  } catch {
    return false
  }
}
export function useLocal<T>(key: string, fallback: T) {
  const [value, set] = useState<T>(() => readLocal(key, fallback))
  useEffect(() => {
    writeLocal(key, value)
  }, [key, value])
  return [value, set] as const
}
export const running = (r: Run) => !['failed', 'done', 'stopped'].includes(r.state)
// A Check is the review step of its author. Keep its own controls and history.
export function reviewFor(run: Run, state: InstanceState) {
  if (run.state === 'checking')
    return state.runs.findLast((r) => r.kind === 'check' && r.parent === run.id)
}
export function currentWork(runs: Run[]) {
  const active = runs.filter(running)
  const authors = new Set(active.filter((r) => r.state === 'checking').map((r) => r.id))
  return active.filter((r) => r.kind !== 'check' || !r.parent || !authors.has(r.parent))
}
// A Helper's live question is asked by its Rink in a separate follow-up.
export function relatedQuestions(r: Run, state: InstanceState) {
  if (r.kind !== 'helper' || r.state !== 'waiting') return []
  const replies = new Set(
    state.runs
      .filter(
        (row) =>
          row.parent === r.id && row.kind === 'chat' && row.chat === r.chat && row.rink === r.rink,
      )
      .map((row) => row.id),
  )
  return state.decisions.filter((d) => !d.resolved && d.kind === 'answer' && replies.has(d.run))
}
export function workState(r: Run, state: InstanceState) {
  const review = reviewFor(r, state)
  return review && review.state !== 'running' ? review.state : r.state
}
export const verbs: Record<Run['state'], string> = {
  queued: 'Queued',
  running: 'Working',
  waiting: 'Waiting for an answer',
  checking: 'Reviewing the result',
  done: 'Finished',
  failed: 'Couldn’t finish',
  stopped: 'Stopped',
  paused: 'Paused',
}
export function progress(r: Run, state: InstanceState): string {
  if (r.routing && (r.state === 'running' || r.state === 'queued')) return 'Choosing a Rink'
  const review = reviewFor(r, state)
  if (review) {
    if (review.state === 'paused') return 'Review paused'
    if (review.state === 'failed') return 'Review failed'
    if (review.state === 'queued') return 'Review queued'
    if (review.operations?.length || review.progress || review.state === 'waiting')
      return 'Review · ' + progress(review, state)
  }
  const operation = r.operations?.at(-1)
  if (operation)
    return describeAction(operation.tool, undefined, state, operation.op, operation.account)
  if (
    r.state === 'waiting' &&
    state.decisions.some((d) => d.run === r.id && d.kind === 'approval' && !d.resolved)
  )
    return 'Waiting for approval'
  if (r.state === 'running' && !r.progress) {
    if (r.partial) return 'Writing a reply'
    const last = r.lookups?.at(-1)
    if (last) {
      if (last.state === 'not_sent') return 'Action not sent'
      if (last.state === 'error') return 'Last action failed'
      if (last.state === 'declined') return 'Action declined'
      if (last.state === 'unknown') return 'Outcome unknown'
      if (last.tool === 'read_file' && last.state === 'done') {
        const file = state.files.find((f) => f.file === last.file)
        return file ? 'Read ' + file.name : 'Read a file'
      }
      if (last.tool === 'find' && last.state === 'done')
        return (
          'Searched ' +
          (last.where === 'library'
            ? 'the Library'
            : last.where === 'conversation'
              ? 'chat history'
              : (last.where ?? 'sources'))
        )
      const name =
        state.connections.find((c) => c.id === last.account)?.name ??
        state.computers.find((c) => c.id === last.account)?.name ??
        state.machines.find((c) => c.id === last.account)?.name
      if (name && last.state === 'done') return 'Received a result from ' + name
    }
  }
  if (r.verdict === 'uncertain') return 'Review inconclusive'
  if (r.verdict === 'incomplete') return 'Review found missing work'
  return (
    r.error ||
    r.progress ||
    (r.state === 'running' && r.kind === 'check' ? 'Reviewing ' + r.title : verbs[r.state])
  )
}
