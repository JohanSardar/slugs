import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Button, Dialog } from '@ghoul/ui'
import { RotateCcw } from 'lucide-react'
import type { Slug } from '../../../packages/contracts/index.ts'
import { api, describe, RequestError, useApp } from '../client.ts'
import { Mark } from '../Mark.tsx'
import {
  compareSnapshots,
  summarizeDelta,
  type SnapshotComparison,
  type SnapshotFieldDiff,
  type SnapshotMindDiff,
} from './diff.ts'
import {
  formatStamp,
  slugName,
  slugToSnapshot,
  type ConfigHistoryEntry,
  type SlugSnapshot,
} from './types.ts'
import { ProfileNotice } from './Feedback.tsx'
import { PanelPage } from './PanelPage.tsx'
import { fileTitle } from './mind.ts'
import { saveProfile } from './editor.ts'

export type HistoryPanelProps = {
  slug: Slug
  focusFile?: string
  onClose: () => void
  onRestored?: (file?: string) => void
}

/** `changes`: what the selected revision changed from the one before it. `restore`: current to selected. */
type View = 'changes' | 'restore'

// A restore keeps the state it was confirmed against, so the dialog names exactly what is sent.
type RestoreTarget = {
  entry: ConfigHistoryEntry
  base: Slug
  effects: SnapshotComparison
  file?: SnapshotMindDiff
}

export function HistoryPanel({ slug, focusFile, onClose, onRestored }: HistoryPanelProps) {
  const app = useApp()
  const [entries, setEntries] = useState<ConfigHistoryEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  // What happened to the last restore attempt. It stays while the list reloads after a conflict.
  const [notice, setNotice] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [picked, setPicked] = useState<{ id: string; view: View } | null>(null)
  const [restoreTarget, setRestoreTarget] = useState<RestoreTarget | null>(null)
  const [restoring, setRestoring] = useState(false)

  const query = useRef<AbortController>(undefined)
  const load = useCallback(async () => {
    query.current?.abort()
    const request = new AbortController()
    query.current = request
    const { signal } = request
    setLoading(true)
    setLoadError(null)
    try {
      const rows = await api<ConfigHistoryEntry[]>(
        'slugs/' + encodeURIComponent(slug.id) + '/history',
        'GET',
        undefined,
        signal,
      )
      if (signal.aborted) return
      setEntries(rows)
      setSelectedId((prev) =>
        prev && rows.some((r) => r.id === prev) ? prev : (rows[1]?.id ?? rows[0]?.id ?? null),
      )
    } catch (cause) {
      if (!signal.aborted) setLoadError(describe(cause))
    } finally {
      if (!signal.aborted) setLoading(false)
    }
  }, [slug.id])

  useEffect(() => {
    void load()
    return () => query.current?.abort()
  }, [load, slug.revision])

  const deviceNames = useMemo(
    () => new Map(app.state.devices.map((d) => [d.id, d.name])),
    [app.state.devices],
  )
  const slugNames = useMemo(
    () => new Map(app.state.slugs.map((r) => [r.id, slugName(r, app.state.slugs)])),
    [app.state.slugs],
  )

  const selectedIndex = Math.max(
    0,
    entries.findIndex((e) => e.id === selectedId),
  )
  const selected = entries[selectedIndex] ?? null
  const previous = entries[selectedIndex + 1] ?? null
  const isCurrent = selected?.revision === slug.revision

  const sources = useMemo(() => new Map(app.state.runs.map((r) => [r.id, r])), [app.state.runs])
  function author(actor: string) {
    const run = sources.get(actor)
    return (run && slugNames.get(run.slug)) ?? deviceNames.get(actor) ?? actor
  }
  const source = selected && sources.get(selected.actor)

  const currentSnapshot = useMemo(() => slugToSnapshot(slug), [slug])

  const restoreEffects = useMemo(
    () => (selected ? compareSnapshots(currentSnapshot, selected.data) : null),
    [currentSnapshot, selected],
  )
  const madeChanges = useMemo(
    () => (selected && previous ? compareSnapshots(previous.data, selected.data) : null),
    [previous, selected],
  )

  const view: View = isCurrent
    ? 'changes'
    : picked && picked.id === selected?.id
      ? picked.view
      : 'restore'
  const comparison = view === 'changes' ? madeChanges : restoreEffects

  const orderedFiles = useMemo(() => {
    if (!comparison) return []
    if (!focusFile) return comparison.files
    return [...comparison.files].sort((a, b) => {
      if (a.file === focusFile) return -1
      if (b.file === focusFile) return 1
      return a.file.localeCompare(b.file)
    })
  }, [comparison, focusFile])

  const canRestore =
    selected !== null &&
    !isCurrent &&
    restoreEffects !== null &&
    (restoreEffects.fields.length > 0 || restoreEffects.files.length > 0)

  function startRestore(file?: SnapshotMindDiff) {
    if (!selected || !restoreEffects) return
    setNotice(null)
    setRestoreTarget({
      entry: selected,
      base: slug,
      effects: restoreEffects,
      file,
    })
  }

  async function confirmRestore() {
    const target = restoreTarget
    if (!target) return
    setRestoring(true)
    try {
      const { entry, base, file } = target
      // Revisions saved before approval modes were removed still carry one.
      const data: SlugSnapshot & { mode?: unknown } = { ...entry.data }
      delete data.mode
      const next = file
        ? slugToSnapshot(base)
        : {
            ...data,
            group_description: data.group_description ?? '',
            auto_models: data.auto_models ?? [],
          }
      if (file) {
        if (file.change === 'removed') delete next.mind[file.file]
        else next.mind[file.file] = data.mind[file.file]
      }

      const saved = await saveProfile(
        app,
        base,
        file ? { mind: next.mind } : next,
        (current) => {
          if (current.revision !== base.revision + 1) return false
          const diff = compareSnapshots(slugToSnapshot(current), next)
          return !diff.files.length && !diff.fields.length
        },
        'Couldn’t confirm the restore. Check the latest revision before trying again.',
      )
      app.toast(
        !file
          ? `Restored revision r${entry.revision} as r${saved.revision}.`
          : file.change === 'removed'
            ? `Removed ${file.file} as in r${entry.revision}.`
            : `Restored ${file.file} from r${entry.revision}.`,
      )
      setRestoreTarget(null)
      onRestored?.(file?.file)
    } catch (cause) {
      setRestoreTarget(null)
      const conflict = cause instanceof RequestError && cause.status === 409
      setNotice(
        conflict
          ? `Nothing was restored because ${slug.name} changed after r${target.base.revision}. Review the latest revision before trying again.`
          : describe(cause),
      )
      if (conflict) void app.refresh()
    } finally {
      setRestoring(false)
    }
  }

  const stale = restoreTarget !== null && restoreTarget.base.revision !== slug.revision

  return (
    <PanelPage
      title="Change history"
      back={focusFile ? fileTitle(focusFile) : 'Settings'}
      onBack={onClose}
      flush
      action={
        canRestore && (
          <Button variant="quiet" size="small" onClick={() => startRestore()}>
            <RotateCcw size={14} aria-hidden /> Restore r{selected.revision}
          </Button>
        )
      }
    >
      {notice && <ProfileNotice message={notice} />}
      {loadError && (
        <ProfileNotice message={`Revision history did not load. ${loadError}`}>
          <Button variant="quiet" size="small" onClick={() => void load()}>
            Retry
          </Button>
        </ProfileNotice>
      )}

      {loading && entries.length === 0 ? (
        <div className="rk-pr-scroll">
          <div className="rk-pr-empty">Loading revision history…</div>
        </div>
      ) : entries.length === 0 ? (
        <div className="rk-pr-scroll">
          {!loadError && <div className="rk-pr-empty">No saved revisions recorded yet.</div>}
        </div>
      ) : (
        <div className="rk-pr-history-layout">
          <div className="rk-pr-history-list" role="navigation" aria-label="Revisions">
            {entries.map((entry, idx) => (
              <button
                key={entry.id}
                type="button"
                className="rk-pr-rev-btn"
                aria-current={selected?.id === entry.id ? 'true' : undefined}
                onClick={() => {
                  setSelectedId(entry.id)
                  setNotice(null)
                }}
              >
                <span className="rk-pr-rev-head">
                  <span>
                    r{entry.revision}
                    {entry.revision === slug.revision && (
                      <span className="rk-pr-rev-current"> current</span>
                    )}
                  </span>
                  <span className="rk-pr-meta">{formatStamp(entry.created)}</span>
                </span>
                <span className="rk-pr-hint">
                  {summarizeDelta(entries[idx + 1]?.data, entry.data)}
                </span>
                <span className="rk-pr-hint">By {author(entry.actor)}</span>
              </button>
            ))}
          </div>

          <div className="rk-pr-history-detail">
            {selected && (
              <>
                <div className="rk-pr-section-head">
                  <div>
                    <div className="rk-pr-item-title">
                      Revision r{selected.revision}
                      {isCurrent ? ' — current' : ''}
                    </div>
                    <div className="rk-pr-hint">
                      Saved {formatStamp(selected.created)} by {author(selected.actor)}
                    </div>
                  </div>
                  {source && (
                    <Button
                      variant="quiet"
                      size="small"
                      onClick={() => app.goChat(source.chat, source.origin ?? undefined)}
                    >
                      Source conversation
                    </Button>
                  )}
                </div>

                {!isCurrent && (
                  <div className="rk-pr-history-views" role="group" aria-label="Compare">
                    <button
                      type="button"
                      aria-pressed={view === 'changes'}
                      onClick={() => setPicked({ id: selected.id, view: 'changes' })}
                    >
                      Changes in r{selected.revision}
                    </button>
                    <button
                      type="button"
                      aria-pressed={view === 'restore'}
                      onClick={() => setPicked({ id: selected.id, view: 'restore' })}
                    >
                      Compare to current
                    </button>
                  </div>
                )}

                {view === 'changes' && !previous ? (
                  <div className="rk-pr-empty">
                    r{selected.revision} is the first saved revision, so it has nothing earlier to
                    compare with.
                  </div>
                ) : !comparison ||
                  (comparison.fields.length === 0 && comparison.files.length === 0) ? (
                  <div className="rk-pr-empty">
                    {view === 'changes'
                      ? `r${selected.revision} saved the same setup and documents as r${previous?.revision}.`
                      : `r${selected.revision} matches current r${slug.revision}. Restoring it would change nothing.`}
                  </div>
                ) : (
                  <>
                    <p className="rk-pr-hint rk-pr-history-direction">
                      {view === 'changes'
                        ? `What r${selected.revision} changed from r${previous?.revision}.`
                        : `What restoring r${selected.revision} would change in current r${slug.revision}.`}{' '}
                      <span className="rk-pr-history-key">
                        <span data-kind="remove" aria-hidden="true">
                          −
                        </span>
                        {view === 'changes'
                          ? ` removed in r${selected.revision}`
                          : ` removed from r${slug.revision}`}
                      </span>{' '}
                      <span className="rk-pr-history-key">
                        <span data-kind="add" aria-hidden="true">
                          +
                        </span>
                        {view === 'changes'
                          ? ` added in r${selected.revision}`
                          : ` brought back from r${selected.revision}`}
                      </span>
                    </p>

                    {comparison.fields.length > 0 && (
                      <div className="rk-pr-section">
                        <h3 className="rk-pr-section-title">Setup differences</h3>
                        <div>
                          {comparison.fields.map((f) => (
                            <div key={f.field} className="rk-pr-kv">
                              <span className="rk-pr-kv-key">{f.field}</span>
                              <FieldChange field={f} />
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {orderedFiles.map((fileDiff) => (
                      <div key={fileDiff.file} className="rk-pr-section">
                        <div className="rk-pr-section-head">
                          <div className="rk-pr-history-file">
                            <span className="rk-pr-mono">{fileDiff.file}</span>
                            {fileDiff.change !== 'changed' && (
                              <span className="rk-pr-hint">
                                {fileStatus(fileDiff, view, selected.revision, slug.revision)}
                              </span>
                            )}
                          </div>
                          {view === 'restore' && (
                            <Button
                              variant="quiet"
                              size="small"
                              aria-label={
                                fileDiff.change === 'removed'
                                  ? `Remove ${fileDiff.file}, as in r${selected.revision}`
                                  : `Restore ${fileDiff.file} from r${selected.revision}`
                              }
                              onClick={() => startRestore(fileDiff)}
                            >
                              <RotateCcw size={13} aria-hidden="true" />
                              {fileDiff.change === 'removed' ? 'Remove file' : 'Restore file'}
                            </Button>
                          )}
                        </div>
                        {fileDiff.lines.length === 0 ? (
                          <div className="rk-pr-diff rk-pr-diff-empty">Empty document</div>
                        ) : (
                          <div className="rk-pr-diff" aria-label={`Diff for ${fileDiff.file}`}>
                            {fileDiff.lines.map((line, lineIdx) => (
                              <div key={lineIdx} className="rk-pr-diff-line" data-kind={line.type}>
                                <span className="rk-pr-diff-sigil" aria-hidden="true">
                                  {line.type === 'add' ? '+' : line.type === 'remove' ? '−' : ' '}
                                </span>
                                {line.type !== 'same' && (
                                  <span className="rk-pr-diff-said">
                                    {line.type === 'add' ? 'Added: ' : 'Removed: '}
                                  </span>
                                )}
                                <span className="rk-pr-diff-text">{line.text || ' '}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </>
                )}
              </>
            )}
          </div>
        </div>
      )}

      <Dialog
        open={restoreTarget !== null}
        title={restoreTitle(restoreTarget)}
        onClose={() => {
          if (!restoring) setRestoreTarget(null)
        }}
      >
        <div className="rk-pr-history-summary">
          {restoreTarget && <RestoreSummary target={restoreTarget} name={slug.name} />}
          {stale && (
            <p className="rk-pr-history-stale" role="status">
              {slug.name} changed to r{slug.revision} after this preview. Close it and review the
              latest differences before restoring.
            </p>
          )}
        </div>
        <footer>
          <Button
            variant="quiet"
            size="small"
            disabled={restoring}
            onClick={() => setRestoreTarget(null)}
          >
            Cancel
          </Button>
          <Button
            variant="solid"
            size="small"
            disabled={restoring || stale}
            onClick={() => void confirmRestore()}
          >
            {restoring ? 'Restoring…' : confirmLabel(restoreTarget)}
          </Button>
        </footer>
      </Dialog>
    </PanelPage>
  )
}

function fileStatus(diff: SnapshotMindDiff, view: View, selected: number, current: number) {
  if (view === 'changes')
    return diff.change === 'added' ? `Added in r${selected}` : `Removed in r${selected}`
  return diff.change === 'added'
    ? `Not in r${current} · restoring adds it`
    : `Not in r${selected} · restoring removes it`
}

function FieldChange({ field }: { field: SnapshotFieldDiff }) {
  if (field.marks) {
    return (
      <span className="rk-pr-kv-val rk-pr-history-marks">
        <Mark slug={{ mark: field.marks.before, name: field.before }} size={18} />
        {' → '}
        <Mark slug={{ mark: field.marks.after, name: field.after }} size={18} />
      </span>
    )
  }
  return (
    <span className="rk-pr-kv-val">
      <span className="rk-pr-meta">{field.before}</span>
      {' → '}
      <strong>{field.after}</strong>
    </span>
  )
}

function restoreTitle(target: RestoreTarget | null) {
  if (!target) return ''
  if (!target.file) return `Restore revision r${target.entry.revision}?`
  return target.file.change === 'removed'
    ? `Remove ${target.file.file}?`
    : `Restore ${target.file.file}?`
}

function confirmLabel(target: RestoreTarget | null) {
  if (!target?.file) return `Restore r${target?.entry.revision ?? ''}`
  return target.file.change === 'removed' ? 'Remove file' : 'Restore file'
}

function RestoreSummary({ target, name }: { target: RestoreTarget; name: string }) {
  const from = 'r' + target.entry.revision
  const base = 'r' + target.base.revision
  const next = 'r' + (target.base.revision + 1)
  const file = target.file
  if (file) {
    const doc = <code className="rk-pr-mono">{file.file}</code>
    return (
      <>
        <p className="rk-pr-hint">
          {file.change === 'removed' ? (
            <>
              {from} has no {doc}, so restoring it removes {doc} from {name}.
            </>
          ) : file.change === 'added' ? (
            <>
              Adds {doc} from {from}. Current {base} has no {doc}.
            </>
          ) : (
            <>
              Replaces {doc} in current {base} with its {from} version.
            </>
          )}{' '}
          This saves as new revision {next}. Other documents and setup stay as they are in {base}.
        </p>
        <p className="rk-pr-hint">Earlier revisions remain in history.</p>
      </>
    )
  }
  const { fields, files } = target.effects
  return (
    <>
      <p className="rk-pr-hint">
        Saves new revision {next} of {name} matching {from}. Compared with current {base}:
      </p>
      <ul className="rk-pr-history-effects">
        {fields.map((f) => (
          <li key={f.field}>
            {f.field}: <FieldChange field={f} />
          </li>
        ))}
        {files.map((f) => (
          <li key={f.file}>
            {f.change === 'removed' ? 'Removes' : f.change === 'added' ? 'Adds' : 'Replaces'}{' '}
            <code className="rk-pr-mono">{f.file}</code>
            {f.change === 'removed'
              ? `, which ${from} does not have`
              : f.change === 'added'
                ? ` from ${from}`
                : ` with its ${from} version`}
          </li>
        ))}
      </ul>
      <p className="rk-pr-hint">Earlier revisions remain in history.</p>
    </>
  )
}
