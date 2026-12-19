import { useRef, type KeyboardEvent, type Ref } from 'react'
import { Search, X } from 'lucide-react'

type SearchFieldProps = {
  /** The accessible name, also used as the placeholder when none is given. */
  label: string
  value: string
  onChange: (value: string) => void
  placeholder?: string
  autoFocus?: boolean
  onKeyDown?: (event: KeyboardEvent<HTMLInputElement>) => void
  inputRef?: Ref<HTMLInputElement>
}

/**
 * The one search field for Rinkie screens: a flat rounded field with a muted,
 * unframed icon, a neutral focus ring and a clear button. Escape clears the text
 * first; the next Escape reaches the surrounding view. Use SearchList from Ghoul
 * when the field filters a list that arrow keys move through.
 */
export function SearchField({
  label,
  value,
  onChange,
  placeholder,
  autoFocus,
  onKeyDown,
  inputRef,
}: SearchFieldProps) {
  const own = useRef<HTMLInputElement>(null)
  return (
    <div className="rk-search-field">
      <Search size={15} aria-hidden />
      <input
        ref={(el) => {
          own.current = el
          if (typeof inputRef === 'function') inputRef(el)
          else if (inputRef) inputRef.current = el
        }}
        type="search"
        aria-label={label}
        placeholder={placeholder ?? label}
        autoComplete="off"
        spellCheck={false}
        enterKeyHint="search"
        autoFocus={autoFocus}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && value && !e.nativeEvent.isComposing) {
            e.preventDefault()
            e.stopPropagation()
            onChange('')
          }
          onKeyDown?.(e)
        }}
      />
      {value && (
        <button
          type="button"
          aria-label="Clear search"
          title="Clear"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            onChange('')
            own.current?.focus()
          }}
        >
          <X size={14} aria-hidden />
        </button>
      )}
    </div>
  )
}
