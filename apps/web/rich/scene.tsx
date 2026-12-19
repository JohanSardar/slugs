import { useId, useMemo } from 'react'

/** A small deterministic generator, so the same title always draws the same scene. */
function random(seed: string) {
  let h = 2166136261
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619)
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507)
    h = Math.imul(h ^ (h >>> 13), 3266489909)
    return ((h ^= h >>> 16) >>> 0) / 4294967296
  }
}

const W = 500
const H = 135

/** A smooth ridge across the width, from points at the given heights. */
function ridge(next: () => number, base: number, rise: number, count: number) {
  const step = W / count
  const points = Array.from({ length: count + 1 }, (_, i) => [
    i * step + (i && i < count ? (next() - 0.5) * step * 0.5 : 0),
    base - next() * rise,
  ])
  let d = `M0 ${H}L${points[0][0]} ${points[0][1].toFixed(1)}`
  for (let i = 1; i < points.length; i++) {
    const [x0, y0] = points[i - 1]
    const [x1, y1] = points[i]
    d += `Q${((x0 + x1) / 2).toFixed(1)} ${(Math.min(y0, y1) - 4).toFixed(1)} ${x1.toFixed(1)} ${y1.toFixed(1)}`
  }
  return d + `L${W} ${H}Z`
}

/**
 * An editorial landscape drawn from the theme's accent. It stands in for a cover photo, so its
 * shapes vary with the seed and its colors follow the palette, accent and color scheme.
 */
export function Scene({ seed }: { seed: string }) {
  const id = useId().replace(/:/g, '')
  const shapes = useMemo(() => {
    const next = random(seed)
    // A snow-capped peak on the right, where the cover shows the scene, and the sun beside it.
    const peak = { x: 300 + next() * 40, y: 26 + next() * 8 }
    const sun = { x: 200 + next() * (peak.x - 260), y: 44 + next() * 16, r: 22 + next() * 9 }
    return {
      sun,
      peak,
      far: ridge(next, 96, 30, 3 + Math.floor(next() * 2)),
      hills: ridge(next, 100, 24, 5),
      shore: ridge(next, 124, 14, 4),
      clouds: Array.from({ length: 3 }, () => ({
        x: 30 + next() * 380,
        y: 16 + next() * 34,
        w: 50 + next() * 90,
      })),
      birds: Array.from({ length: 3 }, (_, i) => ({
        // Birds keep to the open sky on the far side of the sun.
        x: sun.x - (sun.r + 22 + i * 16 + next() * 10),
        y: 18 + next() * 22,
      })),
    }
  }, [seed])
  const { x, y } = shapes.peak
  return (
    <svg
      className="rk-scene"
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="xMaxYMid slice"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id={id + 's'} x2="0" y2="1">
          <stop className="rk-sky-0" />
          <stop className="rk-sky-1" offset=".5" />
          <stop className="rk-sky-2" offset="1" />
        </linearGradient>
        <linearGradient id={id + 'r'} x2=".8" y2=".25">
          <stop className="rk-ridge-0" />
          <stop className="rk-ridge-1" offset="1" />
        </linearGradient>
        <linearGradient id={id + 'w'} x2="0" y2="1">
          <stop className="rk-water-0" />
          <stop className="rk-water-1" offset="1" />
        </linearGradient>
        <pattern id={id + 'g'} width="3" height="3" patternUnits="userSpaceOnUse">
          <circle className="rk-grain" r=".55" cx="1" cy="1" />
        </pattern>
      </defs>
      <rect fill={`url(#${id}s)`} width={W} height={H} />
      <circle className="rk-sun" cx={shapes.sun.x} cy={shapes.sun.y} r={shapes.sun.r} />
      {shapes.clouds.map((c, i) => (
        <path
          key={i}
          className="rk-cloud"
          d={`M${c.x} ${c.y}l${c.w} -2l${c.w * 0.6} 2l-${c.w * 0.9} 2z`}
        />
      ))}
      <path fill={`url(#${id}r)`} d={shapes.far} />
      <path
        fill={`url(#${id}r)`}
        d={`M${x - 225} 111Q${x - 87} 96 ${x} ${y}l9 1 7-1q85 66 185 72v31H${x - 249}Z`}
      />
      <path
        className="rk-peak-shade"
        d={`M${x + 15} ${y + 1}q80 64 186 72l-117 14-50-54 14 25-30-34 7 18-15-25z`}
      />
      <path
        className="rk-snow"
        d={`M${x} ${y}l9 1 7-1 39 29-24-11 7 11-12-8 4 11-16-20-6 16-1-11-12 20 3-18-21 19 9-14-32 9z`}
      />
      <path className="rk-hill-0" d={shapes.hills} />
      <rect fill={`url(#${id}w)`} y="106" width={W} height={H - 106} />
      <path className="rk-hill-1" d={shapes.shore} />
      <g className="rk-birds">
        {shapes.birds.map((b, i) => (
          <path key={i} d={`M${b.x} ${b.y}q4 -1 7 2q1 -3 4 -4`} />
        ))}
      </g>
      <rect fill={`url(#${id}g)`} width={W} height={H} />
    </svg>
  )
}
