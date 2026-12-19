import { useState } from 'react'
import type { Operation } from '../../../packages/computers/service.ts'
import type { ExecResult, Entry } from '../../../packages/computers/providers.ts'
import { describe, post, upload, useApp } from '../client.ts'

export type { Computer } from '../../../packages/contracts/index.ts'

export const endpoint = (id: string) => 'computers/' + encodeURIComponent(id)

export function explain(cause: unknown) {
  return cause instanceof TypeError
    ? 'Could not reach the Instance. Check your connection and the result before retrying.'
    : describe(cause)
}

type Result<T extends Operation['op']> = T extends 'exec'
  ? ExecResult
  : T extends 'list'
    ? { entries: Entry[] }
    : T extends 'screen' | 'read'
      ? { base64: string }
      : object

export function operate<T extends Operation>(id: string, operation: T, signal?: AbortSignal) {
  return post<Result<T['op']>>(endpoint(id) + '/operate', operation, signal)
}

export function fileFromBase64(name: string, base64: string, type = 'application/octet-stream') {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i)
  return new File([bytes], name, { type })
}

export type Attach = (file: File, text?: string) => Promise<void>

type Transfer = { id: string; file: File; text?: string; chat: string; rink: string; title: string }
type Retry = Transfer & { error?: string }

export function useAttach() {
  const { active, rink, attach, refresh, toast } = useApp()
  const [failed, setFailed] = useState<Retry[]>([])
  const dismiss = (item: Transfer) => setFailed((list) => list.filter((f) => f.id !== item.id))
  async function send(item: Transfer) {
    const { file, id, chat, rink, text } = item
    let ref
    try {
      ref = await upload(file, chat, rink, { upload: id })
    } catch (cause) {
      const error = cause instanceof TypeError ? 'Upload not confirmed.' : describe(cause)
      setFailed((list) => [...list.filter((f) => f.id !== id), { ...item, error }])
      return
    }
    dismiss(item)
    attach(ref, text, { chat, name: file.name, mime: file.type })
    await refresh().catch((cause) => toast(explain(cause)))
  }
  // Retry the original bytes and destination, even after switching conversations.
  const add: Attach = (file, text) =>
    send({
      file,
      text,
      id: crypto.randomUUID(),
      chat: active.id,
      rink: rink.id,
      title: active.title,
    })
  function retry(item: Retry) {
    setFailed((list) => list.map((f) => (f === item ? { ...item, error: undefined } : f)))
    void send(item)
  }
  return { attach: add, failed, retry, dismiss }
}
