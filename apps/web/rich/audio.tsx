import { ChevronDown, Pause, Play } from 'lucide-react'
import { useEffect, useId, useRef, useState, type CSSProperties } from 'react'
import type { Ref } from '../../../packages/contracts/index.ts'
import { filePath, useApp } from '../client.ts'
import { InlineMarkdown } from './markdown.tsx'
import type { Of } from './parts.tsx'

const BARS = 64
const speeds = [1, 1.5, 2]
// Decoding holds the whole recording in memory. A longer one keeps a plain track.
const DECODE_LIMIT = 25_000_000

type Wave = { peaks: number[]; duration: number }
const waves = new Map<string, Promise<Wave>>()

/** The recording's loudness over time, from the audio itself. */
function waveOf(src: string) {
  let pending = waves.get(src)
  if (!pending) {
    pending = (async () => {
      const response = await fetch(src, { credentials: 'same-origin' })
      if (!response.ok) throw new Error('Could not open this recording.')
      const context = new OfflineAudioContext(1, 1, 8000)
      const audio = await context.decodeAudioData(await response.arrayBuffer())
      const samples = audio.getChannelData(0)
      const step = samples.length / BARS
      const levels = Array.from({ length: BARS }, (_, bar) => {
        let sum = 0
        const from = Math.floor(bar * step)
        const to = Math.floor((bar + 1) * step)
        for (let i = from; i < to; i++) sum += samples[i] * samples[i]
        return Math.sqrt(sum / Math.max(1, to - from))
      })
      const loudest = Math.max(...levels) || 1
      return { peaks: levels.map((level) => level / loudest), duration: audio.duration }
    })()
    pending.catch(() => waves.delete(src))
    waves.set(src, pending)
  }
  return pending
}

const clock = (seconds: number) => {
  const whole = Math.max(0, Math.round(seconds))
  const minutes = Math.floor(whole / 60)
  const rest = String(whole % 60).padStart(2, '0')
  return minutes < 60
    ? `${minutes}:${rest}`
    : `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}:${rest}`
}

let playing: HTMLAudioElement | null = null

/** A compact player: play, speed, a waveform to scrub and the time. */
export function AudioPlayer({
  file,
  label,
  transcript,
}: {
  file: Ref
  label: string
  transcript?: string
}) {
  const app = useApp()
  const src = filePath(file)
  const bytes = app.state.files.find(
    (f) => f.file === file.file && f.version === file.version,
  )?.bytes
  const audio = useRef<HTMLAudioElement>(null)
  const root = useRef<HTMLDivElement>(null)
  const id = useId()
  const [on, setOn] = useState(false)
  const [at, setAt] = useState(0)
  const [length, setLength] = useState(0)
  const [speed, setSpeed] = useState(1)
  const [peaks, setPeaks] = useState<number[]>()
  const [failed, setFailed] = useState(false)
  const [open, setOpen] = useState(false)

  useEffect(() => {
    if (!root.current || bytes === undefined || bytes > DECODE_LIMIT) return
    let live = true
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return
      observer.disconnect()
      waveOf(src).then(
        (wave) => {
          if (!live) return
          setPeaks(wave.peaks)
          setLength(wave.duration)
        },
        // The player still works for a format only the media element can read.
        () => {},
      )
    })
    observer.observe(root.current)
    return () => {
      live = false
      observer.disconnect()
    }
  }, [src, bytes])
  useEffect(() => {
    if (!on) return
    let frame = 0
    const follow = () => {
      if (audio.current) setAt(audio.current.currentTime)
      frame = requestAnimationFrame(follow)
    }
    follow()
    return () => cancelAnimationFrame(frame)
  }, [on])

  const toggle = () => {
    const el = audio.current!
    if (!el.paused) return el.pause()
    if (playing && playing !== el) playing.pause()
    playing = el
    el.playbackRate = speed
    el.play().catch(() => setFailed(true))
  }
  const progress = length ? Math.min(1, at / length) : 0

  if (failed)
    return (
      <p className="rk-rich-empty" role="alert">
        Couldn’t play {label}.
      </p>
    )
  return (
    <div className="rk-audio" ref={root} role="group" aria-label={label}>
      <audio
        ref={audio}
        src={src}
        preload="metadata"
        onPlay={() => setOn(true)}
        onPause={() => setOn(false)}
        onEnded={() => {
          setOn(false)
          setAt(0)
          if (audio.current) audio.current.currentTime = 0
        }}
        onLoadedMetadata={({ currentTarget: { duration } }) =>
          Number.isFinite(duration) && setLength(duration)
        }
        onError={() => setFailed(true)}
      />
      <div className="rk-audio-row">
        <button
          type="button"
          className="rk-audio-play"
          aria-label={on ? 'Pause' : 'Play'}
          onClick={toggle}
        >
          {on ? (
            <Pause size={16} fill="currentColor" strokeWidth={0} />
          ) : (
            <Play size={16} fill="currentColor" strokeWidth={0} />
          )}
        </button>
        <button
          type="button"
          className="rk-audio-speed"
          aria-label={`Speed ${speed}×`}
          onClick={() => {
            const next = speeds[(speeds.indexOf(speed) + 1) % speeds.length]
            setSpeed(next)
            if (audio.current) audio.current.playbackRate = next
          }}
        >
          {speed}×
        </button>
        <span
          className="rk-audio-track"
          data-plain={!peaks || undefined}
          style={{ '--rk-at': progress } as CSSProperties}
        >
          {[false, true].map((played) => (
            <span key={String(played)} data-played={played || undefined} aria-hidden="true">
              {Array.from({ length: BARS }, (_, i) => (
                <i key={i} style={{ '--rk-peak': peaks?.[i] ?? 0 } as CSSProperties} />
              ))}
            </span>
          ))}
          <input
            type="range"
            min={0}
            max={length || 1}
            step="any"
            value={Math.min(at, length || 1)}
            disabled={!length}
            aria-label={'Position in ' + label}
            aria-valuetext={`${clock(at)} of ${clock(length)}`}
            onKeyDown={(event) => {
              const step = { ArrowLeft: -5, ArrowRight: 5 }[event.key]
              if (!step || !audio.current) return
              event.preventDefault()
              audio.current.currentTime = Math.min(length, Math.max(0, at + step))
              setAt(audio.current.currentTime)
            }}
            onChange={(event) => {
              const next = Number(event.target.value)
              setAt(next)
              if (audio.current) audio.current.currentTime = next
            }}
          />
        </span>
        <span className="rk-audio-time">{clock(on || at ? length - at : length)}</span>
        {transcript && (
          <button
            type="button"
            className="rk-audio-more"
            aria-label="Transcript"
            aria-expanded={open}
            aria-controls={id}
            onClick={() => setOpen(!open)}
          >
            <ChevronDown size={16} />
          </button>
        )}
      </div>
      {transcript && (
        <div className="rk-fold" id={id} inert={!open} data-open={open || undefined}>
          <div>
            <p className="rk-audio-transcript">
              <InlineMarkdown text={transcript} />
            </p>
          </div>
        </div>
      )}
    </div>
  )
}

export function AudioCard({ card }: { card: Of<'audio'> }) {
  const id = useId()
  return (
    <section className="rk-rich" data-type="audio" aria-labelledby={id}>
      <h3 className="rk-rich-title" id={id}>
        {card.title}
      </h3>
      <AudioPlayer file={card.audio} label={card.title} transcript={card.transcript} />
    </section>
  )
}
