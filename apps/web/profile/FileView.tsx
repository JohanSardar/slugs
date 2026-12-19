import { useLayoutEffect, useMemo, useState } from 'react'
import MarkdownIt from 'markdown-it'
import { Button, Dialog, IconButton } from '@ghoul/ui'
import { Eye, History, Pencil, Trash2 } from 'lucide-react'
import type { Slug } from '../../../packages/contracts/index.ts'
import { describe, useApp } from '../client.ts'
import { latestProfile, saveFailure, saveProfile } from './editor.ts'
import { ProfileNotice } from './Feedback.tsx'
import { PanelPage } from './PanelPage.tsx'
import { fileHint, fileTitle, isStandard, useFilePosition, useMind } from './mind.ts'

const md = new MarkdownIt({ html: false, linkify: true, breaks: true })

/** One of a Slug's files: its personality or another document. */
export function FileView({ slug, file }: { slug: Slug; file: string }) {
  const app = useApp()
  const { state, saved, all, update, read } = useMind(app, slug)
  const { base, drafts, error, conflict, saving, positions } = state
  const [preview, setPreview] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [removing, setRemoving] = useState(false)
  const position = useFilePosition(file, positions)
  const standard = isStandard(file)
  const back = () => app.open('slug', slug.id + '/settings')
  const dirty = Object.hasOwn(drafts, file)
  const value = dirty ? drafts[file] : (saved[file] ?? '')
  const stored = Object.hasOwn(saved, file)
  useLayoutEffect(() => {
    if (saving || slug.revision <= base.revision) return
    const next = { ...drafts }
    for (const name of Object.keys(next)) if (next[name] === slug.mind[name]) delete next[name]
    // Changes elsewhere needn't cause a conflict. Keep the revision guard
    // when a second device has edited any of these same files.
    if (Object.keys(next).every((name) => base.mind[name] === slug.mind[name]))
      update({ base: slug, drafts: next })
  }, [base, slug, drafts, saving, update])

  const html = useMemo(() => (preview ? md.render(value || '_Empty._') : ''), [preview, value])

  function discard() {
    const next = { ...read().drafts }
    delete next[file]
    update({ drafts: next, error: null, conflict: false })
  }

  async function save() {
    if (!dirty || saving || removing) return
    update({ saving: true, error: null, conflict: false })
    try {
      const result = await saveProfile(
        app,
        base,
        { mind: { ...saved, [file]: value } },
        (current) => current.mind[file] === value,
      )
      const next = { ...read().drafts }
      // Typing during the save is a newer edit. Keep it.
      if (next[file] === result.mind[file]) delete next[file]
      update({ base: result, drafts: next, saving: false })
      app.toast(`Saved ${fileTitle(file)}.`)
    } catch (cause) {
      update(saveFailure(cause))
    }
  }

  async function reload() {
    const current = await latestProfile(app, slug.id)
    if (!current) update({ error: 'Couldn’t reload. Your changes are still here.' })
    else if (read().drafts === drafts)
      update({
        base: current,
        conflict: false,
        error: 'Your draft is still open. Discard to see the saved version or save to replace it.',
      })
  }

  async function remove() {
    setRemoving(true)
    update({ error: null })
    try {
      const mind = { ...slug.mind }
      delete mind[file]
      await saveProfile(app, slug, { mind }, (current) => !Object.hasOwn(current.mind, file))
      discard()
      setConfirming(false)
      app.toast((standard ? 'Cleared ' : 'Deleted ') + fileTitle(file) + '.')
      if (!standard) back()
    } catch (cause) {
      update({ error: describe(cause) })
    } finally {
      setRemoving(false)
    }
  }

  const page = { title: fileTitle(file), back: 'Settings', onBack: back }
  if (!all.includes(file))
    return (
      <PanelPage {...page}>
        <p className="rk-pr-empty">This file no longer exists.</p>
      </PanelPage>
    )
  return (
    <PanelPage
      {...page}
      flush
      action={
        <>
          <IconButton
            size="small"
            variant="quiet"
            label={preview ? 'Edit' : 'Read'}
            title={preview ? 'Edit' : 'Read'}
            onClick={() => setPreview(!preview)}
          >
            {preview ? <Pencil size={15} aria-hidden /> : <Eye size={15} aria-hidden />}
          </IconButton>
          <IconButton
            size="small"
            variant="quiet"
            label="Change history"
            title="Change history"
            onClick={() => app.open('slug', slug.id + '/history/' + encodeURIComponent(file))}
          >
            <History size={15} aria-hidden />
          </IconButton>
          {stored && (
            <IconButton
              size="small"
              variant="quiet"
              label={standard ? 'Clear file' : 'Delete'}
              title={standard ? 'Clear file' : 'Delete'}
              disabled={saving}
              onClick={() => {
                update({ error: null })
                setConfirming(true)
              }}
            >
              <Trash2 size={15} aria-hidden />
            </IconButton>
          )}
        </>
      }
    >
      <div
        className="rk-file"
        onKeyDown={(event) => {
          if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
            event.preventDefault()
            void save()
          }
        }}
      >
        <p className="rk-file-hint">
          {standard && file + ' · '}
          {fileHint(file)}
        </p>
        {preview ? (
          <article
            tabIndex={0}
            className="rk-pr-preview"
            aria-label={fileTitle(file)}
            dangerouslySetInnerHTML={{ __html: html }}
          />
        ) : (
          <textarea
            {...position}
            className="rk-pr-editor"
            aria-label={'Edit ' + fileTitle(file)}
            spellCheck={false}
            value={value}
            placeholder={
              file === 'SOUL.md'
                ? 'Describe how ' + slug.name + ' thinks, communicates and takes initiative…'
                : 'Write in Markdown…'
            }
            onChange={(e) => {
              const next = e.target.value
              // An undo during a save is a new edit, even if it equals
              // the old stored value while that write is in flight.
              if (!saving && next === (saved[file] ?? '')) discard()
              else update({ drafts: { ...drafts, [file]: next } })
            }}
          />
        )}
      </div>
      {error && !confirming && (
        <ProfileNotice message={error}>
          {conflict && (
            <Button variant="quiet" size="small" onClick={() => void reload()}>
              Reload latest
            </Button>
          )}
        </ProfileNotice>
      )}
      {(dirty || saving) && (
        <footer className="rk-page-save">
          <Button variant="quiet" size="small" disabled={saving} onClick={discard}>
            Discard
          </Button>
          <Button size="small" disabled={saving} onClick={() => void save()}>
            {saving ? 'Saving…' : 'Save'}
          </Button>
        </footer>
      )}
      <Dialog
        open={confirming}
        title={(standard ? 'Clear ' : 'Delete ') + fileTitle(file) + '?'}
        onClose={() => {
          if (removing) return
          update({ error: null })
          setConfirming(false)
        }}
      >
        <p>
          {standard ? 'This empties the file. ' : `${slug.name} will no longer have this file. `}
          Earlier versions stay in Change history.
        </p>
        <footer>
          {error && <ProfileNotice message={error} />}
          <Button
            variant="quiet"
            disabled={removing}
            onClick={() => {
              update({ error: null })
              setConfirming(false)
            }}
          >
            Cancel
          </Button>
          <Button disabled={removing} onClick={() => void remove()}>
            {removing ? 'Working…' : standard ? 'Clear' : 'Delete'}
          </Button>
        </footer>
      </Dialog>
    </PanelPage>
  )
}
