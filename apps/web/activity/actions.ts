import { computerName } from '../computers/name.ts'
import { harnessName, type Harness } from '../../../packages/contracts/harnesses.ts'
import type { InstanceState, Run } from '../../../packages/contracts/index.ts'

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
  web_search: 'Searching the web…',
  web_fetch: 'Reading a page…',
  bash: 'Running a command…',
  read: 'Checking files…',
  grep: 'Checking files…',
  write: 'Writing a file…',
  edit: 'Editing a file…',
  find: 'Looking things up…',
  read_file: 'Reading a file…',
  save_file: 'Saving a file…',
  describe: 'Checking a connected tool…',
  delegate: 'Handing off some work…',
  remember: 'Saving to memory…',
  forget: 'Updating memory…',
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
  const targetName =
    targetId &&
    (state.connections.find((c) => c.id === targetId)?.name ??
      (computer ? computerName(computer, state) : undefined) ??
      state.machines.find((c) => c.id === targetId)?.name)
  switch (tool) {
    case 'save_file':
      return typeof args?.name === 'string' ? `Save file · ${args.name}` : 'Save file'
    case 'read_file': {
      const file = typeof args?.file === 'string' && state.files.find((f) => f.file === args.file)
      return file ? `Read file · ${file.name}` : 'Read file'
    }
    case 'find': {
      const area = typeof args?.where === 'string' ? (searchAreas[args.where] ?? args.where) : ''
      return area ? `Search ${area}` : 'Search'
    }
    case 'delegate': {
      const verb = typeof args?.peer === 'string' && args.peer ? 'Hand off to peer' : 'Start helper'
      return typeof args?.title === 'string' ? `${verb} · ${args.title}` : verb
    }
    case 'ask':
      return 'Ask for input'
    case 'progress':
      return 'Update progress'
    case 'respond':
      return 'Answer question'
    case 'configure_rink':
      return 'Configure Rink'
    case 'manage':
      return typeof args?.action === 'string' ? `Manage work · ${args.action}` : 'Manage work'
    case 'present':
      return 'Add formatted card'
    case 'remember':
      return Array.isArray(args?.replaces) && args.replaces.length
        ? 'Update memory'
        : 'Save to memory'
    case 'forget':
      return 'Forget memory'
    case 'save_routine_note':
      return 'Save routine note'
    case 'schedule':
      return typeof args?.title === 'string' ? `Save routine · ${args.title}` : 'Save routine'
    case 'stay_quiet':
      return 'Finish without posting'
    case 'describe':
      return typeof args?.tool === 'string'
        ? `Inspect tool · ${args.tool.replaceAll('_', ' ')}`
        : 'Inspect connected tool'
    case 'review':
      return 'Record review'
    case 'use': {
      const toolName = (op ?? (typeof args?.tool === 'string' ? args.tool : undefined))?.replaceAll(
        '_',
        ' ',
      )
      return [targetName, toolName].filter(Boolean).join(' · ') || 'Use connected account'
    }
    case 'harness': {
      const cli = op ?? args?.cli
      return [
        targetName,
        typeof cli === 'string' && Object.hasOwn(harnessName, cli)
          ? harnessName[cli as Harness]
          : 'Coding assistant',
      ]
        .filter(Boolean)
        .join(' · ')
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
