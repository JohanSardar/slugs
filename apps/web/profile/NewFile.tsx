import { useId, useState } from 'react'
import { Button, Dialog, TextField } from '@ghoul/ui'
import type { Rink } from '../../../packages/contracts/index.ts'
import { useApp, describe } from '../client.ts'
import { Field } from '../ghoul/index.ts'
import { saveProfile } from './editor.ts'
import { ProfileNotice } from './Feedback.tsx'
import { useMind } from './mind.ts'

export function NewFile({ rink, close }: { rink: Rink; close: () => void }) {
  const app = useApp()
  const id = useId()
  const { all } = useMind(app, rink)
  const [name, setName] = useState('')
  const [body, setBody] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function create() {
    const typed = name
      .trim()
      .replace(/^\/+/, '')
      .replace(/^skills\//, '')
    if (!typed) return setError('Enter a file name.')
    const file = /\.\w+$/.test(typed) ? typed : typed + '.md'
    if (all.includes(file)) return setError(file + ' already exists.')
    setBusy(true)
    setError('')
    try {
      await saveProfile(
        app,
        rink,
        { mind: { ...rink.mind, [file]: body } },
        (current) => current.mind[file] === body,
      )
      close()
      app.toast(`Created ${file}.`)
      app.open('rink', rink.id + '/file/' + encodeURIComponent(file))
    } catch (cause) {
      setError(describe(cause))
      setBusy(false)
    }
  }
  return (
    <Dialog open title="New file" onClose={() => !busy && close()}>
      <form
        id={id}
        className="rk-pr-form"
        onSubmit={(event) => {
          event.preventDefault()
          if (!busy) void create()
        }}
      >
        <TextField
          label="File name"
          placeholder="STYLE.md"
          value={name}
          onChange={(e) => {
            setName(e.target.value)
            setError('')
          }}
        />
        <Field label="Content" id={id + '-body'}>
          <textarea
            id={id + '-body'}
            className="rk-text"
            rows={7}
            placeholder={'Markdown ' + rink.name + ' keeps…'}
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
        </Field>
      </form>
      <footer>
        {error && <ProfileNotice message={error} />}
        <Button variant="quiet" disabled={busy} onClick={close}>
          Cancel
        </Button>
        <Button type="submit" form={id} disabled={busy}>
          {busy ? 'Creating…' : 'Create file'}
        </Button>
      </footer>
    </Dialog>
  )
}
