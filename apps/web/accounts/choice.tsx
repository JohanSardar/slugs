import { ActionMenu } from '@ghoul/ui'
import { ChevronDown } from 'lucide-react'

export function ChoiceMenu({
  label,
  value,
  options,
  disabled,
  onChange,
  placeholder,
}: {
  label: string
  value: string
  options: [string, string][]
  disabled?: boolean
  onChange: (value: string) => void
  placeholder?: string
}) {
  return (
    <fieldset className="oa-choice" disabled={disabled}>
      <ActionMenu
        label={label}
        size="small"
        iconOnly={false}
        trigger={
          <>
            <span>{options.find(([id]) => id === value)?.[1] ?? placeholder}</span>
            <ChevronDown size={14} aria-hidden />
          </>
        }
        items={options.map(([id, name]) => ({
          label: name,
          selected: id === value,
          disabled,
          onSelect: () => onChange(id),
        }))}
      />
    </fieldset>
  )
}
