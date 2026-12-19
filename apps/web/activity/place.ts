import { useLayoutEffect, useRef } from 'react'

// Reading position belongs to this window, including horizontally scrolled
// report tables. An updated trace must never pull the reader back to the top.
const positions = new Map<string, { top: number; tables: number[] }>()
export function useReadingPlace(key: string, ready = true) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const panel = ref.current
    if (!panel || !ready) return
    const tables = () => Array.from(panel.querySelectorAll('.rk-md-table'))
    const saved = positions.get(key)
    panel.scrollTop = saved?.top ?? 0
    if (saved) tables().forEach((table, i) => (table.scrollLeft = saved.tables[i] ?? 0))
    return () => {
      positions.set(key, {
        top: panel.scrollTop,
        tables: tables().map((table) => table.scrollLeft),
      })
    }
  }, [key, ready])
  return ref
}

// The history list remounts when a result takes over the panel.
type History = { open: boolean; query: string; kind: string; expanded?: boolean }
const histories = new Map<string, History>()
export function activityPlace(device: string, rink?: string) {
  const key = device + '/' + (rink ?? '')
  let place = histories.get(key)
  if (!place) {
    place = { open: false, query: '', kind: '' }
    histories.set(key, place)
  }
  return place
}
