import { Check } from 'lucide-react'
import { useId, useState } from 'react'
import { Button } from '@ghoul/ui'
import type { Ref } from '../../../packages/contracts/index.ts'
import { filePath, useApp } from '../client.ts'
import { displayName, kindOf } from '../library/kinds.ts'
import { KindIcon } from '../library/KindIcon.tsx'
import { Surface } from '../appearance/Surface.tsx'
import { useRespond } from './respond.ts'
import type { Of } from './parts.tsx'

const split = (value: string) =>
  value
    .split(/[,;]/)
    .map((name) => name.trim())
    .filter(Boolean)

/** A message to review. Every field can be edited before it goes back to the Rink. */
export function Draft({ card }: { card: Of<'draft'> }) {
  const heading = useId()
  const { ready, rink, answered, respond } = useRespond(card)
  const original = {
    to: card.to.join(', '),
    cc: card.cc?.join(', ') ?? '',
    subject: card.title,
    body: card.body,
  }
  const [fields, setFields] = useState(original)
  const [busy, setBusy] = useState(false)
  const sendLine = `Send “${card.title}”`
  const discardLine = `Discard “${card.title}”`
  const answer = answered((body) => body.startsWith(sendLine) || body.startsWith(discardLine))
  const edited = (Object.keys(fields) as (keyof typeof fields)[]).some(
    (key) => fields[key].trim() !== original[key].trim(),
  )
  const complete = split(fields.to).length > 0 && !!fields.body.trim()

  async function reply(send: boolean) {
    setBusy(true)
    const text = !send
      ? discardLine + '.'
      : edited
        ? [
            sendLine + ' with my edits.',
            [
              'To: ' + split(fields.to).join(', '),
              split(fields.cc).length && 'Cc: ' + split(fields.cc).join(', '),
              'Subject: ' + fields.subject.trim(),
            ]
              .filter(Boolean)
              .join('\n'),
            fields.body.trim(),
          ].join('\n\n')
        : sendLine + '.'
    await respond(text)
    setBusy(false)
  }
  const field = (name: 'to' | 'cc' | 'subject', label: string) => (
    <label className="rk-draft-field">
      <span>{label}</span>
      <input
        value={fields[name]}
        readOnly={!!answer}
        spellCheck={name === 'subject'}
        autoComplete="off"
        onChange={(event) => setFields({ ...fields, [name]: event.target.value })}
      />
    </label>
  )
  return (
    <section
      className="rk-rich"
      data-type="draft"
      data-answered={!!answer || undefined}
      aria-labelledby={heading}
    >
      <Surface region="card" />
      <h3 className="rk-sr" id={heading}>
        Draft: {card.title}
      </h3>
      {field('to', 'To')}
      {card.cc && field('cc', 'Cc')}
      {field('subject', 'Subject')}
      <textarea
        className="rk-draft-body"
        aria-label="Message"
        value={fields.body}
        readOnly={!!answer}
        rows={Math.min(18, fields.body.split('\n').length + 1)}
        onChange={(event) => setFields({ ...fields, body: event.target.value })}
      />
      {!!card.attachments?.length && (
        <ul className="rk-draft-files" aria-label="Attachments">
          {card.attachments.map((file, i) => (
            <li key={i}>
              <Chip file={file} />
            </li>
          ))}
        </ul>
      )}
      <footer className="rk-draft-foot">
        {answer ? (
          <p role="status">
            {answer.startsWith(sendLine) ? (
              <>
                <Check size={15} aria-hidden />
                You asked {rink} to send this
              </>
            ) : (
              'Discarded'
            )}
          </p>
        ) : (
          <>
            {edited && (
              <Button
                variant="quiet"
                size="small"
                disabled={busy}
                onClick={() => setFields(original)}
              >
                Undo edits
              </Button>
            )}
            <span className="rk-draft-space" />
            <Button
              variant="quiet"
              size="small"
              disabled={busy || !ready}
              onClick={() => reply(false)}
            >
              Discard
            </Button>
            <Button
              variant="solid"
              size="small"
              disabled={busy || !ready || !complete}
              onClick={() => reply(true)}
            >
              Send
            </Button>
          </>
        )}
      </footer>
    </section>
  )
}

function Chip({ file }: { file: Ref }) {
  const app = useApp()
  const row = app.state.files.find((f) => f.file === file.file && f.version === file.version)
  if (!row) return <span className="rk-draft-file">File unavailable</span>
  const kind = kindOf(row)
  return (
    <button
      type="button"
      className="rk-draft-file"
      title="Open in Library"
      onClick={() => app.open('library', file.file + ':' + file.version)}
    >
      {kind === 'image' ? <img src={filePath(file)} alt="" /> : <KindIcon kind={kind} />}
      <span>{displayName(row)}</span>
    </button>
  )
}
