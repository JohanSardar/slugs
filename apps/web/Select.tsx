import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { ActionMenu } from '@ghoul/ui'
import { ChevronDown } from 'lucide-react'

export type SelectOption<T extends string = string> = {
  value: T
  label: string
  /** Short secondary text on the right of the row, such as a count or a shortcut. */
  detail?: string
  /** A line under the label explaining the choice. */
  description?: string
  icon?: ReactNode
}

type SelectProps<T extends string> = {
  /** The accessible name. Screen readers hear it with the current value. */
  label: string
  value: T
  options: SelectOption<T>[]
  onChange: (value: T) => void
  /** Shown when no option matches the value. */
  placeholder?: string
  /** Stretch the trigger to its container, as in a form. */
  block?: boolean
  size?: 'small' | 'medium'
  disabled?: boolean
}

/**
 * A single-choice dropdown in place of a native select. Ghoul's ActionMenu supplies
 * the keyboard model (arrows, Home and End, type-ahead, Escape), anchoring and
 * focus return; the list is at least as wide as the trigger and checks the value.
 */
export function Select<T extends string>({
  label,
  value,
  options,
  onChange,
  placeholder = 'Choose…',
  block,
  size = 'medium',
  disabled,
}: SelectProps<T>) {
  const box = useRef<HTMLSpanElement>(null)
  // The menu lives beside the trigger, so it inherits the trigger's width from here.
  useLayoutEffect(() => {
    const el = box.current!
    const measure = () => el.style.setProperty('--rk-select-width', el.offsetWidth + 'px')
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  const current = options.find((o) => o.value === value)
  return (
    <span ref={box} className="rk-select" data-block={block || undefined} data-size={size} inert={disabled}>
      <ActionMenu
        label={label}
        iconOnly={false}
        size={size}
        trigger={
          <>
            {current?.icon}
            <span data-slot="value" data-placeholder={!current || undefined}>
              {current?.label ?? placeholder}
            </span>
            <ChevronDown size={14} aria-hidden data-chevron="" />
          </>
        }
        items={options.map((o) => ({
          label: o.label,
          detail: o.detail,
          description: o.description,
          icon: o.icon,
          selected: o.value === value,
          onSelect: () => {
            if (o.value !== value) onChange(o.value)
          },
        }))}
      />
    </span>
  )
}
