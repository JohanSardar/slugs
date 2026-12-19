import { createContext, useContext, type ReactNode } from 'react'
import type {
  Chat,
  InstanceState,
  ModelOption,
  Provider,
  Ref,
  Rink,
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
  rink: string,
  target?: Ref | { upload: string; base?: Ref; folder?: string },
  signal?: AbortSignal,
) {
  const query = new URLSearchParams({ chat, rink })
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

export type View =
  | 'activity'
  | 'rink'
  | 'library'
  | 'computers'
  | 'connections'
  | 'settings'
  | 'diagnostics'
  | 'backups'
  | 'appearance'
  | 'models'
  | 'devices'
  | 'workspaces'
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
  rink: Rink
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
  if (!app) throw new Error('Open a workspace first.')
  return app
}
