import { rinkName, rinkNameById } from '../profile/types.ts'
import { conversationKind } from '../conversationKind.ts'
import { useEffect, useState } from 'react'
import { FilterMenu } from '../activity/Filters.tsx'
import { Button } from '@ghoul/ui'
import { DateField, Field } from '../ghoul/index.ts'
import type { Ref } from '../../../packages/contracts/index.ts'
import { describe, post, useApp } from '../client.ts'
import { kindOf, type Entry } from './kinds.ts'

export const emptyFilters = { rink: '', chat: '', type: '', from: '', to: '' }
type Filters = typeof emptyFilters
type Response = { matches: (Ref & { terms: string[] })[]; unavailable: Ref[] }
const key = (row: Ref) => row.file + ':' + row.version

export function useSearch(query: string, list: Entry[], filters: Filters) {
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
  const searching = !!request || Object.values(filters).some(Boolean)
  const results = searching
    ? list
        .flatMap((entry) => {
          if (
            (filters.rink && filters.rink !== entry.rink) ||
            (filters.chat && filters.chat !== entry.chat)
          )
            return []
          const metadata = [
            entry.name,
            entry.folder,
            state.chats.find((c) => c.id === entry.chat)?.title,
            rinkNameById(entry.rink, state.rinks),
          ]
            .join(' ')
            .toLowerCase()
          return entry.versions.flatMap((row) => {
            const kind = kindOf(row)
            if (filters.type && filters.type !== kind) return []
            const date = new Date(row.created)
            const day = [
              date.getFullYear(),
              String(date.getMonth() + 1).padStart(2, '0'),
              String(date.getDate()).padStart(2, '0'),
            ].join('-')
            if ((filters.from && day < filters.from) || (filters.to && day > filters.to)) return []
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

export function SearchFilters({
  list,
  value,
  change,
}: {
  list: Entry[]
  value: Filters
  change(next: Filters): void
}) {
  const { state } = useApp()
  const kinds = [...new Set(list.flatMap((entry) => entry.versions.map(kindOf)))].sort()
  return (
    <div className="rk-lib-filters">
      <FilterMenu
        label="Rink"
        value={value.rink}
        change={(rink) => change({ ...value, rink })}
        options={[
          ['', 'All Rinks'],
          ...state.rinks.map((r): [string, string] => [r.id, rinkName(r, state.rinks)]),
        ]}
      />
      <FilterMenu
        label="Conversation"
        value={value.chat}
        change={(chat) => change({ ...value, chat })}
        options={[
          ['', 'All conversations'],
          ...state.chats.map((c): [string, string] => [
            c.id,
            c.title + ' · ' + conversationKind(c),
          ]),
        ]}
      />
      <FilterMenu
        label="File type"
        value={value.type}
        change={(type) => change({ ...value, type })}
        options={[
          ['', 'All types'],
          ...kinds.map((k): [string, string] => [
            k,
            k === 'pdf' ? 'PDF' : k[0].toUpperCase() + k.slice(1),
          ]),
        ]}
      />
      <Button size="small" variant="quiet" onClick={() => change(emptyFilters)}>
        Clear filters
      </Button>
      {/* Picking a date past the other end starts the range again from there. */}
      <Field label="From">
        <DateField
          label="From"
          value={value.from}
          onChange={(from) =>
            change({ ...value, from, to: value.to && value.to < from ? '' : value.to })
          }
        />
      </Field>
      <Field label="Through">
        <DateField
          label="Through"
          value={value.to}
          onChange={(to) => change({ ...value, to, from: value.from > to ? '' : value.from })}
        />
      </Field>
    </div>
  )
}
