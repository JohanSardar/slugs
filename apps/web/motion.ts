/**
 * The pill under the current row or tab glides to a new choice instead of jumping.
 *
 * Mark a container with `data-glide`. When the current item inside it changes
 * (`aria-current`, `aria-pressed="true"` or `data-active`), a copy of the new item's
 * pill springs from the old item to the new one, following it if it grows or moves,
 * and then hands back to the item's own style. The markup and themes stay as they
 * are. Reduced motion and Appearance's motion switch keep the jump.
 */
const ATTRIBUTES = ['aria-current', 'aria-pressed', 'data-active']
// The same spring as --ease-spring in motion.css: 0.32s response, 0.78 damping.
const OMEGA = (2 * Math.PI) / 0.32
const STIFFNESS = OMEGA * OMEGA
const DAMPING = 2 * 0.78 * OMEGA

type Box = [x: number, y: number, width: number, height: number]
type Glide = { ghost: HTMLElement; paint: HTMLElement; at: Box; speed: Box; frame: number }

const active = (el: Element, name: string, value = el.getAttribute(name)) =>
  value !== null && value !== 'false' && (name !== 'aria-pressed' || value === 'true')
const isActive = (el: Element) => ATTRIBUTES.some((name) => active(el, name))

/** The outermost of some items, such as a row rather than the button inside it. */
const outermost = (items: Element[]) =>
  items.find((el) => !items.some((other) => other !== el && other.contains(el)))

/** Finish any color transition at once, so a pill never fades out where it was. */
function snap(el: HTMLElement) {
  el.style.setProperty('transition', 'none', 'important')
  void getComputedStyle(el).backgroundColor
  el.style.removeProperty('transition')
}

/**
 * The element that draws the pill: the item, or the first child that has a fill.
 * Each one finishes its color transition first, so this reads the settled fill.
 */
function painted(item: Element): HTMLElement | undefined {
  for (let el: Element | null = item, depth = 0; el && depth < 3; depth++) {
    if (el instanceof HTMLElement) snap(el)
    const style = getComputedStyle(el)
    const clear = /^transparent$|[,/]\s*0\)$/.test(style.backgroundColor)
    if (style.backgroundImage !== 'none' || !clear) return el as HTMLElement
    el = el.firstElementChild
  }
}

function box(el: Element, group: HTMLElement): Box {
  const r = el.getBoundingClientRect(),
    g = group.getBoundingClientRect()
  return [
    r.left - g.left - group.clientLeft + group.scrollLeft,
    r.top - g.top - group.clientTop + group.scrollTop,
    r.width,
    r.height,
  ]
}

const HIDDEN = ['background', 'box-shadow', 'border-color']

function release(glide: Glide) {
  glide.paint.style.setProperty('transition', 'none', 'important')
  for (const name of HIDDEN) glide.paint.style.removeProperty(name)
  snap(glide.paint)
}

export function glide(root: HTMLElement) {
  const running = new Map<HTMLElement, Glide>()
  const still = () =>
    matchMedia('(prefers-reduced-motion: reduce)').matches ||
    root.closest('[data-motion="off"]') !== null

  function stop(group: HTMLElement) {
    const g = running.get(group)
    if (!g) return
    cancelAnimationFrame(g.frame)
    release(g)
    g.ghost.remove()
    running.delete(group)
  }

  function start(group: HTMLElement, from: Box, item: Element) {
    const previous = running.get(group)
    const paint = painted(item)
    if (!paint) return stop(group)
    if (previous && previous.paint !== paint) release(previous)
    paint.style.setProperty('transition', 'none', 'important')
    const style = getComputedStyle(paint)
    const ghost = previous?.ghost ?? document.createElement('div')
    ghost.className = 'rk-glide'
    Object.assign(ghost.style, {
      background: style.background,
      borderRadius: style.borderRadius,
      boxShadow: style.boxShadow,
      border: style.borderTopWidth + ' ' + style.borderTopStyle + ' ' + style.borderTopColor,
    })
    paint.style.setProperty('background', 'transparent', 'important')
    paint.style.setProperty('box-shadow', 'none', 'important')
    paint.style.setProperty('border-color', 'transparent', 'important')
    if (!previous) {
      if (getComputedStyle(group).position === 'static') group.style.position = 'relative'
      group.style.isolation = 'isolate'
      group.append(ghost)
    }
    const g: Glide = previous
      ? { ...previous, paint }
      : { ghost, paint, at: from, speed: [0, 0, 0, 0], frame: 0 }
    running.set(group, g)
    cancelAnimationFrame(g.frame)
    let last = performance.now()
    const began = last
    const step = (now: number) => {
      if (!paint.isConnected || !group.isConnected) return stop(group)
      const dt = Math.min(0.032, (now - last) / 1000)
      last = now
      const target = box(paint, group)
      let moving = false
      for (let i = 0; i < 4; i++) {
        const force = STIFFNESS * (target[i] - g.at[i]) - DAMPING * g.speed[i]
        g.speed[i] += force * dt
        g.at[i] += g.speed[i] * dt
        if (Math.abs(target[i] - g.at[i]) > 0.3 || Math.abs(g.speed[i]) > 6) moving = true
      }
      if (!moving || now - began > 1200) return stop(group)
      const [x, y, width, height] = g.at
      ghost.style.transform = `translate(${x}px, ${y}px)`
      ghost.style.width = width + 'px'
      ghost.style.height = height + 'px'
      g.frame = requestAnimationFrame(step)
    }
    step(last)
  }

  const observer = new MutationObserver((records) => {
    const changes = new Map<HTMLElement, { lost: Element[]; gained: Element[] }>()
    for (const { target, attributeName, oldValue } of records) {
      if (!(target instanceof HTMLElement) || !attributeName) continue
      const group = target.closest<HTMLElement>('[data-glide]')
      if (!group) continue
      const change = changes.get(group) ?? { lost: [], gained: [] }
      changes.set(group, change)
      const was = active(target, attributeName, oldValue),
        is = isActive(target)
      if (was && !is) change.lost.push(target)
      if (!was && is) change.gained.push(target)
    }
    for (const [group, { lost, gained }] of changes) {
      const flight = running.get(group)
      // Only an item that just became current pulls the pill, never another toggle.
      const item = outermost(gained.filter((el) => el.isConnected && isActive(el)))
      if (!item || still()) {
        if (!flight || lost.some((el) => el === flight.paint || el.contains(flight.paint)))
          stop(group)
        continue
      }
      if (flight) {
        if (flight.paint !== item && !item.contains(flight.paint)) start(group, flight.at, item)
        continue
      }
      const from = outermost(lost)
      if (!from?.isConnected) continue
      painted(from)
      start(group, box(from, group), item)
    }
  })
  observer.observe(root, {
    subtree: true,
    attributeFilter: ATTRIBUTES,
    attributeOldValue: true,
  })
  return () => {
    observer.disconnect()
    for (const group of [...running.keys()]) stop(group)
  }
}
