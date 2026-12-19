import type { RinkSnapshot } from './types.ts'

import { diffLines, type DiffLine } from '../diff.ts'

export type SnapshotFieldDiff = {
  field: string
  before: string
  after: string
  /** Set for the Rink mark, so the panel can show the marks themselves. */
  marks?: { before: number; after: number }
}

/** Whether the file exists only after the change, only before it, or in both. */
export type FileChange = 'added' | 'removed' | 'changed'

export type SnapshotMindDiff = {
  file: string
  change: FileChange
  lines: DiffLine[]
}

export type SnapshotComparison = {
  fields: SnapshotFieldDiff[]
  files: SnapshotMindDiff[]
}

function sameList(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false
  }
  return true
}

/**
 * Lists what differs from `current` to `target`. For a restore preview, `current` is the live
 * Rink and `target` the selected revision. For the changes a revision made, `current` is the
 * revision before it. A file missing on one side is added or removed, even when it is empty.
 */
export function compareSnapshots(
  current: RinkSnapshot,
  target: RinkSnapshot,
  rinkNames: Map<string, string>,
): SnapshotComparison {
  const fields: SnapshotFieldDiff[] = []
  const formatShares = (ids: string[]) =>
    ids.length ? ids.map((id) => rinkNames.get(id) ?? id).join(', ') : 'None'

  if (current.name !== target.name) {
    fields.push({ field: 'Name', before: current.name, after: target.name })
  }
  if (current.mark !== target.mark) {
    fields.push({
      field: 'Mark',
      before: markName(current.mark),
      after: markName(target.mark),
      marks: { before: current.mark, after: target.mark },
    })
  }
  if ((current.group_description ?? '') !== (target.group_description ?? '')) {
    fields.push({
      field: 'Group description',
      before: current.group_description || 'None',
      after: target.group_description || 'None',
    })
  }
  if (current.mode !== target.mode) {
    fields.push({ field: 'Permission mode', before: current.mode, after: target.mode })
  }
  if (current.model !== target.model) {
    fields.push({ field: 'Primary model', before: current.model, after: target.model })
  }
  if ((current.effort ?? '') !== (target.effort ?? '')) {
    fields.push({
      field: 'Reasoning effort',
      before: current.effort ?? 'Default',
      after: target.effort ?? 'Default',
    })
  }
  if ((current.helper_model ?? '') !== (target.helper_model ?? '')) {
    fields.push({
      field: 'Helper model',
      before: current.helper_model ?? 'Same as primary',
      after: target.helper_model ?? 'Same as primary',
    })
  }
  if ((current.check_model ?? '') !== (target.check_model ?? '')) {
    fields.push({
      field: 'Review model',
      before: current.check_model ?? 'Same as primary',
      after: target.check_model ?? 'Same as primary',
    })
  }
  if (!sameList(current.fallbacks, target.fallbacks)) {
    fields.push({
      field: 'Fallbacks',
      before: current.fallbacks.join(', ') || 'None',
      after: target.fallbacks.join(', ') || 'None',
    })
  }
  if (!sameList(current.auto_models ?? [], target.auto_models ?? [])) {
    fields.push({
      field: 'Automatic choice',
      before: current.auto_models?.join(', ') || 'Off',
      after: target.auto_models?.join(', ') || 'Off',
    })
  }
  if (!sameList(current.shares, target.shares)) {
    fields.push({
      field: 'Memory sharing',
      before: formatShares(current.shares),
      after: formatShares(target.shares),
    })
  }

  if (!sameList(current.contacts ?? [], target.contacts ?? [])) {
    fields.push({
      field: 'Peer contacts',
      before: formatShares(current.contacts ?? []),
      after: formatShares(target.contacts ?? []),
    })
  }

  const files: SnapshotMindDiff[] = []
  for (const file of changedFiles(current, target)) {
    const before = current.mind[file] ?? ''
    const after = target.mind[file] ?? ''
    files.push({
      file,
      change: fileChange(current, target, file),
      lines: diffLines(before, after),
    })
  }

  return { fields, files }
}

function markName(mark: number) {
  return 'Mark ' + ((mark % 5) + 1)
}

function fileChange(before: RinkSnapshot, after: RinkSnapshot, file: string): FileChange {
  if (!Object.hasOwn(before.mind, file)) return 'added'
  if (!Object.hasOwn(after.mind, file)) return 'removed'
  return 'changed'
}

function changedFiles(before: RinkSnapshot, after: RinkSnapshot) {
  const keys = new Set([...Object.keys(before.mind), ...Object.keys(after.mind)])
  return [...keys]
    .filter(
      (k) =>
        Object.hasOwn(before.mind, k) !== Object.hasOwn(after.mind, k) ||
        before.mind[k] !== after.mind[k],
    )
    .sort()
}

export function summarizeDelta(prev: RinkSnapshot | undefined, next: RinkSnapshot): string {
  if (!prev) return 'Initial revision'
  const changed: string[] = []
  if (prev.name !== next.name) changed.push('name')
  if (prev.mark !== next.mark) changed.push('mark')
  if ((prev.group_description ?? '') !== (next.group_description ?? ''))
    changed.push('group description')
  if (prev.mode !== next.mode) changed.push('mode')
  if (
    prev.model !== next.model ||
    prev.effort !== next.effort ||
    prev.helper_model !== next.helper_model ||
    prev.check_model !== next.check_model ||
    !sameList(prev.fallbacks, next.fallbacks) ||
    !sameList(prev.auto_models ?? [], next.auto_models ?? [])
  ) {
    changed.push('models')
  }
  if (!sameList(prev.contacts ?? [], next.contacts ?? [])) changed.push('peer contacts')
  if (!sameList(prev.shares, next.shares)) changed.push('sharing')

  const byChange: Record<FileChange, string[]> = { changed: [], added: [], removed: [] }
  for (const file of changedFiles(prev, next)) byChange[fileChange(prev, next, file)].push(file)
  const docs = (files: string[]) =>
    files.length === 0 ? [] : files.length === 1 ? files : [files.length + ' docs']
  const clauses = [
    ['changed', [...changed, ...docs(byChange.changed)]],
    ['added', docs(byChange.added)],
    ['removed', docs(byChange.removed)],
  ]
    .filter(([, items]) => items.length > 0)
    .map(([verb, items]) => verb + ' ' + (items as string[]).join(', '))
  if (!clauses.length) return 'No visible diff'
  const text = clauses.join('; ')
  return text[0].toUpperCase() + text.slice(1)
}
