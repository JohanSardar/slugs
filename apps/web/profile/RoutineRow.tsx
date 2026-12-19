import { useState } from 'react'
import { Switch } from '@ghoul/ui'
import { Clock3 } from 'lucide-react'
import type { Rule } from '../../../packages/contracts/index.ts'
import { describe, useApp } from '../client.ts'
import { setRoutineEnabled, useRoutineSchedule } from './routines.ts'

/** A routine's name, when it runs and its switch. Opening it shows everything else. */
export function RoutineRow({
  rule,
  onOpen,
  size = 16,
}: {
  rule: Rule
  onOpen?: () => void
  size?: number
}) {
  const app = useApp()
  const schedule = useRoutineSchedule(rule)
  const [pending, setPending] = useState<boolean>()
  const [error, setError] = useState('')
  async function toggle(enabled: boolean) {
    setPending(enabled)
    setError('')
    try {
      await setRoutineEnabled(rule, enabled)
      await app.refresh()
    } catch (cause) {
      setError(describe(cause))
    } finally {
      setPending(undefined)
    }
  }
  return (
    <div className="rk-slug-routine">
      <button
        className="rk-slug-row"
        type="button"
        onClick={onOpen ?? (() => app.open('slug', rule.slug + '/routines/' + rule.id))}
      >
        <Clock3 size={size} aria-hidden />
        <span>
          {rule.title}
          <small>{schedule}</small>
        </span>
      </button>
      <Switch
        label=""
        aria-label={rule.title}
        checked={pending ?? rule.enabled}
        disabled={pending !== undefined}
        onChange={(e) => void toggle(e.target.checked)}
      />
      {error && <p role="alert">{error}</p>}
    </div>
  )
}
