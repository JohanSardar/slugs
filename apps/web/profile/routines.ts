import { useEffect, useReducer } from 'react'
import type { Rule } from '../../../packages/contracts/index.ts'
import { post } from '../client.ts'
import { scheduleText } from './schedule.ts'
import { localTimeZone, timeZoneLabel } from './types.ts'

export function setRoutineEnabled(rule: Rule, enabled: boolean) {
  const { id, title, slug, chat, instruction, trigger, zone, version } = rule
  return post('routines', { id, title, slug, chat, instruction, trigger, zone, enabled, version })
}

// Event routines do not produce a run or a server update at a date boundary.
export function useRoutineStatus(rule: Rule) {
  const [revision, refresh] = useReducer((n: number) => n + 1, 0)
  const now = Date.now()
  const start = rule.starts_at ? Date.parse(rule.starts_at) : -Infinity
  const end = rule.ends_at ? Date.parse(rule.ends_at) : Infinity
  const next = start > now ? start : end > now ? end : Infinity
  useEffect(() => {
    if (!Number.isFinite(next)) return
    // Browsers represent timer delays as signed 32-bit integers.
    const timer = window.setTimeout(refresh, Math.min(next - Date.now(), 0x7fffffff))
    return () => window.clearTimeout(timer)
  }, [next, revision])
  if (!rule.enabled) return 'Paused'
  if (now >= end) return 'Ended'
  if (rule.trigger.startsWith('event:')) {
    if (now < start) return 'Not started'
  } else if (!rule.next_at) {
    return rule.trigger.startsWith('once:') ? 'Already triggered' : 'None scheduled'
  }
}

/** When a routine runs, after anything that keeps it from running. */
export function useRoutineSchedule(rule: Rule) {
  const status = useRoutineStatus(rule)
  const zone = rule.zone === localTimeZone() ? '' : timeZoneLabel(rule.zone)
  return [status, scheduleText(rule), zone].filter(Boolean).join(' · ')
}
