import { computerName } from '../computers/name.ts'
import { useState } from 'react'
import { Button, SearchList } from '@ghoul/ui'
import { Monitor } from 'lucide-react'
import type { Computer } from '../../../packages/contracts/index.ts'
import { rinkName } from '../profile/types.ts'
import { locations } from '../computers/Settings.tsx'
import { useApp } from '../client.ts'

export function canUseComputer(c: Computer, rink: string) {
  return c.location !== 'unconfigured' && (c.owner === rink || c.members.includes(rink))
}

export function ComputerPicker({
  members,
  selected,
  choose,
  close,
}: {
  members: string[]
  selected?: string
  choose: (id?: string) => void
  close: () => void
}) {
  const { state, open } = useApp()
  const [query, search] = useState('')
  const choices = state.computers.flatMap((c) => {
    const permitted = state.rinks.filter((r) => members.includes(r.id) && canUseComputer(c, r.id))
    if (!permitted.length) return []
    const detail = [
      locations[c.location],
      c.state,
      ...(members.length > 1 ? permitted.map((r) => rinkName(r, state.rinks)) : []),
    ].join(' · ')
    return [
      {
        id: c.id,
        label: computerName(c, state),
        detail,
        selected: c.id === selected,
        onSelect: () => choose(c.id),
      },
    ]
  })
  const items = [
    {
      id: 'any',
      label: 'Any authorized Computer',
      detail: 'Let each Slug choose',
      selected: !selected,
      onSelect: () => choose(),
    },
    ...choices,
  ]
  const filter = query.trim().toLowerCase()
  return (
    <>
      <SearchList
        label="Find a Computer"
        placeholder="Find a Computer"
        query={query}
        onQuery={search}
        items={items.filter((item) =>
          (item.label + ' ' + item.detail).toLowerCase().includes(filter),
        )}
        empty="No matching Computers."
      />
      {selected && !choices.some((c) => c.id === selected) && (
        <p role="status">
          The previous Computer is unavailable. Choose a different one or clear the selection.
        </p>
      )}
      <footer>
        <Button
          size="small"
          variant="quiet"
          onClick={() => {
            close()
            open('computers', choices.find((c) => c.selected)?.id)
          }}
        >
          <Monitor size={14} />
          Manage Computers
        </Button>
      </footer>
    </>
  )
}
