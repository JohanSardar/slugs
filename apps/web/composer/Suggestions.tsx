import { useLayoutEffect, useRef } from 'react'
import type { Token } from '../editor.ts'
import { ReferenceIcon } from '../References.tsx'

/**
 * The @ list. The editor keeps focus and points at the active option with
 * aria-activedescendant, so typing, arrows, Enter, Tab and Escape stay in the draft.
 * It opens on the side with room (above by default) and never past its pane.
 */
export function Suggestions({
  id,
  options,
  index,
  move,
  choose,
  preferBelow = false,
  detail,
}: {
  /** Secondary text that tells similar options apart, such as where a file came from. */
  detail: (t: Token) => string
  /** Open below the composer when it fits, as in an empty chat where the greeting sits above it. */
  preferBelow?: boolean
  id: string
  options: Token[]
  index: number
  move: (i: number) => void
  choose: (t: Token) => void
}) {
  const list = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const menu = list.current
    const anchor = menu?.parentElement
    if (!menu || !anchor) return
    function place() {
      if (!menu || !anchor) return
      const box = anchor.getBoundingClientRect()
      const pane = anchor.closest('section, main')?.getBoundingClientRect()
      const viewport = window.visualViewport?.height ?? window.innerHeight
      let top = Math.max(pane?.top ?? 0, 0) + 8
      if (preferBelow) {
        // An empty chat: stop above the composer short of its greeting rather than cover it.
        const host = anchor.closest('.rk-compose-area, form') ?? anchor
        const previous = host.previousElementSibling
        previous?.querySelectorAll('h1, h2, h3, p').forEach((e) => {
          const r = e.getBoundingClientRect()
          if (r.height && r.bottom <= box.top) top = Math.max(top, r.bottom + 8)
        })
      }
      const bottom = Math.min(pane?.bottom ?? viewport, viewport) - 8
      menu.style.maxHeight = ''
      const natural = menu.offsetHeight
      const above = box.top - 6 - top
      const below = bottom - box.bottom - 6
      const up = preferBelow ? natural > below && above > below : natural <= above || above >= below
      menu.dataset.side = up ? 'top' : 'bottom'
      menu.style.maxHeight = Math.max(Math.min(natural, up ? above : below), 0) + 'px'
    }
    place()
    window.addEventListener('resize', place)
    window.visualViewport?.addEventListener('resize', place)
    return () => {
      window.removeEventListener('resize', place)
      window.visualViewport?.removeEventListener('resize', place)
    }
  }, [options.length, preferBelow])
  useLayoutEffect(() => {
    list.current?.children[index]?.scrollIntoView({ block: 'nearest' })
  }, [index])
  return (
    <div className="rk-suggest" id={id} role="listbox" aria-label="Mention or reference" ref={list}>
      {options.map((v, i) => (
        <div
          role="option"
          id={id + '-' + i}
          aria-selected={i === index}
          key={v.type + ':' + (v.type === 'mention' ? v.rink : v.type === 'file' ? v.file : i)}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => choose(v)}
          onPointerMove={() => i !== index && move(i)}
        >
          <ReferenceIcon token={v} />
          <span>{v.label}</span>
          <small>{detail(v)}</small>
        </div>
      ))}
    </div>
  )
}
