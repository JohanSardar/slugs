import type { ReactNode } from 'react'
import { Button } from '@ghoul/ui'
import { ChevronRight, CircleAlert } from 'lucide-react'

export function ProfileNotice({ message, children }: { message: ReactNode; children?: ReactNode }) {
  return (
    <div className="rk-pr-notice">
      <span role="alert">
        <CircleAlert size={14} aria-hidden />
        {message}
      </span>
      {children}
    </div>
  )
}

export function OpenView({
  children,
  label,
  onClick,
}: {
  children: ReactNode
  label?: string
  onClick: () => void
}) {
  return (
    <Button variant="quiet" size="small" data-open-view="" aria-label={label} onClick={onClick}>
      <span>{children}</span>
      <ChevronRight size={14} aria-hidden />
    </Button>
  )
}
