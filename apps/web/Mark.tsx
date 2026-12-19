import { useApp } from './client.ts'
import { rinkName } from './profile/types.ts'
import type { Rink } from '../../packages/contracts/index.ts'
import './mark.css'

function Glyph({ index }: { index: number }) {
  if (index === 0)
    return (
      <path
        fillRule="evenodd"
        d="M3 15Q4 9 11 5Q19 0 24 6Q29 11 30 20Q31 26 24 28Q18 30 8 28Q0 26 3 15Z M10 17a2 2 0 1 0 4 0v-2a2 2 0 1 0-4 0Z M19 17a2 2 0 1 0 4 0v-2a2 2 0 1 0-4 0Z"
      />
    )
  if (index === 2)
    return (
      <g fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round">
        {[8, 15, 22].map((y) => (
          <path key={y} d={'M4 ' + (y + 2) + 'q6 -8 12 -2t12 -2'} />
        ))}
      </g>
    )
  if (index === 4)
    return (
      <path
        fillRule="evenodd"
        d="M4 15 Q1 1 8 5 L14 8 Q16 7 18 8 L24 5 Q31 1 28 15 C34 33 -2 33 4 15 M9 16a2 3 0 1 0 4 0a2 3 0 1 0 -4 0 M19 16a2 3 0 1 0 4 0a2 3 0 1 0 -4 0"
      />
    )
  const count = index === 1 ? 8 : 11
  return Array.from({ length: count }, (_, i) => (
    <ellipse
      key={i}
      cx="16"
      cy="7"
      rx={index === 1 ? 2.15 : 3.25}
      ry="6.8"
      transform={'rotate(' + (i * 360) / count + ' 16 16)'}
    />
  ))
}

export function Mark({
  rink,
  size = 22,
  working = false,
  decorative = false,
}: {
  rink?: Pick<Rink, 'mark' | 'name'>
  size?: number
  working?: boolean
  decorative?: boolean
}) {
  const key = (rink?.mark ?? 0) % 5
  return (
    <svg
      viewBox="0 0 32 32"
      width={size}
      height={size}
      role={decorative ? undefined : 'img'}
      aria-label={decorative ? undefined : (rink?.name ?? 'Rinkie')}
      aria-hidden={decorative}
      className="rk-mark"
      data-face={key}
      data-working={working || undefined}
      fill="currentColor"
    >
      <g>
        <Glyph index={key} />
      </g>
      {working && [6, 16, 26].map((x) => <circle key={x} cx={x} cy="16" r="3.2" />)}
    </svg>
  )
}

export function Identity({ rink }: { rink: Rink }) {
  const { state } = useApp()
  return (
    <span className="rk-identity" data-face={rink.mark % 5}>
      <Mark rink={rink} size={17} decorative />
      {rinkName(rink, state.rinks)}
    </span>
  )
}
