import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { IconButton } from '@ghoul/ui'
import { ArrowLeft } from 'lucide-react'

/** One page inside the Slug panel. Its back button always names where it leads. */
export function PanelPage({
  title,
  back,
  onBack,
  action,
  flush,
  children,
}: {
  title: string
  /** Omit on a tab's own first page. */
  back?: string
  onBack?: () => void
  action?: ReactNode
  /** The content manages its own padding and scrolling. */
  flush?: boolean
  children: ReactNode
}) {
  const button = useRef<HTMLButtonElement>(null)
  // The control that opened this page is gone. Continue from the way back.
  useLayoutEffect(() => {
    if (document.activeElement === document.body) button.current?.focus({ preventScroll: true })
  }, [])
  return (
    <div className="rk-pr-body">
      {back && (
        <div className="rk-page-head">
          <IconButton
            ref={button}
            label={'Back to ' + back}
            title={'Back to ' + back}
            size="small"
            variant="quiet"
            onClick={onBack}
          >
            <ArrowLeft size={16} aria-hidden />
          </IconButton>
          <h2 title={title}>{title}</h2>
          {action}
        </div>
      )}
      {flush ? children : <div className="rk-page-scroll">{children}</div>}
    </div>
  )
}
