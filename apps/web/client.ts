import { createContext, useContext, useEffect, useReducer, useState, type ReactNode } from 'react'
import type {
  Chat,
  InstanceState,
  ModelOption,
  Provider,
  Ref,
  Slug,
  Submission,
} from '../../packages/contracts/index.ts'

export class RequestError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export async function api<T = { ok: boolean }>(
  path: string,
  method = 'GET',
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const binary = body instanceof Blob
  const response = await fetch('/api/' + path, {
    method,
    signal,
    credentials: 'same-origin',
    headers:
      body === undefined
        ? undefined
        : { 'Content-Type': binary ? body.type || 'application/octet-stream' : 'application/json' },
    body: binary ? body : JSON.stringify(body),
  })
  if (!response.ok) {
    const reason = await response.json().catch(() => null)
    throw new RequestError(
      response.status,
      reason?.error || response.statusText || 'Could not reach your Instance.',
    )
  }
  return response.json() as Promise<T>
}

export function post<T = { ok: boolean }>(path: string, body: unknown, signal?: AbortSignal) {
  return api<T>(path, 'POST', body, signal)
}
export const deviceZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone
export const submitMessage = (message: Submission) =>
  post('messages', { zone: deviceZone(), ...message })
export function upload(
  file: File,
  chat: string,
  slug: string,
  target?: Ref | { upload: string; base?: Ref; folder?: string },
  signal?: AbortSignal,
) {
  const query = new URLSearchParams({ chat, slug })
  const keyed = target && 'upload' in target
  const base = keyed ? target.base : target
  if (!keyed || !base) query.set('name', file.name)
  if (keyed) {
    query.set('upload', target.upload)
    if (target.folder) query.set('folder', target.folder)
  }
  if (base) {
    query.set('file', base.file)
    query.set('version', String(base.version))
  }
  return post<Ref>('files?' + query, file, signal)
}
export const filePath = (ref: Ref) =>
  '/api/files/' + encodeURIComponent(ref.file) + '/' + ref.version
export const describe = (cause: unknown) =>
  cause instanceof Error ? cause.message : 'Something went wrong.'

/** GETs `path` again when `key` changes and on `retry`, keeping the last answer meanwhile. */
export function useRead<T>(path: string | null, key?: unknown) {
  const [attempt, again] = useReducer((n: number) => n + 1, 0)
  const [read, set] = useState<{ path: string; data?: T; error?: string }>()
  useEffect(() => {
    if (!path) return
    const abort = new AbortController()
    api<T>(path, 'GET', undefined, abort.signal).then(
      (data) => set({ path, data }),
      (cause) => {
        if (!abort.signal.aborted)
          set((last) => ({ ...(last?.path === path && last), path, error: describe(cause) }))
      },
    )
    return () => abort.abort()
  }, [path, key, attempt])
  const current = read?.path === path ? read : undefined
  return {
    data: current?.data,
    error: current?.error,
    retry() {
      set((last) => last && { ...last, error: undefined })
      again()
    },
  }
}

export type View =
  | 'activity'
  | 'slug'
  | 'library'
  | 'computers'
  | 'connections'
  | 'settings'
  | 'diagnostics'
  | 'appearance'
  | 'models'
  | 'devices'
  | 'mind'
  | 'setup'
  | 'routines'
  | 'memory'
  | 'needs'
  | 'search'
  | 'bookmarks'
  | 'new'
  | 'group'
  | 'create'
  | 'context'
export type Catalog = { models: ModelOption[]; providers: Provider[] }
export type Workspace = Catalog & {
  state: InstanceState
  active: Chat
  slug: Slug
  refresh(): Promise<InstanceState | undefined>
  refreshModels(): Promise<void>
  goChat(id: string, message?: string): void
  open(view: View, id?: string, setupDecision?: string): void
  close(): void
  toast(message: string, answer?: string): void
  answerStatus?: { id: string; content: ReactNode }
  attach(ref: Ref, text?: string, source?: { chat: string; name: string; mime: string }): void
}
export const WorkspaceContext = createContext<Workspace | null>(null)
export function useApp() {
  const app = useContext(WorkspaceContext)
  if (!app) throw new Error('Open Slugs first.')
  return app
}
