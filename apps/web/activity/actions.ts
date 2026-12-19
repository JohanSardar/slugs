import { computerName } from '../computers/name.ts'
import type { InstanceState, Run } from '../../../packages/contracts/index.ts'
import { connectionAction } from '../accounts/catalog.tsx'

const computerOps: Record<string, string> = {
  exec: 'Run command',
  read: 'Read file',
  write: 'Write file',
  write_text: 'Write file',
  list: 'List files',
  screen: 'Capture screen',
  click: 'Click screen',
  type: 'Type text',
  press: 'Press key',
  import: 'Import to Library',
  export: 'Export from Library',
}

const searchAreas: Record<string, string> = {
  conversation: 'conversation',
  library: 'Library',
  memory: 'memory',
  accounts: 'connected accounts',
  routines: 'Routines',
  work: 'active work',
  skills: 'skills',
}

export function computerAction(op: string) {
  return computerOps[op] ?? op.replaceAll('_', ' ')
}

const activeSteps: Record<string, string> = {
  web_fetch: 'Reading a page…',
  bash: 'Running a command…',
  find: 'Looking things up…',
  read_file: 'Reading a file…',
  save_file: 'Saving a file…',
  delegate: 'Handing off some work…',
  memory: 'Updating memory…',
  schedule: 'Saving a routine…',
  present: 'Preparing a card…',
}

/** What the newest open call is doing. Calls that name an account are worded by the live line. */
export function activeStep(run: Run): string | undefined {
  const tool = run.operations?.at(-1)?.tool
  return tool && Object.hasOwn(activeSteps, tool) ? activeSteps[tool] : undefined
}

export function describeAction(
  tool: string,
  args: Record<string, unknown> | undefined,
  state: InstanceState,
  op?: string,
  account?: string,
) {
  const targetId =
    account ??
    (typeof args?.account === 'string'
      ? args.account
      : typeof args?.id === 'string'
        ? args.id
        : undefined)
  const computer = targetId && state.computers.find((c) => c.id === targetId)
  const connection = state.connections.find((c) => c.id === targetId)
  const targetName =
    targetId &&
    (connection?.name ??
      (computer ? computerName(computer, state) : undefined) ??
      state.machines.find((c) => c.id === targetId)?.name)
  switch (tool) {
    case 'save_file':
      return typeof args?.name === 'string' ? `Save file · ${args.name}` : 'Save file'
    case 'web_search':
      return typeof args?.query === 'string' ? `Search the web · ${args.query}` : 'Search the web'
    case 'read_file': {
      const file = typeof args?.file === 'string' && state.files.find((f) => f.file === args.file)
      return file ? `Read file · ${file.name}` : 'Read file'
    }
    case 'find': {
      const area = typeof args?.where === 'string' ? (searchAreas[args.where] ?? args.where) : ''
      return area ? `Search ${area}` : 'Search'
    }
    case 'delegate': {
      return typeof args?.title === 'string' ? `Start helper · ${args.title}` : 'Start helper'
    }
    case 'connect':
      return 'Ask to connect'
    case 'progress':
      return 'Update progress'
    case 'configure_slug':
      return 'Configure Slug'
    case 'manage':
      return typeof args?.action === 'string' ? `Manage work · ${args.action}` : 'Manage work'
    case 'present':
      return 'Add formatted card'
    case 'memory':
      return !args?.body ? 'Forget memory' : args.replaces ? 'Update memory' : 'Save to memory'
    case 'schedule':
      return typeof args?.title === 'string' ? `Save routine · ${args.title}` : 'Save routine'
    case 'stay_quiet':
      return 'Finish without posting'
    case 'describe':
      return typeof args?.tool === 'string'
        ? `Inspect tool · ${connectionAction(connection, args.tool)}`
        : 'Inspect connected tool'
    case 'use': {
      // Without args, use returns the tool's schema. Runs before the merge recorded that as describe.
      if (!args?.args && typeof args?.tool === 'string')
        return `Inspect tool · ${connectionAction(connection, args.tool)}`
      const name = op ?? (typeof args?.tool === 'string' ? args.tool : undefined)
      return (
        [targetName, name && connectionAction(connection, name)].filter(Boolean).join(' · ') ||
        'Use connected account'
      )
    }
    case 'computer': {
      const req = args?.request as { op?: string; path?: string } | undefined
      const rawOp = op ?? req?.op
      const label = rawOp ? computerAction(rawOp) : 'Use Computer'
      const base = [targetName, label].filter(Boolean).join(' · ')
      return typeof req?.path === 'string' && req.path ? `${base} (${req.path})` : base
    }
    default: {
      const label = (op ?? tool).replaceAll('_', ' ')
      return [targetName, label].filter(Boolean).join(' · ')
    }
  }
}
