import { computerName } from './computers/name.ts'
import { ChevronRight, Files, Folder, Library, Monitor, Plug, Search, Terminal } from 'lucide-react'
import type { InstanceState, Lookup, Run } from '../../packages/contracts/index.ts'
import { useApp } from './client.ts'
import { computerAction, describeAction } from './activity/actions.ts'

const services: Record<string, [string, string, string]> = {
  drive_upload: ['Google Drive', 'drive.png', 'Saved file'],
  drive_download: ['Google Drive', 'drive.png', 'Saved to Library'],
  drive_search: ['Google Drive', 'drive.png', 'Searched files'],
  gmail_search: ['Gmail', 'gmail.webp', 'Searched mail'],
  gmail_get: ['Gmail', 'gmail.webp', 'Opened message'],
  gmail_send: ['Gmail', 'gmail.webp', 'Sent message'],
  calendar_list: ['Calendar', 'calendar.webp', 'Checked events'],
  calendar_create: ['Calendar', 'calendar.webp', 'Created event'],
  github_list_issues: ['GitHub', 'github.svg', 'Listed issues'],
  github_get_issue: ['GitHub', 'github.svg', 'Read issue'],
  github_create_issue: ['GitHub', 'github.svg', 'Created issue'],
}
function row(step: Lookup, state: InstanceState) {
  const { tool, where, op, file, account } = step
  const computer = state.computers.find((c) => c.id === account)
  const machine =
    tool === 'computer' || tool === 'harness'
      ? state.machines.find((m) => m.id === account)
      : undefined
  const connection = state.connections.find((c) => c.id === account)
  const native =
    tool === 'use' && connection && connection.kind !== 'mcp' && op ? services[op] : undefined
  const source =
    (tool === 'find' && where === 'library') || tool === 'read_file'
      ? 'Library'
      : tool === 'computer' || tool === 'harness'
        ? computer
          ? computerName(computer, state)
          : (machine?.name ?? 'Computer')
        : tool === 'use'
          ? (native?.[0] ?? connection?.name ?? 'Connection')
          : describeAction(tool, { where }, state)
  const icon =
    tool === 'read_file'
      ? Files
      : tool === 'computer'
        ? machine?.folder
          ? Folder
          : Monitor
        : tool === 'harness'
          ? Terminal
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
          : finished && native
            ? native[2]
            : tool === 'computer' && op
              ? computerAction(op)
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
  return { source, icon, image: native?.[1], detail, status, account: connection?.name }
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
      {Array.from(
        entries,
        ([key, { source, icon: Icon, image, account, detail, status, count }]) => (
          <button
            key={key}
            type="button"
            title={[account ?? source, detail, status].filter(Boolean).join(' · ')}
            onClick={() => open('rink', run.rink + '/activity/' + run.id)}
          >
            {image ? (
              <img
                className={image === 'github.svg' ? 'rk-mono-service' : undefined}
                src={'/services/' + image}
                alt=""
                width={16}
                height={16}
              />
            ) : (
              <Icon size={16} />
            )}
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
        ),
      )}
    </div>
  )
}
