import { useId, useState } from 'react'
import { Button, Dialog, IconButton, TextField } from '@ghoul/ui'
import { Eye, History, Pencil } from 'lucide-react'
import MarkdownIt from 'markdown-it'
import type { Rink } from '../../../packages/contracts/index.ts'
import { describe, useApp } from '../client.ts'
import { Field } from '../ghoul/index.ts'
import { saveProfile } from './editor.ts'
import { ProfileNotice } from './Feedback.tsx'
import { fileTitle, useFilePosition, type useMind } from './mind.ts'

const md = new MarkdownIt({ html: false, linkify: true, breaks: true })

// The empty key is the new skill draft. Existing skills keep their full path until Save.
export function SkillDialog({
  rink,
  file,
  mind,
  close,
}: {
  rink: Rink
  file: string
  mind: ReturnType<typeof useMind>
  close: (row: string) => void
}) {
  const app = useApp()
  const id = useId()
  const {
    saved,
    read,
    update,
    state: { skillDrafts, saving },
  } = mind
  const [preview, setPreview] = useState(false)
  const [removing, setRemoving] = useState(false)
  const [error, setError] = useState('')
  const position = useFilePosition(file, mind.state.positions)
  const title = fileTitle(file)
  const draft = skillDrafts[file]
  const current = draft ?? { name: title, body: saved[file] ?? '', original: saved[file] }
  const { name, body, original } = current
  const missing = !!file && !Object.hasOwn(saved, file)
  const changed = !!file && original !== saved[file]
  function edit(change: { name?: string; body?: string }) {
    setError('')
    const next = { ...current, ...change }
    const drafts = { ...skillDrafts }
    if (!changed && next.name === title && next.body === (original ?? '')) delete drafts[file]
    else drafts[file] = next
    update({ skillDrafts: drafts })
  }

  function discard(row: string) {
    const drafts = { ...read().skillDrafts }
    delete drafts[file]
    update({ skillDrafts: drafts, saving: false })
    close(row)
  }

  async function save() {
    if (read().saving || (!removing && file && !draft)) return
    const typed =
      name === title && file
        ? title
        : name
            .trim()
            .replace(/^\/+/, '')
            .replace(/^skills\//, '')
    if (!removing && !typed) return setError('Enter a name.')
    const target =
      typed === title && file ? file : 'skills/' + (/\.\w+$/.test(typed) ? typed : typed + '.md')
    if (!removing && target !== file && mind.skills.includes(target))
      return setError('A skill with this name already exists.')
    const files = { ...saved }
    if (file) delete files[file]
    if (!removing) files[target] = body

    // Imported skills look up their companion files by the skill's name.
    const prefix = 'skill-resources/' + title + '/'
    const destination = 'skill-resources/' + fileTitle(target) + '/'
    if (!removing && file && prefix !== destination) {
      const resources = mind.all.filter((key) => key.startsWith(prefix))
      for (const key of resources) {
        const next = destination + key.slice(prefix.length)
        if (mind.all.includes(next)) return setError('Another file already uses ' + next + '.')
        if (Object.hasOwn(mind.state.drafts, key))
          return setError('Save or discard your changes to ' + key + ' before renaming.')
        files[next] = files[key]
        delete files[key]
      }
    }
    update({ saving: true })
    setError('')
    try {
      const result = await saveProfile(
        app,
        rink,
        { mind: files },
        (r) =>
          Object.keys(files).length === Object.keys(r.mind).length &&
          Object.entries(files).every(([key, value]) => r.mind[key] === value),
      )
      if (!Object.keys(read().drafts).length) update({ base: result })
      discard(removing ? '' : target)
      app.toast(removing ? 'Removed ' + title + '.' : 'Saved ' + fileTitle(target) + '.')
    } catch (cause) {
      update({ saving: false })
      setError(describe(cause))
    }
  }

  return (
    <Dialog
      key={removing ? 'remove' : 'edit'}
      open
      title={removing ? 'Remove skill?' : file ? 'Edit skill' : 'Create skill'}
      onClose={() => {
        if (saving) return
        if (removing) setRemoving(false)
        else close(file)
      }}
    >
      {removing ? (
        <p>
          {rink.name} will no longer have “{title}”. Earlier versions stay in Change history.
        </p>
      ) : missing && !draft ? (
        <p>This skill no longer exists.</p>
      ) : (
        <form
          id={id}
          className="rk-pr-form rk-skill-form"
          onSubmit={(e) => {
            e.preventDefault()
            void save()
          }}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
              e.preventDefault()
              void save()
            }
          }}
        >
          <TextField
            label="Name"
            placeholder="Weekly review"
            value={name}
            disabled={saving}
            onChange={(e) => edit({ name: e.target.value })}
          />
          <Field label="Instructions" id={preview ? undefined : id + '-body'}>
            {preview ? (
              <article
                tabIndex={0}
                className="rk-pr-preview"
                aria-label="Preview"
                dangerouslySetInnerHTML={{ __html: md.render(body || '_Empty._') }}
              />
            ) : (
              <textarea
                {...position}
                id={id + '-body'}
                className="rk-text"
                placeholder="List the steps this Slug should follow"
                value={body}
                disabled={saving}
                onChange={(e) => edit({ body: e.target.value })}
              />
            )}
            <div className="rk-skill-tools">
              <IconButton
                variant="quiet"
                size="small"
                label={preview ? 'Edit instructions' : 'Preview'}
                title={preview ? 'Edit instructions' : 'Preview'}
                onClick={() => setPreview(!preview)}
              >
                {preview ? <Pencil size={15} /> : <Eye size={16} />}
              </IconButton>
              {file && (
                <IconButton
                  variant="quiet"
                  size="small"
                  label="Change history"
                  title="Change history"
                  disabled={saving}
                  onClick={() => app.open('rink', rink.id + '/history/' + encodeURIComponent(file))}
                >
                  <History size={15} />
                </IconButton>
              )}
            </div>
          </Field>
        </form>
      )}
      {changed && !removing && (
        <ProfileNotice
          message={
            missing
              ? 'This skill was removed elsewhere. Save to recreate it.'
              : 'This skill changed elsewhere. Save to replace the latest version or cancel to discard your draft.'
          }
        />
      )}
      {error && <ProfileNotice message={error} />}
      <footer>
        {file && !missing && !removing && (
          <Button
            data-skill-remove=""
            variant="quiet"
            disabled={saving}
            onClick={() => {
              setError('')
              setRemoving(true)
            }}
          >
            Remove
          </Button>
        )}
        <Button
          variant="quiet"
          disabled={saving}
          onClick={() => {
            if (removing) {
              setError('')
              setRemoving(false)
            } else discard(file)
          }}
        >
          Cancel
        </Button>
        {removing ? (
          <Button disabled={saving} onClick={() => void save()}>
            {saving ? 'Removing…' : 'Remove'}
          </Button>
        ) : (
          (!missing || draft) && (
            <Button type="submit" form={id} disabled={saving || (!!file && !draft)}>
              {saving ? 'Saving…' : 'Save'}
            </Button>
          )
        )}
      </footer>
    </Dialog>
  )
}
