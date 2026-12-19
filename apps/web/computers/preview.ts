import { useEffect, useEffectEvent, useState } from 'react'
import { h264Codec, parseMessage } from 'screen-relay/protocol'

export async function decodeFrame(base64: string) {
  const image = new Image()
  image.src = 'data:image/png;base64,' + base64
  await image.decode()
  return image
}

export type Size = { width: number; height: number }
export type Image = HTMLImageElement | VideoFrame

// Keep live pixels out of React state and close every decoded video frame
// immediately after paint. A paused canvas is also the exact frame we mark.
export function paint(canvas: HTMLCanvasElement, image: Image) {
  const width = 'displayWidth' in image ? image.displayWidth : image.naturalWidth
  const height = 'displayHeight' in image ? image.displayHeight : image.naturalHeight
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width
    canvas.height = height
  }
  const context = canvas.getContext('2d', { alpha: false })
  if (!context) throw new Error('Could not display this screen.')
  context.drawImage(image, 0, 0)
  return { width, height }
}

function videoPlayer(show: (frame: VideoFrame) => void, unsupported: () => void) {
  let generation: number | undefined
  const decoder = new VideoDecoder({
    output(frame) {
      try {
        show(frame)
      } finally {
        frame.close()
      }
    },
    error: unsupported,
  })
  return {
    close() {
      if (decoder.state !== 'closed') decoder.close()
    },
    push(encoded: string) {
      const bytes = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0))
      const frame = parseMessage(bytes)
      if (frame.type !== 'frame') return
      if (generation !== frame.generation) {
        if (!frame.keyframe) return
        decoder.configure({
          codec: h264Codec(frame.data),
          codedWidth: frame.width,
          codedHeight: frame.height,
          optimizeForLatency: true,
        })
        generation = frame.generation
      }
      decoder.decode(
        new EncodedVideoChunk({
          type: frame.keyframe ? 'key' : 'delta',
          timestamp: frame.timestamp,
          data: bytes.subarray(bytes.length - frame.data.length),
        }),
      )
    },
  }
}

/** Streams one Computer's screen while id is set. Returns whether a frame has painted. */
export function usePreview(
  id: string | undefined,
  show: (frame: Image) => void,
  fail: (error: string) => void,
  record?: (id: string, image: Image) => void,
) {
  const [painted, setPainted] = useState(false)
  const display = useEffectEvent(show)
  const report = useEffectEvent(fail)

  useEffect(() => {
    setPainted(false)
    if (!id) return
    let feed: EventSource | undefined
    let player: ReturnType<typeof videoPlayer> | undefined
    let video = typeof VideoDecoder === 'function' && typeof EncodedVideoChunk === 'function'
    const stop = () => {
      feed?.close()
      feed = undefined
      player?.close()
      player = undefined
    }
    const follow = () => {
      stop()
      let ready = false
      setPainted(false)
      if (document.hidden) return
      function paintFirst(image: Image) {
        display(image)
        record?.(id!, image)
        if (ready) return
        ready = true
        setPainted(true)
      }
      // The browser only connects to its paired Instance. Browsers without
      // an H.264 decoder use PNGs from the same Vercel engine.
      const query = new URLSearchParams({ id, ...(video ? { video: 'h264' } : {}) })
      const source = new EventSource('/api/screens?' + query)
      feed = source
      const snapshots = () => {
        if (feed !== source || !video) return
        video = false
        follow()
      }
      let next = 0
      let displayed = 0
      source.onmessage = async (event) => {
        if (feed !== source) return
        const { base64, frame, error } = JSON.parse(event.data)
        const sequence = ++next
        if (error) {
          displayed = sequence
          player?.close()
          player = undefined
          return report(error)
        }
        if (frame) {
          try {
            player ??= videoPlayer((image) => {
              if (feed === source) paintFirst(image)
            }, snapshots)
            player.push(frame)
          } catch {
            snapshots()
          }
          return
        }
        try {
          const image = await decodeFrame(base64)
          if (feed !== source || displayed >= sequence) return
          displayed = sequence
          paintFirst(image)
        } catch {
          if (feed === source) report('Could not display this screen.')
        }
      }
      source.onerror = () => {
        if (feed !== source) return
        stop()
        report('Live preview disconnected. Start it again to reconnect.')
      }
    }
    follow()
    document.addEventListener('visibilitychange', follow)
    return () => {
      document.removeEventListener('visibilitychange', follow)
      stop()
    }
  }, [id, record])
  return painted
}
