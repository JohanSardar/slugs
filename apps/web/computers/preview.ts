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

export function usePreviews(
  ids: string[],
  show: (id: string, frame: Image) => void,
  fail: (id: string | undefined, error: string) => void,
  record?: (id: string, image: Image) => void,
  /** Keep streaming while the tab is hidden, for a floating picture in picture. */
  whileHidden = false,
) {
  const [painted, setPainted] = useState<Set<string>>(() => new Set())
  const display = useEffectEvent(show)
  const report = useEffectEvent(fail)
  const query = new URLSearchParams(ids.map((id) => ['id', id])).toString()

  useEffect(() => {
    if (!query) {
      setPainted(new Set())
      return
    }
    let feed: EventSource | undefined
    let video = typeof VideoDecoder === 'function' && typeof EncodedVideoChunk === 'function'
    const players = new Map<string, ReturnType<typeof videoPlayer>>()
    const stop = () => {
      feed?.close()
      feed = undefined
      for (const player of players.values()) player.close()
      players.clear()
    }
    const follow = () => {
      stop()
      const ready = new Set<string>()
      setPainted(new Set())
      if (document.hidden && !whileHidden) return
      function paintFirst(id: string, image: Image) {
        display(id, image)
        record?.(id, image)
        if (ready.has(id)) return
        ready.add(id)
        setPainted(new Set(ready))
      }
      // The browser only connects to its paired Instance. Browsers without
      // an H.264 decoder use PNGs from the same Vercel engine.
      const source = new EventSource('/api/screens?' + query + (video ? '&video=h264' : ''))
      feed = source
      const snapshots = () => {
        if (feed !== source || !video) return
        video = false
        follow()
      }
      let next = 0
      const displayed = new Map<string, number>()
      source.onmessage = async (event) => {
        if (feed !== source) return
        const { id, base64, frame, error } = JSON.parse(event.data)
        const sequence = ++next
        if (error) {
          displayed.set(id, sequence)
          players.get(id)?.close()
          players.delete(id)
          return report(id, error)
        }
        if (frame) {
          try {
            let player = players.get(id)
            if (!player) {
              player = videoPlayer((image) => {
                if (feed === source) paintFirst(id, image)
              }, snapshots)
              players.set(id, player)
            }
            player.push(frame)
          } catch {
            snapshots()
          }
          return
        }
        try {
          const image = await decodeFrame(base64)
          if (feed !== source || (displayed.get(id) ?? 0) >= sequence) return
          displayed.set(id, sequence)
          paintFirst(id, image)
        } catch {
          if (feed === source) report(id, 'Could not display this screen.')
        }
      }
      source.onerror = () => {
        if (feed !== source) return
        stop()
        report(undefined, 'Live preview disconnected. Start it again to reconnect.')
      }
    }
    follow()
    if (!whileHidden) document.addEventListener('visibilitychange', follow)
    return () => {
      document.removeEventListener('visibilitychange', follow)
      stop()
    }
  }, [query, record, whileHidden])
  return painted
}
