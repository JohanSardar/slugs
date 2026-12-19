import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type { Node as Doc } from 'prosemirror-model'
import { TextSelection } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'
import { Button, IconButton } from '@ghoul/ui'
import { Square, X } from 'lucide-react'
import { api, describe, post, RequestError } from '../client.ts'
import { stopReading } from './readAloud.ts'
import { record } from './record.ts'
import './voice.css'

type State =
  | { phase: 'idle' | 'checking' | 'requesting' | 'finishing' }
  | { phase: 'recording'; stop(): void }
  | { phase: 'transcribing' }
  | { phase: 'failed'; message: string; clip?: Blob; setup?: boolean; again?: boolean }

// Where the transcript belongs: the caret or selection when dictation began,
// carried through every edit made while the owner keeps typing.
type Place = { from: number; to: number; selected: string; doc: Doc }

function Timer() {
  const [elapsed, set] = useState(0)
  useEffect(() => {
    const start = performance.now()
    const id = setInterval(() => set(Math.floor((performance.now() - start) / 1000)), 1000)
    return () => clearInterval(id)
  }, [])
  return (
    <span role="timer" className="rk-voice-time">
      {Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, '0')}
    </span>
  )
}

function microphoneError(error: unknown) {
  if (error instanceof DOMException) {
    if (error.name === 'NotAllowedError' || error.name === 'SecurityError')
      return window.slugsDesktop?.platform === 'darwin'
        ? 'Allow Slugs in System Settings → Privacy & Security → Microphone. If needed, quit and reopen Slugs.'
        : 'Allow microphone access in your privacy settings, then try again.'
    if (error.name === 'NotFoundError') return 'Connect a microphone, then try again.'
    if (error.name === 'NotReadableError')
      return 'Your microphone is unavailable. Check the input device and try again.'
    return 'Could not read the recording. Check your microphone and try again.'
  }
  return describe(error)
}

const setupHelp = 'Dictation needs whisper.cpp and a model on this Instance.'

/** Maps a position across one edit. A position inside or right after the edit moves past it. */
function map(pos: number, before: Doc, after: Doc, left: boolean) {
  const start = before.content.findDiffStart(after.content)
  if (start === null || pos < start || (left && pos === start)) return pos
  let { a, b } = before.content.findDiffEnd(after.content)!
  const overlap = start - Math.min(a, b)
  if (overlap > 0) {
    a += overlap
    b += overlap
  }
  return pos >= a ? pos + b - a : b
}

const spaceless = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u

/** Separates the transcript from adjacent words. Punctuation and spaceless scripts join directly. */
function spaced(doc: Doc, from: number, to: number, text: string) {
  const $from = doc.resolve(from),
    $to = doc.resolve(to)
  const before = $from.parent.textBetween(
    Math.max(0, $from.parentOffset - 1),
    $from.parentOffset,
    undefined,
    '￼',
  )
  const after = $to.parent.textBetween(
    $to.parentOffset,
    Math.min($to.parent.content.size, $to.parentOffset + 1),
    undefined,
    '￼',
  )
  const lead =
    before && !/[\s([{“‘"'/-]/u.test(before) && !spaceless.test(before) && !spaceless.test(text[0])
  const trail =
    /[\p{L}\p{N}￼([{“‘]/u.test(after) && !spaceless.test(after) && !spaceless.test(text.at(-1)!)
  return (lead ? ' ' : '') + text + (trail ? ' ' : '')
}

/**
 * Dictation into the composer's draft. The draft stays editable while the owner speaks;
 * the transcript lands where the caret was when dictation began.
 */
export function useDictation({
  view,
  empty,
  attach,
}: {
  view: RefObject<EditorView | null>
  empty: boolean
  attach(file: File): Promise<boolean>
}) {
  const [state, set] = useState<State>({ phase: 'idle' })
  const active = useRef<AbortController>(null)
  const place = useRef<Place>(null)
  const busy = state.phase !== 'idle' && state.phase !== 'failed'

  useLayoutEffect(() => {
    const release = () => active.current?.abort()
    window.addEventListener('pagehide', release)
    return () => {
      window.removeEventListener('pagehide', release)
      release()
    }
  }, [])

  function track(doc: Doc) {
    const p = place.current
    if (!p || p.doc === doc) return
    place.current = {
      ...p,
      from: map(p.from, p.doc, doc, true),
      to: map(p.to, p.doc, doc, false),
      doc,
    }
  }

  function commit(transcript: string) {
    const v = view.current
    const p = place.current
    if (!v || !p || v.isDestroyed) return
    track(v.state.doc)
    const { doc } = v.state
    const near = (pos: number) =>
      TextSelection.near(doc.resolve(Math.min(Math.max(pos, 0), doc.content.size))).from
    const to = near(p.to)
    let from = near(p.from)
    // Replace the selection only if it still holds the words chosen before speaking.
    if (from > to || doc.textBetween(from, to, '\n', '￼') !== p.selected) from = to
    const text = spaced(doc, from, to, transcript)
    const tr = v.state.tr.insertText(text, from, to)
    tr.setSelection(TextSelection.create(tr.doc, from + text.length))
    v.dispatch(tr.scrollIntoView())
    v.focus()
  }

  function begin() {
    active.current?.abort()
    const controller = new AbortController()
    active.current = controller
    return controller.signal
  }

  async function transcribe(clip: Blob) {
    const signal = begin()
    set({ phase: 'transcribing' })
    try {
      const { text } = await post<{ text: string }>('voice', clip, signal)
      if (signal.aborted) return
      commit(text)
      place.current = null
      set({ phase: 'idle' })
    } catch (e) {
      if (signal.aborted) return
      if (e instanceof RequestError && e.status === 503)
        set({ phase: 'failed', message: setupHelp, clip, setup: true })
      else
        set({
          phase: 'failed',
          clip,
          message: e instanceof TypeError ? 'Could not reach this Instance.' : describe(e),
        })
    }
  }

  async function start() {
    const v = view.current
    if (busy || !v) return
    stopReading()
    const { selection, doc } = v.state
    place.current = {
      from: selection.from,
      to: selection.to,
      selected: doc.textBetween(selection.from, selection.to, '\n', '￼'),
      doc,
    }
    const signal = begin()
    set({ phase: 'checking' })
    try {
      // The setup check carries no audio. Without a model, keep the microphone off.
      const { configured } = await api<{ configured: boolean }>('voice', 'GET', undefined, signal)
      if (signal.aborted) return
      if (!configured) return set({ phase: 'failed', message: setupHelp, setup: true, again: true })
    } catch {
      if (!signal.aborted)
        set({ phase: 'failed', message: 'Could not reach this Instance.', again: true })
      return
    }
    set({ phase: 'requesting' })
    try {
      const result = await record(signal, (stop) => set({ phase: 'recording', stop }))
      if (signal.aborted) return
      if (result.silent)
        set({
          phase: 'failed',
          message: 'No sound reached the microphone. Check the input device, then try again.',
          again: true,
        })
      else if (result.interrupted)
        set({
          phase: 'failed',
          message: 'Recording stopped unexpectedly.',
          clip: result.clip,
        })
      else await transcribe(result.clip)
    } catch (e) {
      if (!signal.aborted) set({ phase: 'failed', message: microphoneError(e), again: true })
    }
  }

  function stop() {
    if (state.phase !== 'recording') return
    set({ phase: 'finishing' })
    state.stop()
  }

  /** Discards a recording or transcript in progress and keeps the draft as it is. */
  function cancel() {
    active.current?.abort()
    place.current = null
    set({ phase: 'idle' })
    view.current?.focus()
  }

  async function keep(clip: Blob) {
    const file = new File([clip], 'Voice note.wav', { type: clip.type })
    cancel()
    await attach(file)
  }

  const recording = state.phase === 'recording'
  const replacing = !!place.current?.selected
  const status =
    state.phase === 'checking'
      ? 'Starting dictation…'
      : state.phase === 'requesting'
        ? 'Waiting for microphone access…'
        : state.phase === 'finishing'
          ? 'Preparing audio…'
          : state.phase === 'transcribing'
            ? 'Transcribing on ' + location.host + '…'
            : undefined

  const row =
    state.phase === 'idle' ? null : state.phase === 'failed' ? (
      <div className="rk-dictation" role="group" aria-label="Dictation">
        <span role="alert">{state.message}</span>
        <div>
          {state.clip && (
            <>
              <Button size="small" variant="quiet" onClick={() => void transcribe(state.clip!)}>
                {state.setup ? 'Check again' : 'Retry'}
              </Button>
              <Button size="small" variant="quiet" onClick={() => void keep(state.clip!)}>
                Attach audio
              </Button>
            </>
          )}
          {state.again && (
            <Button size="small" variant="quiet" onClick={() => void start()}>
              {state.setup ? 'Check again' : 'Try again'}
            </Button>
          )}
          <IconButton size="small" variant="quiet" label="Dismiss" title="Dismiss" onClick={cancel}>
            <X size={14} />
          </IconButton>
        </div>
      </div>
    ) : (
      <div className="rk-dictation" role="group" aria-label="Dictation">
        <span role="status">
          {recording ? (
            <>
              Recording <Timer />
              {(!empty || replacing) && (
                <> · {replacing ? 'replaces the selected text' : 'adds text at your cursor'}</>
              )}
            </>
          ) : (
            status
          )}
        </span>
        <div>
          <Button size="small" variant="quiet" title="Cancel  Esc" onClick={cancel}>
            Cancel
          </Button>
          {recording && (
            <Button size="small" variant="quiet" title="Stop and add text" onClick={stop}>
              <Square size={11} fill="currentColor" />
              Stop
            </Button>
          )}
        </div>
      </div>
    )

  return {
    busy,
    row,
    track,
    start,
    toggle: () => (recording ? stop() : busy ? undefined : void start()),
    /** Escape ends dictation first. Returns true when it handled the key. */
    escape() {
      if (state.phase === 'idle') return false
      cancel()
      return true
    },
    placeholder: recording
      ? 'Listening… Choose Stop when you’re done.'
      : state.phase === 'transcribing' || state.phase === 'finishing'
        ? 'Transcribing…'
        : undefined,
  }
}
