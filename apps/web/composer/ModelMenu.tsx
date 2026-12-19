import { useState, type ReactNode } from 'react'
import { Button, Popover, SearchList } from '@ghoul/ui'
import { ChevronDown, Cpu, Plus } from 'lucide-react'
import type { Catalog } from '../client.ts'
import { modelProvider } from '../../../packages/contracts/index.ts'

type Options = Catalog & {
  selected: string
  controls?: ReactNode
  onSelect(id: string): void
  customize(): void
}

/** Connected models under their provider, with the settings for the current one below. */
export function ModelMenu({
  models,
  providers,
  selected,
  controls,
  onSelect,
  customize,
  close,
}: Options & { close(): void }) {
  const [query, setQuery] = useState('')
  const needle = query.trim().toLowerCase()
  const names = new Map(providers.map((p) => [p.id, p.name]))
  // Providers keep the catalog's order.
  const groups = Map.groupBy(models, (m) => m.provider)
  const items = [...groups].flatMap(([provider, list]) => {
    const name = names.get(provider) ?? provider
    return list
      .filter((m) => (m.name + ' ' + m.id + ' ' + name).toLowerCase().includes(needle))
      .map((m, i) => ({
        id: m.id,
        label: m.name,
        detail: name,
        icon: (
          <span data-model-group="" aria-hidden>
            {i === 0 && name}
          </span>
        ),
        selected: m.id === selected,
        onSelect: () => {
          onSelect(m.id)
          close()
        },
      }))
  })
  return (
    <>
      <SearchList
        label="Find a model"
        placeholder="Find a model or provider"
        query={query}
        onQuery={setQuery}
        empty="No connected model matches."
        items={items}
      />
      {controls}
      <footer>
        <Button
          size="small"
          variant="quiet"
          onClick={() => {
            close()
            customize()
          }}
        >
          <Plus size={14} /> Manage providers
        </Button>
      </footer>
    </>
  )
}

export function ModelButton(options: Options) {
  const { models, providers, selected } = options
  const current = models.find((m) => m.id === selected)
  const missing = !current && providers.length > 0 && modelProvider(selected) === 'local'
  const name = current?.name || selected.slice(selected.indexOf('/') + 1) || 'Choose model'
  const description = missing ? name + ' · Local model unavailable' : name
  return (
    <Popover
      label="Choose model"
      align="end"
      trigger={(props) => (
        <Button
          {...props}
          variant="quiet"
          size="small"
          data-model=""
          title={description}
          aria-description={description}
        >
          <Cpu size={17} data-model-icon="" />
          <span>
            {name}
            {missing && ' · Unavailable'}
          </span>
          <ChevronDown size={13} />
        </Button>
      )}
    >
      {(close) => <ModelMenu {...options} close={close} />}
    </Popover>
  )
}
