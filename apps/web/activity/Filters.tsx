import { ActionMenu } from '@ghoul/ui'
import { ChevronDown } from 'lucide-react'
import './pages.css'

export function FilterMenu({
  label,
  options,
  value,
  change,
}: {
  label: string
  options: [string, string][]
  value: string
  change(value: string): void
}) {
  const current = options.find(([id]) => id === value)?.[1] ?? value
  return (
    <ActionMenu
      label={label}
      size="small"
      iconOnly={false}
      trigger={
        <>
          <span title={current}>{current}</span>
          <ChevronDown size={14} aria-hidden />
        </>
      }
      items={options.map(([id, name]) => ({
        label: name,
        selected: id === value,
        onSelect: () => change(id),
      }))}
    />
  )
}
