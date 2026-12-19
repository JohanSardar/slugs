import { useState } from 'react'
import { Switch } from '@ghoul/ui'
import { Clock3 } from 'lucide-react'
import type { Rule } from '../../../packages/contracts/index.ts'
import { describe, useApp } from '../client.ts'
import { setRoutineEnabled, useRoutineSchedule } from './routines.ts'

/** A routine's name, when it runs and its switch. Opening it shows everything else. */
export function RoutineRow({ rule }: { rule: Rule }) {
  const app = useApp()
  const schedule = useRoutineSchedule(rule)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function toggle(enabled: boolean) {
    setBusy(true)
    setError('')
    try {
      await setRoutineEnabled(rule, enabled)
      await app.refresh()
    } catch (cause) {
      setError(describe(cause))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="rk-slug-routine">
      <button
        className="rk-slug-row"
        type="button"
        onClick={() => app.open('slug', rule.slug + '/routines/' + rule.id)}
      >
        <Clock3 size={16} aria-hidden />
        <span>
          {rule.title}
          <small>{schedule}</small>
        </span>
      </button>
      <Switch
        label=""
        aria-label={rule.title}
        checked={rule.enabled}
        disabled={busy}
        onChange={(e) => void toggle(e.target.checked)}
      />
      {error && <p role="alert">{error}</p>}
    </div>
  )
}
