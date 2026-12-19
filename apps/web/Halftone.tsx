import { useLayoutEffect, useRef } from 'react'

// The dot field in the approved welcome study scales to the actual pane.
// A resize redraws it once. It has no animation loop or bitmap asset.
export function Halftone() {
  const ref = useRef<HTMLCanvasElement>(null)
  useLayoutEffect(() => {
    const canvas = ref.current!
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const observer = new ResizeObserver(() => {
      const width = canvas.clientWidth
      const height = canvas.clientHeight
      canvas.width = Math.round(width * devicePixelRatio)
      canvas.height = Math.round(height * devicePixelRatio)
      ctx.scale(devicePixelRatio, devicePixelRatio)
      ctx.fillStyle = 'white'
      for (let y = 2; y < height; y += 5) {
        const v = y / height
        for (let x = 2; x < width; x += 5) {
          const u = x / width
          const wave =
            Math.cos(10 * u + 4 * v + Math.sin(13 * v)) * 0.12 + Math.sin(18 * u - 4 * v) * 0.052
          const ink = Math.min(1, 1 - 1.28 * v + wave + Math.sin(24 * v + 5 * u) * 0.09)
          if (ink <= 0) continue
          ctx.globalAlpha = Math.min(1, 2 * ink)
          ctx.beginPath()
          ctx.arc(x, y, 1.75 * Math.sqrt(ink), 0, Math.PI * 2)
          ctx.fill()
        }
      }
    })
    observer.observe(canvas)
    return () => observer.disconnect()
  }, [])
  return <canvas ref={ref} className="rk-halftone" aria-hidden="true" />
}
