import { computerName } from './computers/name.ts'
import { ChevronRight, Files, Folder, Library, Monitor, Plug, Search } from 'lucide-react'
import type { InstanceState, Lookup, Run } from '../../packages/contracts/index.ts'
import { useApp } from './client.ts'
import { computerAction, describeAction } from './activity/actions.ts'
import { connectionAction } from './accounts/catalog.tsx'

function row(step: Lookup, state: InstanceState) {
  const { tool, where, op, file, account } = step
  const computer = state.computers.find((c) => c.id === account)
  const machine = tool === 'computer' ? state.machines.find((m) => m.id === account) : undefined
  const connection = state.connections.find((c) => c.id === account)
  const source =
    (tool === 'find' && where === 'library') || tool === 'read_file'
      ? 'Library'
      : tool === 'computer'
        ? computer
          ? computerName(computer, state)
          : (machine?.name ?? 'Computer')
        : tool === 'use'
          ? (connection?.name ?? 'Connection')
          : describeAction(tool, { where }, state)
  const icon =
    tool === 'read_file'
      ? Files
      : tool === 'computer'
        ? machine?.folder
          ? Folder
          : Monitor
        : tool === 'use'
          ? Plug
          : where === 'library'
            ? Library
            : Search
  const finished = step.state === 'done' || step.state === 'delivered'
  const detail =
    tool === 'read_file'
      ? (state.files.find((f) => f.file === file)?.name ?? 'Read file')
      : tool === 'find' && where === 'library'
        ? 'File search'
        : tool === 'find'
          ? ''
          : tool === 'computer' && op
            ? computerAction(op)
            : tool === 'use' && op
              ? connectionAction(connection, op)
              : op?.replaceAll('_', ' ') || 'Action'
  const status = finished
    ? ''
    : step.state === 'not_sent'
      ? 'Not sent'
      : step.state === 'error'
        ? 'Failed'
        : step.state === 'declined'
          ? 'Declined'
          : step.state === 'superseded'
            ? 'Superseded'
            : step.state === 'approved'
              ? 'Approved, awaiting execution'
              : step.state === 'waiting'
                ? 'Awaiting approval'
                : step.state === 'unknown'
                  ? 'Outcome unknown'
                  : 'In progress'
  return { source, icon, detail, status, account: connection?.name }
}

/** The compact source links in Journal. The linked run retains each call and its exact result. */
export function Lookups({ run }: { run?: Run }) {
  const { state, open } = useApp()
  if (!run?.lookups?.length) return null
  const entries = new Map<string, ReturnType<typeof row> & { count: number }>()
  for (const item of run.lookups) {
    const key = JSON.stringify(item)
    const saved = entries.get(key)
    if (saved) saved.count++
    else entries.set(key, { ...row(item, state), count: 1 })
  }
  return (
    <div className="rk-lookups" role="group" aria-label="Sources and actions">
      {Array.from(entries, ([key, { source, icon: Icon, account, detail, status, count }]) => (
        <button
          key={key}
          type="button"
          title={[account ?? source, detail, status].filter(Boolean).join(' · ')}
          onClick={() => open('slug', run.slug + '/activity/' + run.id)}
        >
          <Icon size={16} />
          <strong>{source}</strong>
          {(detail || count > 1) && (
            <span>
              {detail}
              {count > 1 && ' × ' + count}
            </span>
          )}
          {status && <span>{status}</span>}
          <ChevronRight size={13} />
        </button>
      ))}
    </div>
  )
}
