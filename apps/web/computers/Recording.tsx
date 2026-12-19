import { Button, Dialog } from '@ghoul/ui'
import { Play, Square, Video } from 'lucide-react'
import {
  createContext,
  type Dispatch,
  type PropsWithChildren,
  type RefObject,
  type SetStateAction,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { useApp } from '../client.ts'
import type { Computer } from './io.ts'
import type { Image } from './preview.ts'
import './recording.css'

type Frame = (id: string, image: Image) => void
type Take = {
  computer: string
  name: string
  started: Date
  file?: File
  downloaded?: boolean
  saving?: string
}
type Clip = Take & { file: File }
const Recordings = createContext<[Take[], Dispatch<SetStateAction<Take[]>>] | null>(null)

// Mount inside the paired workspace. A final data event may outlive Screen,
// but neither clips nor the unsaved-page warning may outlive that workspace.
export function RecordingSession({ children }: PropsWithChildren) {
  const state = useState<Take[]>([])
  const unsaved = state[0].some((take) => !take.downloaded)
  const setTakes = state[1]
  useLayoutEffect(
    () =>
      window.rinkieDesktop?.onVideoSaved?.((url) => {
        setTakes((takes) =>
          takes.map((take) =>
            take.saving === url ? { ...take, downloaded: true, saving: undefined } : take,
          ),
        )
      }),
    [setTakes],
  )
  useLayoutEffect(() => {
    if (!unsaved) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [unsaved])
  return <Recordings value={state}>{children}</Recordings>
}

const unsupported = 'This browser can’t record video. You can still watch live.'

function capture(id: string, ready: () => void, done: (video?: Blob, error?: string) => void) {
  let recorder: MediaRecorder | undefined
  let context: CanvasRenderingContext2D | undefined
  let closed = false
  let interrupted = false
  let paint = 0
  const parts: Blob[] = []

  function stop(error?: string) {
    if (closed) return
    closed = true
    cancelAnimationFrame(paint)
    if (!recorder) return done(undefined, error || 'No live frames arrived. Try recording again.')
    if (error) interrupted = true
    if (recorder.state !== 'inactive') recorder.stop()
  }

  function open(width: number, height: number) {
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d', { alpha: false })
    if (!ctx) throw Error()
    const stream = canvas.captureStream()
    const release = () => stream.getTracks().forEach((track) => track.stop())
    try {
      const h264 = 'video/mp4;codecs=avc1'
      const writer = new MediaRecorder(
        stream,
        MediaRecorder.isTypeSupported(h264) ? { mimeType: h264 } : undefined,
      )
      writer.ondataavailable = (event) => {
        if (event.data.size) parts.push(event.data)
      }
      writer.onerror = () => {
        interrupted = true
      }
      writer.onstop = () => {
        cancelAnimationFrame(paint)
        release()
        const blob = new Blob(parts, { type: parts[0]?.type || writer.mimeType })
        parts.length = 0
        context = recorder = undefined
        if (!blob.size) done(undefined, 'No video was captured. Try recording again.')
        else done(blob, interrupted || !closed ? 'Recording was interrupted. Check the video.' : '')
        closed = true
      }
      writer.start()
      recorder = writer
      // Screen Relay can send just one frame on an idle desktop. Repaint
      // those same pixels at the browser's cadence to keep video time moving.
      function hold() {
        if (closed || !context) return
        if (document.hidden) return stop()
        context.drawImage(canvas, 0, 0)
        paint = requestAnimationFrame(hold)
      }
      paint = requestAnimationFrame(hold)
      ready()
      return ctx
    } catch (error) {
      release()
      throw error
    }
  }

  const frame: Frame = (key, image) => {
    if (key !== id || closed) return
    if (document.hidden) return stop()
    try {
      const w = 'displayWidth' in image ? image.displayWidth : image.naturalWidth
      const h = 'displayHeight' in image ? image.displayHeight : image.naturalHeight
      context ??= open(w, h)
      // Encoders expect stable geometry. Fit a resized desktop without cropping.
      const { width, height } = context.canvas
      const scale = Math.min(width / w, height / h)
      const x = w * scale,
        y = h * scale
      context.clearRect(0, 0, width, height)
      context.drawImage(image, (width - x) / 2, (height - y) / 2, x, y)
    } catch {
      stop(unsupported)
    }
  }
  return { frame, stop }
}

function useTakes() {
  const session = useContext(Recordings)
  if (!session) throw Error('Recording needs a paired workspace.')
  const [takes, setTakes] = session
  function update(started: Date, change?: Partial<Take>) {
    setTakes((all) =>
      change
        ? all.map((item) => (item.started === started ? { ...item, ...change } : item))
        : all.filter((item) => item.started !== started),
    )
  }

  return { takes, setTakes, update }
}

export function useRecording(computer: Computer, streaming: boolean, screenName: string) {
  const { setTakes, update } = useTakes()
  const toggle = useRef<HTMLButtonElement>(null)
  const watch = useRef<HTMLButtonElement>(null)
  const [status, setStatus] = useState('')
  const [problem, setProblem] = useState('')
  const [frame, setFrame] = useState<Frame>()
  const current = useRef<ReturnType<typeof capture>>(undefined)

  useLayoutEffect(() => {
    const stop = () => current.current?.stop()
    document.addEventListener('visibilitychange', stop)
    window.addEventListener('pagehide', stop)
    return () => {
      document.removeEventListener('visibilitychange', stop)
      window.removeEventListener('pagehide', stop)
      stop()
    }
  }, [computer.id, streaming])

  function start() {
    if (current.current || !streaming || document.hidden) return
    if (!window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream)
      return setProblem(unsupported)
    const started = new Date()
    setTakes((all) => [{ started, computer: computer.id, name: screenName }, ...all])
    setProblem('')
    setStatus('Waiting for a fresh frame…')
    const next = capture(
      computer.id,
      () => setStatus('Recording ' + screenName + ' only'),
      (blob, error) => {
        current.current = undefined
        setStatus('')
        setProblem(error || '')
        if (!blob) return update(started)
        const suffix = blob.type.startsWith('video/mp4') ? '.mp4' : '.webm'
        const name = 'Screen ' + started.toISOString().replaceAll(':', '-') + suffix
        const file = new File([blob], name, { type: blob.type })
        update(started, { file })
      },
    )
    // A new callback starts a fresh authorized preview. Keep it inert after
    // Stop so finishing a recording doesn't disturb the live view.
    current.current = next
    setFrame(() => next.frame)
  }

  const label = status ? 'Stop recording' : 'Record ' + screenName + ' only'
  return {
    frame,
    watch,
    toggle,
    active: !!status,
    controls: streaming && (
      <Button
        size="small"
        variant="quiet"
        ref={toggle}
        aria-label={label}
        title={label}
        aria-pressed={!!status}
        onClick={() => (status ? current.current?.stop() : start())}
      >
        {status ? (
          <>
            <Square size={14} /> Stop
          </>
        ) : (
          <>
            <Video size={16} /> Record
          </>
        )}
      </Button>
    ),
    panel: (
      <>
        {status && (
          <p className="rk-computer-note" role="status">
            {status}
          </p>
        )}
        {problem && (
          <p className="rk-computer-problem" role="alert">
            {problem}
          </p>
        )}
        <LocalRecordings computer={computer} watch={watch} />
      </>
    ),
  }
}

export function LocalRecordings({
  computer,
  watch,
}: {
  computer?: Computer
  watch?: RefObject<HTMLButtonElement | null>
}) {
  const { state } = useApp()
  const { takes, update } = useTakes()
  const list = takes.filter(
    (item): item is Clip =>
      !!item.file &&
      (computer
        ? item.computer === computer.id
        : !state.computers.some((c) => c.id === item.computer)),
  )
  const [selected, select] = useState<Date>()
  const review = list.find((item) => item.started === selected)
  if (!list.length) return null
  return (
    <>
      <div className="rk-computer-tools">
        {list.map((clip) => (
          <Button
            key={clip.file.name}
            variant="quiet"
            size="small"
            onClick={() => select(clip.started)}
          >
            <Play size={14} /> {computer ? 'Recording' : clip.name} ·{' '}
            {clip.started.toLocaleTimeString()}
          </Button>
        ))}
        {list.some((clip) => !clip.downloaded) && <small>Download before closing this tab.</small>}
      </div>
      {review && (
        <Playback
          clip={review}
          name={review.name}
          close={() => select(undefined)}
          downloaded={(url) =>
            update(
              review.started,
              window.rinkieDesktop?.onVideoSaved ? { saving: url } : { downloaded: true },
            )
          }
          discard={() => {
            select(undefined)
            update(review.started)
            requestAnimationFrame(() => watch?.current?.focus())
          }}
        />
      )}
    </>
  )
}

function Playback({
  clip,
  name,
  close,
  downloaded,
  discard,
}: {
  clip: Clip
  name: string
  close(): void
  downloaded(url: string): void
  discard(): void
}) {
  const [url, setUrl] = useState<string>()
  const [failed, setFailed] = useState(false)
  const [confirm, setConfirm] = useState(false)
  useLayoutEffect(() => {
    const src = URL.createObjectURL(clip.file)
    setUrl(src)
    return () => URL.revokeObjectURL(src)
  }, [clip.file])
  if (!url) return null
  function download() {
    if (!url) return
    const link = document.createElement('a')
    link.download = clip.file.name
    link.href = url
    link.click()
    downloaded(url)
  }
  return (
    <Dialog
      open
      title={name + ' · ' + clip.started.toLocaleTimeString()}
      onClose={close}
      initialFocus="content"
    >
      <video
        aria-label={name + ' recording'}
        controls
        playsInline
        src={url}
        onError={() => setFailed(true)}
        className="rk-recording"
      />
      {failed && (
        <p role="alert">Couldn’t play the recording here. Download it to try another player.</p>
      )}
      <p className="rk-computer-note">
        {confirm
          ? 'Discard this recording from this tab?'
          : 'Only in this tab. Download a copy to keep it.'}
      </p>
      <footer>
        {confirm ? (
          <>
            <Button variant="quiet" onClick={() => setConfirm(false)}>
              Cancel
            </Button>
            <Button onClick={discard}>Discard recording</Button>
          </>
        ) : (
          <>
            <Button variant="quiet" onClick={() => setConfirm(true)}>
              Discard…
            </Button>
            <Button onClick={download}>Download</Button>
          </>
        )}
      </footer>
    </Dialog>
  )
}
