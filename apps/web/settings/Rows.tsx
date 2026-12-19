import { useId, type ReactNode } from 'react'
import './settings.css'

/** A label and description beside the control that changes it. */
export function SettingRow({
  title,
  description,
  children,
  id,
}: {
  title: ReactNode
  description?: ReactNode
  children?: ReactNode
  id?: string
}) {
  return (
    <div className="rk-setting">
      <div className="rk-setting-text">
        <strong id={id}>{title}</strong>
        {description && <small>{description}</small>}
      </div>
      {children && <div className="rk-setting-control">{children}</div>}
    </div>
  )
}

export function SettingGroup({
  title,
  description,
  action,
  children,
}: {
  title: string
  description?: ReactNode
  action?: ReactNode
  children: ReactNode
}) {
  const id = useId()
  return (
    <section className="rk-setting-group" aria-labelledby={id}>
      <div className="rk-setting-group-head">
        <div>
          <h3 id={id}>{title}</h3>
          {description && <p>{description}</p>}
        </div>
        {action}
      </div>
      <div className="rk-setting-list">{children}</div>
    </section>
  )
}
