import { useState, type ReactNode } from 'react'
import { Button, Popover, SearchList, type PopoverProps } from '@ghoul/ui'
import { ChevronDown } from 'lucide-react'

type Trigger = Parameters<PopoverProps['trigger']>[0]

/** The shared Select trigger, for a popover that holds a searchable list. */
export function PickerButton({
  popover,
  children,
  label,
  block,
  busy,
  title,
  id,
  icon,
  size = 'small',
}: {
  popover: Trigger
  children: ReactNode
  icon?: ReactNode
  size?: 'small' | 'medium'
  label: string
  block?: boolean
  busy?: boolean
  title?: string
  id?: string
}) {
  return (
    <span className="rk-select" data-size={size} data-block={block || undefined}>
      <Button
        {...popover}
        id={id}
        size={size}
        variant="quiet"
        aria-label={label}
        aria-busy={busy || undefined}
        title={title}
      >
        {icon}
        <span data-slot="value">{children}</span>
        <ChevronDown size={14} aria-hidden data-chevron="" />
      </Button>
    </span>
  )
}

export type PickerOption = { value: string; label: string; detail?: string; icon?: ReactNode }

/** A dropdown with a search field, for lists too long to scan. */
export function SearchPicker({
  label,
  value,
  options,
  onChange,
  placeholder = 'Choose',
  searchPlaceholder,
  empty = 'Nothing matches.',
  block,
  id,
  align = 'start',
  size,
}: {
  label: string
  value: string
  options: readonly PickerOption[]
  onChange: (value: string) => void
  placeholder?: string
  searchPlaceholder?: string
  empty?: string
  block?: boolean
  id?: string
  align?: 'start' | 'end'
  size?: 'small' | 'medium'
}) {
  const [query, setQuery] = useState('')
  const current = options.find((o) => o.value === value)
  const needle = query.trim().toLowerCase()
  return (
    <Popover
      label={label}
      align={align}
      trigger={(props) => (
        <PickerButton
          popover={props}
          id={id}
          block={block}
          size={size}
          icon={current?.icon}
          label={label + ', ' + (current?.label ?? placeholder)}
        >
          {current?.label ?? placeholder}
        </PickerButton>
      )}
    >
      {(close) => (
        <SearchList
          label={label}
          placeholder={searchPlaceholder ?? 'Find ' + label.toLowerCase()}
          query={query}
          onQuery={setQuery}
          empty={empty}
          items={options
            .filter((o) => (o.label + ' ' + (o.detail ?? '')).toLowerCase().includes(needle))
            .map((o) => ({
              id: o.value || '\u0000empty',
              label: o.label,
              detail: o.detail,
              icon: o.icon,
              selected: o.value === value,
              onSelect: () => {
                setQuery('')
                close()
                if (o.value !== value) onChange(o.value)
              },
            }))}
        />
      )}
    </Popover>
  )
}
