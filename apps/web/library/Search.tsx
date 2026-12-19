import { slugNameById } from '../profile/types.ts'
import { useEffect, useState } from 'react'
import type { Ref } from '../../../packages/contracts/index.ts'
import { describe, post, useApp } from '../client.ts'
import { kindOf, type Entry } from './kinds.ts'

type Response = { matches: (Ref & { terms: string[] })[]; unavailable: Ref[] }
const key = (row: Ref) => row.file + ':' + row.version

export function useSearch(query: string, list: Entry[]) {
  const { state } = useApp()
  const [attempt, retry] = useState(0)
  const [result, setResult] = useState<{
    request: string
    hits?: Map<string, string[]>
    error?: string
  }>()
  // Match word separators in both file names and contents. Preserve literal
  // hyphens in queries such as "-1" and "--help".
  const terms = query.replace(/(?<=[\p{L}\p{N}])-(?=[\p{L}\p{N}])/gu, ' ')
  const words = terms.toLowerCase().split(/\s+/).filter(Boolean)
  // Activity updates replace state even when the searchable versions haven't changed.
  const request = words.length
    ? JSON.stringify([terms, list.map((e) => [e.file, e.name, e.latest.version]), attempt])
    : ''
  useEffect(() => {
    if (!request) return
    const controller = new AbortController()
    const { signal } = controller
    post<Response>('files/search', { query: terms }, signal).then(
      ({ matches, unavailable }) => {
        if (!signal.aborted)
          setResult({
            request,
            hits: new Map(matches.map((row) => [key(row), row.terms])),
            error: unavailable.length ? 'Some versions couldn’t be read.' : undefined,
          })
      },
      (cause) => {
        if (!signal.aborted) setResult({ request, error: describe(cause) })
      },
    )
    return () => controller.abort()
  }, [request, terms])
  const current = result?.request === request ? result : undefined
  const searching = !!request
  const results = searching
    ? list
        .flatMap((entry) => {
          const metadata = [
            entry.name,
            entry.folder,
            state.chats.find((c) => c.id === entry.chat)?.title,
            slugNameById(entry.slug, state.slugs),
          ]
            .join(' ')
            .toLowerCase()
          return entry.versions.flatMap((row) => {
            const kind = kindOf(row)
            const hits = current?.hits?.get(key(row))
            const missing = words.filter((word) => !metadata.includes(word) && !kind.includes(word))
            if (missing.length && !missing.every((word) => hits?.includes(word))) return []
            return [{ entry, row, content: !!hits }]
          })
        })
        .sort((a, b) => b.row.created.localeCompare(a.row.created))
    : []
  return {
    searching,
    results,
    busy: !!request && !current,
    error: current?.error,
    retry: () => retry((n) => n + 1),
  }
}
