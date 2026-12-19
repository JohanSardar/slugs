import { useLayoutEffect, useRef, type ReactNode } from 'react'
import {
  AudioLines,
  BookUser,
  Brain,
  ChartNoAxesColumn,
  ChevronRight,
  Clock3,
  Contact,
  FileText,
  History,
  Layers,
  NotebookPen,
  ScanText,
  Share2,
  SlidersHorizontal,
  SquareTerminal,
  Wrench,
  type LucideIcon,
} from 'lucide-react'
import '../settings/settings.css'

// The row a page was opened from, so Back returns to it. One panel shows at a time.
const opened = new Map<string, string>()

/** Returns keyboard focus, and the scroll position with it, to the row that was opened. */
export function useReturn(rink: string) {
  const list = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const row = opened.get(rink)
    opened.delete(rink)
    if (row && (document.activeElement === document.body || !document.activeElement))
      list.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(row)}"]`)?.focus()
  }, [rink])
  return list
}
export const leaveFrom = (rink: string, row: string) => opened.set(rink, row)

const icons: Record<string, LucideIcon> = {
  'SOUL.md': AudioLines,
  'AGENTS.md': NotebookPen,
  'USER.md': BookUser,
  'MEMORY.md': Brain,
  'TOOLS.md': Wrench,
  'HEARTBEAT.md': Clock3,
  memory: Layers,
  models: SlidersHorizontal,
  sharing: Share2,
  contacts: Contact,
  capabilities: SquareTerminal,
  context: ScanText,
  usage: ChartNoAxesColumn,
  history: History,
}

/** A row that opens another page. */
export function LinkRow({
  id,
  title,
  description,
  value,
  onOpen,
}: {
  /** Names the row so that Back can return to it. */
  id: string
  title: ReactNode
  description?: ReactNode
  value?: ReactNode
  onOpen: () => void
}) {
  const Icon = Object.hasOwn(icons, id) ? icons[id] : FileText
  return (
    <button type="button" className="rk-setting rk-setting-link" data-row={id} onClick={onOpen}>
      <Icon size={16} className="rk-setting-icon" aria-hidden />
      <span className="rk-setting-text">
        <strong>{title}</strong>
        {description && <small>{description}</small>}
      </span>
      {value && <small className="rk-setting-value">{value}</small>}
      <ChevronRight size={14} aria-hidden />
    </button>
  )
}
