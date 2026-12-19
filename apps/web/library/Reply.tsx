import { ArrowUp, ChevronDown } from 'lucide-react'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { IconButton } from '@ghoul/ui'
import type { LibraryFile } from '../../../packages/contracts/index.ts'
import { describe, submitMessage, useApp } from '../client.ts'
import { Mark } from '../Mark.tsx'
import { usePartial } from '../instance.ts'
import { Markdown } from '../rich/index.tsx'
import { displayName } from './kinds.ts'

/** Messages about one file go to the Rink that saved it, in the conversation it came from. */
export function useFileChat(row: LibraryFile) {
  const app = useApp()
  const chat = app.state.chats.find((c) => c.id === row.chat)
  const rink = app.state.rinks.find((r) => r.id === row.rink)
  const [sent, setSent] = useState('')
  return {
    chat,
    rink,
    sent,
    dismiss: () => setSent(''),
    async send(text: string, quote?: string) {
      if (!chat) return false
      const id = crypto.randomUUID()
      try {
        await submitMessage({
          id,
          chat: chat.id,
          body: ' ' + text.trim(),
          parts: [
            {
              type: 'file',
              file: row.file,
              version: row.version,
              label: displayName(row),
              icon: 'file',
              note: quote || undefined,
              at: 0,
            },
          ],
          targets: rink && chat.members.includes(rink.id) ? [rink.id] : undefined,
        })
        setSent(id)
        void app.refresh()
        return true
      } catch (cause) {
        app.toast(describe(cause))
        return false
      }
    },
  }
}

type Talk = ReturnType<typeof useFileChat>

/** One line that grows with its text. Enter sends and Shift Enter adds a line. */
export function ReplyField({
  label,
  autoFocus,
  onSend,
  onCancel,
}: {
  label: string
  autoFocus?: boolean
  onSend(text: string): Promise<boolean>
  onCancel?(): void
}) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    if (autoFocus) input.current?.focus({ preventScroll: true })
  }, [autoFocus])
  const submit = async () => {
    if (!text.trim() || busy) return
    setBusy(true)
    if (await onSend(text)) setText('')
    setBusy(false)
  }
  return (
    <form
      className="rk-reply"
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
    >
      <textarea
        ref={input}
        rows={1}
        aria-label={label}
        placeholder={label}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event: KeyboardEvent) => {
          if (event.nativeEvent.isComposing) return
          if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault()
            void submit()
          } else if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            if (onCancel) onCancel()
            else input.current?.blur()
          }
        }}
      />
      <IconButton
        label="Send"
        variant="solid"
        size="small"
        type="submit"
        disabled={!text.trim() || busy}
      >
        <ArrowUp size={16} />
      </IconButton>
    </form>
  )
}

/** The bar at the bottom of a page, with the Rink's answer to the last question above it. */
export function ReplyBar({ talk, label }: { talk: Talk; label: string }) {
  const { state, goChat } = useApp()
  const [open, setOpen] = useState(true)
  const foot = useRef<HTMLDivElement>(null)
  // The page ends above this bar, however tall the answer is.
  useEffect(() => {
    const el = foot.current!
    const observer = new ResizeObserver(() =>
      el.parentElement?.style.setProperty('--foot', el.offsetHeight + 'px'),
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  const answer = state.messages.findLast((m) => m.reply === talk.sent && m.role === 'assistant')
  const run = state.runs.findLast((r) => r.origin === talk.sent)
  const stopped = run && ['failed', 'stopped'].includes(run.state)
  const partial = usePartial(run)
  const text = answer?.body || (stopped ? run.error || 'No answer arrived.' : partial)
  return (
    <div className="rk-reader-foot" ref={foot}>
      {talk.sent && talk.chat && (
        <section className="rk-reader-answer" aria-label="Answer" data-open={open || undefined}>
          <header>
            <Mark rink={talk.rink} size={18} decorative />
            <button
              type="button"
              aria-expanded={open}
              onClick={() => setOpen(!open)}
              title={open ? 'Collapse' : 'Expand'}
            >
              <span role="status">
                {answer || stopped
                  ? (talk.rink?.name ?? 'Answer')
                  : (run?.progress ?? `${talk.rink?.name ?? 'Your Rink'} is reading this`)}
              </span>
              <ChevronDown size={15} aria-hidden />
            </button>
          </header>
          {text && (
            <div className="rk-fold" data-open={open || undefined} inert={!open}>
              <div>
                <div className="rk-reader-answer-body">
                  <Markdown body={text} />
                  <button
                    type="button"
                    className="rk-reader-open"
                    onClick={() => goChat(talk.chat!.id, answer?.id ?? talk.sent)}
                  >
                    Open conversation
                  </button>
                </div>
              </div>
            </div>
          )}
        </section>
      )}
      <ReplyField label={label} onSend={(body) => talk.send(body)} />
    </div>
  )
}
