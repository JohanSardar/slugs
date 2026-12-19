import type { ReactNode } from 'react'
import './ghoul.css'

/** A label above one control, with optional help below it. */
export function Field({
  label,
  id,
  aside,
  hint,
  children,
}: {
  label: ReactNode
  /** The control's id. Omit when the control names itself. */
  id?: string
  /** Quiet text on the label's line, such as “optional”. */
  aside?: ReactNode
  hint?: ReactNode
  children: ReactNode
}) {
  return (
    <div className="rk-control-field">
      <div className="rk-control-label">
        {id ? <label htmlFor={id}>{label}</label> : <span>{label}</span>}
        {aside && <small>{aside}</small>}
      </div>
      {children}
      {hint && <p>{hint}</p>}
    </div>
  )
}
