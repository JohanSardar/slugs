import { memo, useMemo, useRef, useState } from 'react'
import { Button } from '@ghoul/ui'
import { ChevronRight } from 'lucide-react'
import { ChoiceMenu } from './choice.tsx'
import { AppMark } from './mark.tsx'
import { catalog } from '../../../packages/connectors/catalog.ts'
import {
  categories,
  catalogSearch,
  type CatalogEntry,
} from '../../../packages/connectors/catalog-types.ts'
import type { Connection } from '../../../packages/contracts/index.ts'
import { actionName } from '../../../packages/contracts/connections.ts'
import { SearchField } from '../SearchField.tsx'

type Category = keyof typeof categories | ''

// A client Slugs ships with a secret accepts only loopback callbacks.
const connectable = (entry: CatalogEntry) =>
  !entry.client ||
  !!entry.client.relay ||
  !entry.client.secret ||
  ['localhost', '127.0.0.1'].includes(location.hostname)

export function catalogEntry(url: string | null) {
  return url ? catalog.find((entry) => entry.url === url) : undefined
}

export function matches(account: Connection, entry: CatalogEntry) {
  return account.kind === 'mcp' && account.url === entry.url
}

/** A connected tool in plain words, from the server's title when it gives one. */
export function connectionAction(account: Connection | undefined, tool: string) {
  const action = account?.capabilities.find((c) => c.name === tool) ?? { name: tool }
  return actionName(action, catalogEntry(account?.url ?? null)?.id ?? account?.name)
}

export function status(account: Connection) {
  if (account.error) return 'Needs attention'
  if (!account.capabilities.length) return 'No actions'
  return 'Connected'
}

const Card = memo(function Card({
  entry,
  label,
  open,
}: {
  entry: CatalogEntry
  label?: string
  open: (entry: CatalogEntry) => void
}) {
  return (
    <button type="button" className="oa-app" onClick={() => open(entry)}>
      <AppMark {...entry} />
      <span className="oa-grow">
        <strong>{entry.name}</strong>
        {label && <small>{label}</small>}
      </span>
      <ChevronRight size={15} aria-hidden />
    </button>
  )
})

export function Catalog({
  accounts,
  open,
}: {
  accounts: Connection[]
  open: (entry: CatalogEntry) => void
}) {
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<Category>('')
  const search = useRef<HTMLInputElement>(null)
  const grid = useRef<HTMLDivElement>(null)
  const items = useMemo(() => {
    const matches = catalogSearch(query)
    return catalog.filter(
      (entry) => connectable(entry) && (!category || entry.category === category) && matches(entry),
    )
  }, [query, category])
  const primary = ['', 'productivity', 'communication', 'developer', 'finance'] as const
  const more = Object.entries(categories).filter(([id]) => !primary.some((key) => key === id))
  return (
    <section className="oa-stack oa-catalog" aria-label="App catalog">
      <SearchField
        label="Search apps"
        inputRef={search}
        value={query}
        onChange={setQuery}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return
          if (event.key === 'ArrowDown') {
            event.preventDefault()
            grid.current?.querySelector('button')?.focus()
          }
          if (event.key === 'Enter' && items[0]) {
            event.preventDefault()
            open(items[0])
          }
        }}
      />
      <div className="oa-line oa-filters" role="group" aria-label="Category" data-glide>
        {primary.map((id) => (
          <Button
            key={id}
            variant="quiet"
            size="small"
            aria-pressed={category === id}
            onClick={() => setCategory(id)}
          >
            {id ? categories[id] : 'All apps'}
          </Button>
        ))}
        <div data-active={more.some(([id]) => id === category)}>
          <ChoiceMenu
            label="More categories"
            options={more}
            value={category}
            placeholder="More"
            onChange={(id) => setCategory(id as Category)}
          />
        </div>
      </div>
      <small role="status">
        {items.length
          ? items.length + (items.length === 1 ? ' app' : ' apps')
          : 'No matching apps. Try another search or category.'}
      </small>
      <div
        className="oa-grid oa-gallery"
        ref={grid}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
          event.preventDefault()
          const card = event.target as HTMLButtonElement
          const next =
            event.key === 'ArrowDown' ? card.nextElementSibling : card.previousElementSibling
          if (next instanceof HTMLElement) next.focus()
          else if (event.key === 'ArrowUp') search.current?.focus()
        }}
      >
        {items.map((entry) => {
          const linked = accounts.filter((account) => matches(account, entry))
          const ready = linked.find((account) => status(account) === 'Connected')
          const label = ready ? 'Connected' : linked.length ? status(linked[0]) : undefined
          return <Card key={entry.id} entry={entry} label={label} open={open} />
        })}
      </div>
    </section>
  )
}
