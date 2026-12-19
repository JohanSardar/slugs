import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Button, Dialog, Switch, TextField } from '@ghoul/ui'
import { Mic, Paperclip, Square, TextCursorInput } from 'lucide-react'
import { api, describe, post } from '../client.ts'
import { Disclosure } from '../ghoul/index.ts'
import { record } from './record.ts'
import './voice.css'

type Props = {
  onClose(): void
  insert(text: string): void
  onFile(file: File, upload: string): Promise<boolean>
}

type Recording = Awaited<ReturnType<typeof record>>

type Capture =
  | { phase: 'ready' | 'requesting' | 'finishing' }
  | { phase: 'recording'; stop: () => void }
  | ({ phase: 'review' } & Recording)

export function Timer() {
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

export function microphoneError(error: unknown) {
  if (error instanceof DOMException) {
    if (error.name === 'NotAllowedError' || error.name === 'SecurityError')
      return window.rinkieDesktop?.platform === 'darwin'
        ? 'Allow Rinkie in System Settings → Privacy & Security → Microphone. If needed, quit and reopen Rinkie.'
        : 'Allow microphone access in your privacy settings, then try again.'
    if (error.name === 'NotFoundError') return 'Connect a microphone, then try again.'
    if (error.name === 'NotReadableError')
      return 'Your microphone is unavailable. Check the input device and try again.'
    return 'Could not read the recording. Check your microphone and try again.'
  }
  return describe(error)
}

// Only a user's explicit switch can hand the microphone to a separate voice note.
export type LiveMicrophone = { requesting: boolean; stop(): void }
export const LiveInput = createContext<LiveMicrophone | undefined>(undefined)

export function Voice(props: Props) {
  const live = useContext(LiveInput)
  const [capture, set] = useState<Capture>({ phase: 'ready' })
  const [error, fail] = useState('')
  const active = useRef<AbortController>(null)
  const close = () => {
    active.current?.abort()
    props.onClose()
  }
  useLayoutEffect(() => {
    window.addEventListener('pagehide', close)
    window.addEventListener('hashchange', close)
    return () => {
      active.current?.abort()
      window.removeEventListener('pagehide', close)
      window.removeEventListener('hashchange', close)
    }
  }, [])

  async function start() {
    live?.stop()
    const controller = new AbortController()
    active.current = controller
    fail('')
    set({ phase: 'requesting' })
    try {
      const result = await record(controller.signal, (stop) => set({ phase: 'recording', stop }))
      if (!controller.signal.aborted) set({ phase: 'review', ...result })
    } catch (e) {
      if (!controller.signal.aborted) {
        fail(microphoneError(e))
        set({ phase: 'ready' })
      }
    }
  }

  return (
    <Dialog title="Voice note" open onClose={close}>
      {capture.phase === 'review' ? (
        <Review {...props} {...capture} />
      ) : (
        <>
          {error ? (
            <p role="alert">{error}</p>
          ) : (
            <p role="status" className="rk-voice-status">
              {capture.phase === 'ready' &&
                (live?.requesting
                  ? 'Switching cancels the live microphone request and starts a separate voice note.'
                  : live
                    ? 'Switching stops live recording and keeps the clip for review. Record a separate note here.'
                    : 'Record on this device. Listen back before adding audio or text to your draft.')}
              {capture.phase === 'requesting' && 'Waiting for microphone access…'}
              {capture.phase === 'recording' && (
                <>
                  Recording <Timer />
                </>
              )}
              {capture.phase === 'finishing' && 'Preparing audio…'}
            </p>
          )}
          <footer>
            <Button variant="quiet" onClick={close}>
              {capture.phase === 'recording' ? 'Discard' : 'Cancel'}
            </Button>
            {capture.phase === 'ready' && (
              <Button onClick={start}>
                <Mic size={16} />
                {live ? 'Switch and record' : error ? 'Try again' : 'Record'}
              </Button>
            )}
            {capture.phase === 'recording' && (
              <Button
                autoFocus
                onClick={() => {
                  set({ phase: 'finishing' })
                  capture.stop()
                }}
              >
                <Square size={12} fill="currentColor" /> Stop
              </Button>
            )}
          </footer>
        </>
      )}
    </Dialog>
  )
}

function Review({ clip, interrupted, silent, insert, onFile, onClose }: Props & Recording) {
  // A save can succeed even if its response never reaches this dialog.
  const [upload] = useState(() => crypto.randomUUID())
  const [name, rename] = useState('Voice note.wav')
  const [source, show] = useState('')
  const [available, configure] = useState<boolean | 'offline'>()
  const [error, fail] = useState('')
  const [text, edit] = useState<string>()
  const [include, toggle] = useState(false)
  const [busy, work] = useState<'transcribe' | 'attach'>()
  const request = useRef<AbortController>(null)
  const mounted = useRef(false)
  const attach = text === undefined || include
  const destination = location.host
  const action = !attach ? 'Insert text' : text ? 'Add both to draft' : 'Attach audio'

  function check() {
    const controller = new AbortController()
    request.current = controller
    fail('')
    configure(undefined)
    void api<{ configured: boolean }>('voice', 'GET', undefined, controller.signal)
      .then(({ configured }) => {
        if (!controller.signal.aborted) configure(configured)
      })
      .catch(() => {
        if (!controller.signal.aborted) configure('offline')
      })
  }
  useLayoutEffect(() => {
    mounted.current = true
    const url = URL.createObjectURL(clip)
    show(url)
    if (!silent) check()
    return () => {
      mounted.current = false
      request.current?.abort()
      URL.revokeObjectURL(url)
    }
  }, [clip, silent])

  async function transcribe() {
    const controller = new AbortController()
    request.current = controller
    work('transcribe')
    fail('')
    try {
      const result = await post<{ text: string }>('voice', clip, controller.signal)
      if (!controller.signal.aborted) edit(result.text)
    } catch (e) {
      if (!controller.signal.aborted)
        fail(e instanceof TypeError ? 'Could not reach this Instance. Try again.' : describe(e))
    } finally {
      if (!controller.signal.aborted) work(undefined)
    }
  }

  async function add() {
    if (attach) {
      work('attach')
      fail('')
      const done = await onFile(new File([clip], name, { type: clip.type }), upload).catch(
        () => false,
      )
      if (!mounted.current) return
      work(undefined)
      if (!done)
        return fail(
          'Could not confirm the upload. If it reached the Library, retry with the same name.',
        )
    }
    // Let the dialog restore its trigger first so the editor can take focus.
    flushSync(onClose)
    if (text) insert(text)
  }

  function dictation() {
    if (silent)
      return <p role="alert">The recording is silent. Check the microphone, then record again.</p>
    if (available === undefined) return <small role="status">Checking dictation…</small>
    if (available === 'offline')
      return (
        <div className="rk-voice-dictate">
          <Button size="small" variant="quiet" disabled={!!busy} onClick={check}>
            Retry
          </Button>
          <small role="alert">Could not check dictation on this Instance.</small>
        </div>
      )
    if (available)
      return (
        <div className="rk-voice-dictate">
          {busy === 'transcribe' ? (
            <Button
              variant="quiet"
              onClick={() => {
                request.current?.abort()
                work(undefined)
              }}
            >
              Cancel dictation
            </Button>
          ) : (
            <Button variant="quiet" disabled={!!busy} onClick={transcribe}>
              <TextCursorInput size={16} /> Transcribe
            </Button>
          )}
          <small role="status">
            {busy === 'transcribe'
              ? 'Transcribing…'
              : 'Whisper processes the audio on ' + destination + ' without saving it.'}
          </small>
        </div>
      )
    return (
      <Disclosure summary="Dictation isn’t set up" bodyClassName="rk-voice-setup">
        <p>
          Dictation turns a recording into text on the computer that runs Rinkie. The person who
          manages that computer can add it using the Rinkie voice guide. You can still attach this
          recording.
        </p>
        <Button size="small" variant="quiet" disabled={!!busy} onClick={check}>
          Check again
        </Button>
      </Disclosure>
    )
  }

  return (
    <>
      <div className="rk-stack rk-voice-review">
        {interrupted && (
          <p role="alert">Recording stopped unexpectedly. Check the audio before adding it.</p>
        )}
        <audio aria-label="Voice recording" controls preload="metadata" src={source || undefined} />
        {text === undefined ? (
          dictation()
        ) : (
          <>
            <label className="rk-field">
              Transcript
              <textarea
                autoFocus
                rows={3}
                value={text}
                disabled={!!busy}
                onChange={(e) => edit(e.target.value)}
              />
            </label>
            <Switch
              label="Include audio"
              checked={include}
              disabled={!!busy}
              onChange={() => toggle(!include)}
            />
          </>
        )}
        {attach && (
          <div className="rk-voice-name">
            <TextField
              label="File name"
              value={name}
              autoComplete="off"
              disabled={busy === 'attach'}
              onChange={(e) => rename(e.target.value)}
            />
            <small>Attaching saves audio to the Library on {destination}.</small>
          </div>
        )}
        {error && <p role="alert">{error}</p>}
      </div>
      <footer>
        <Button variant="quiet" disabled={busy === 'attach'} onClick={onClose}>
          Discard
        </Button>
        <Button onClick={add} disabled={!!busy || (attach ? !name.trim() : !text?.trim())}>
          {attach && !text && <Paperclip size={16} />}
          {busy === 'attach' ? 'Attaching…' : action}
        </Button>
      </footer>
    </>
  )
}
