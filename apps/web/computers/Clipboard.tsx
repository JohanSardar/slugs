import { ActionMenu, Button, Dialog } from '@ghoul/ui'
import { CircleAlert, Clipboard } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { post, useApp } from '../client.ts'
import { type Computer, endpoint, explain } from './io.ts'

type Props = { computer: Computer; disabled: boolean; paste(): void }

export function ClipboardMenu({ computer, disabled, paste }: Props) {
  const { toast } = useApp()
  const [direction, setDirection] = useState<'get' | 'set'>()
  const [text, setText] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const reading = useRef<AbortController>(undefined)
  const field = useRef<HTMLTextAreaElement>(null)
  const path = endpoint(computer.id) + '/clipboard'
  const { name, controlRevision } = computer

  useEffect(() => () => reading.current?.abort(), [])

  function close() {
    reading.current?.abort()
    setDirection(undefined)
    setError('')
    setText('')
    setPending(false)
  }

  async function read() {
    const { signal } = (reading.current = new AbortController())
    setDirection('get')
    setPending(true)
    setError('')
    try {
      const result = await post<{ text: string }>(path, { controlRevision }, signal)
      if (!signal.aborted) setText(result.text)
    } catch (cause) {
      if (!signal.aborted) setError(explain(cause))
    } finally {
      if (!signal.aborted) setPending(false)
    }
  }

  async function submit() {
    // A delayed write can finish after the owner has opened a new draft.
    const source = field.current
    setPending(true)
    setError('')
    try {
      if (direction === 'get') {
        await navigator.clipboard.writeText(text)
        toast('Copied to this device.')
      } else {
        await post(path, { controlRevision, text })
        toast('Clipboard updated on ' + name + '.')
      }
      if (source === field.current) close()
    } catch (cause) {
      if (source !== field.current)
        return toast(direction === 'get' ? 'Could not copy to this device.' : explain(cause))
      if (direction === 'get') {
        field.current?.select()
        setError('Copy the selected text manually.')
      } else {
        setError(explain(cause))
        source?.focus()
      }
      setPending(false)
    }
  }

  const view = direction === 'get'
  return (
    <>
      <ActionMenu
        label={'Clipboard on ' + name}
        trigger={
          <Clipboard size={16}>
            <title>{'Clipboard on ' + name}</title>
          </Clipboard>
        }
        size="small"
        items={[
          { label: 'View clipboard text…', disabled, onSelect: () => void read() },
          { label: 'Set clipboard text…', disabled, onSelect: () => setDirection('set') },
          { label: 'Paste on ' + name, disabled, shortcut: 'Ctrl V', onSelect: paste },
        ]}
      />
      {direction && (
        <Dialog open title={'Clipboard on ' + name} onClose={close}>
          <div className="rk-computer-form">
            <label>
              {view ? 'Clipboard text' : 'New clipboard text'}
              <textarea
                ref={field}
                rows={5}
                value={text}
                readOnly={view || pending}
                placeholder={
                  view
                    ? pending
                      ? 'Reading…'
                      : error
                        ? ''
                        : 'No text on the clipboard'
                    : 'Paste or type text'
                }
                autoComplete="off"
                spellCheck={false}
                onChange={(e) => {
                  setText(e.target.value)
                  setError('')
                }}
              />
            </label>
            {!view && (
              <p className="rk-computer-note">
                Apps and Slugs on {name} can use this text. It replaces the current clipboard.
              </p>
            )}
            {error && (
              <p role="alert" className="rk-computer-problem">
                <CircleAlert size={14} aria-hidden />
                <span>{error}</span>
              </p>
            )}
          </div>
          <footer>
            <Button variant="quiet" onClick={close}>
              {view || pending ? 'Close' : 'Cancel'}
            </Button>
            {view && error && !text ? (
              <Button onClick={() => void read()}>Try again</Button>
            ) : (
              <Button disabled={disabled || pending || !text} onClick={() => void submit()}>
                {view ? 'Copy to this device' : pending ? 'Setting…' : 'Set clipboard'}
              </Button>
            )}
          </footer>
        </Dialog>
      )}
    </>
  )
}
