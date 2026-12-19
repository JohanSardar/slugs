import { ChevronRight } from 'lucide-react'
import { useId, useState, type ReactNode } from 'react'

export interface DisclosureProps {
  summary: ReactNode
  children: ReactNode
  defaultOpen?: boolean
  open?: boolean
  onOpenChange?: (open: boolean) => void
  className?: string
  summaryClassName?: string
  bodyClassName?: string
  trailing?: ReactNode
}

/**
 * Quiet, animated collapsible section. Replaces native <details>/<summary>
 * so disclosures match every theme and expand smoothly with motion.css tokens.
 */
export function Disclosure({
  summary,
  children,
  defaultOpen = false,
  open,
  onOpenChange,
  className,
  summaryClassName,
  bodyClassName,
  trailing,
}: DisclosureProps) {
  const [uncontrolled, setUncontrolled] = useState(defaultOpen)
  const isOpen = open ?? uncontrolled
  const panelId = useId()

  function toggle() {
    const next = !isOpen
    if (open === undefined) setUncontrolled(next)
    onOpenChange?.(next)
  }

  return (
    <div
      className={className ? `rk-gh-disclosure ${className}` : 'rk-gh-disclosure'}
      data-open={isOpen ? '' : undefined}
    >
      <button
        type="button"
        className={
          summaryClassName
            ? `rk-gh-disclosure-trigger ${summaryClassName}`
            : 'rk-gh-disclosure-trigger'
        }
        aria-expanded={isOpen}
        aria-controls={panelId}
        onClick={toggle}
      >
        <ChevronRight className="rk-gh-disclosure-chevron" size={14} aria-hidden="true" />
        <span className="rk-gh-disclosure-label">{summary}</span>
        {trailing ? <span className="rk-gh-disclosure-trailing">{trailing}</span> : null}
      </button>
      <div
        id={panelId}
        className="rk-gh-disclosure-region"
        aria-hidden={!isOpen}
        inert={!isOpen ? true : undefined}
      >
        <div
          className={
            bodyClassName ? `rk-gh-disclosure-body ${bodyClassName}` : 'rk-gh-disclosure-body'
          }
        >
          {children}
        </div>
      </div>
    </div>
  )
}
