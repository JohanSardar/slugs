/** What the page inside the frame reports to the workspace. */
export type FrameMessage =
  | { slugs: 'ready' }
  | { slugs: 'load' }
  | { slugs: 'alive' }
  | { slugs: 'height'; height: number; window: number; fills: boolean }
  | { slugs: 'download'; name: string; blob: Blob }
  | { slugs: 'link'; href: string }
  | { slugs: 'scroll'; top: number }
  | { slugs: 'escape' }

/**
 * Runs inside the isolated frame before the page's own scripts. It is sent as source
 * text, so it must not use anything from outside its own body.
 */
export function runtime() {
  const send = (message: unknown) => parent.postMessage(message, '*')

  // An opaque origin has no storage, and reading it throws. Keep it for this visit.
  for (const name of ['localStorage', 'sessionStorage']) {
    const values = new Map<string, string>()
    const methods = {
      getItem: (key: string) => values.get(String(key)) ?? null,
      setItem: (key: string, value: string) => void values.set(String(key), String(value)),
      removeItem: (key: string) => void values.delete(String(key)),
      clear: () => values.clear(),
      key: (index: number) => [...values.keys()][index] ?? null,
      get length() {
        return values.size
      },
    }
    // Pages also write `localStorage.name = value`, list keys and delete them.
    const store = new Proxy<object>(Object.create(methods), {
      get: (target, key) => (key in target ? Reflect.get(target, key) : values.get(String(key))),
      has: (target, key) => key in target || values.has(String(key)),
      set(_, key, value) {
        values.set(String(key), String(value))
        return true
      },
      deleteProperty(_, key) {
        values.delete(String(key))
        return true
      },
      ownKeys: () => [...values.keys()],
      getOwnPropertyDescriptor: (_, key) =>
        values.has(String(key))
          ? { value: values.get(String(key)), writable: true, enumerable: true, configurable: true }
          : undefined,
    })
    Object.defineProperty(window, name, { value: store })
  }
  // The page policy covers requests but not peer connections. Those are removed here, so
  // no second document may start either: it would get its own. The originals are kept
  // from the start because the page can replace them.
  Object.defineProperty(window, 'RTCPeerConnection', { value: undefined })
  Object.defineProperty(window, 'webkitRTCPeerConnection', { value: undefined })
  const { apply } = Reflect
  const { attachShadow, remove } = Element.prototype
  const { observe } = MutationObserver.prototype
  const withoutFrames = (root: Document | ShadowRoot) => {
    const find = root.querySelector
    const clear = () => {
      let frame: Element | null
      while ((frame = apply(find, root, ['iframe,frame']))) apply(remove, frame, [])
    }
    apply(observe, new MutationObserver(clear), [root, { childList: true, subtree: true }])
  }
  withoutFrames(document)
  Element.prototype.attachShadow = function (init) {
    const root: ShadowRoot = apply(attachShadow, this, [init])
    withoutFrames(root)
    return root
  }
  // These can create a shadow root without attachShadow.
  for (const owner of [Element.prototype, ShadowRoot.prototype, Document])
    for (const name of Object.getOwnPropertyNames(owner))
      if (name.endsWith('HTMLUnsafe')) Reflect.deleteProperty(owner, name)
  Document.prototype.write = Document.prototype.writeln = (...text: string[]) => {
    const script = document.currentScript
    if (script) script.insertAdjacentHTML('beforebegin', text.join(''))
    else document.body.insertAdjacentHTML('beforeend', text.join(''))
  }
  // The sandbox blocks downloads. Hand the finished file to the workspace instead.
  const blobs = new Map<string, Blob>()
  const create = URL.createObjectURL.bind(URL)
  URL.createObjectURL = (value: Blob | MediaSource) => {
    const url = create(value)
    if (value instanceof Blob) blobs.set(url, value)
    return url
  }
  const save = (link: HTMLAnchorElement) => {
    const name = link.download || 'download'
    const known = blobs.get(link.href)
    if (known) send({ slugs: 'download', name, blob: known })
    else if (link.href.startsWith('data:'))
      void fetch(link.href)
        .then((r) => r.blob())
        .then((blob) => send({ slugs: 'download', name, blob }))
  }
  const click = HTMLAnchorElement.prototype.click
  HTMLAnchorElement.prototype.click = function () {
    // Export code often clicks a link that was never added to the page.
    if (this.hasAttribute('download') && !this.isConnected) save(this)
    else click.call(this)
  }

  // After the page's own handlers, which often set the address of an export link.
  addEventListener('click', (event) => {
    const link = event.target instanceof Element ? event.target.closest('a[href]') : null
    if (event.defaultPrevented || !(link instanceof HTMLAnchorElement)) return
    const href = link.getAttribute('href')!
    if (link.hasAttribute('download')) {
      event.preventDefault()
      save(link)
    } else if (href.startsWith('#')) {
      const id = decodeURIComponent(href.slice(1))
      const el = id ? document.getElementById(id) : document.body
      event.preventDefault()
      if (el) send({ slugs: 'scroll', top: el.getBoundingClientRect().top })
    } else if (/^https?:/i.test(link.href)) {
      event.preventDefault()
      send({ slugs: 'link', href: link.href })
    }
  })
  addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !event.defaultPrevented) send({ slugs: 'escape' })
  })
  addEventListener('message', (event) => {
    if (event.source !== parent || !event.data || typeof event.data !== 'object') return
    const { theme, ping } = event.data as { theme?: string; ping?: boolean }
    if (ping) send({ slugs: 'alive' })
    if (typeof theme === 'string') document.getElementById('slugs-theme')!.textContent = theme
  })

  // Report the content's height. A page that sizes itself from the window would grow with
  // every report, so once that shows, ask the workspace to choose the height.
  let last = 0
  let grew = 0
  let width = innerWidth
  let fills = false
  const measure = (resized: boolean) => {
    if (!document.body || fills) return
    const style = getComputedStyle(document.body)
    const margins = parseFloat(style.marginTop) + parseFloat(style.marginBottom)
    const height = Math.ceil(
      Math.max(document.body.getBoundingClientRect().height, document.body.scrollHeight) + margins,
    )
    if (Math.abs(height - last) < 1) return
    grew = resized && height > last ? grew + 1 : 0
    last = height
    fills = grew > 1
    send({ slugs: 'height', height, window: innerHeight, fills })
  }
  addEventListener('resize', () => {
    const same = innerWidth === width
    width = innerWidth
    measure(same)
  })
  const watch = () => {
    new ResizeObserver(() => measure(false)).observe(document.body)
    measure(false)
  }
  if (document.body) watch()
  else addEventListener('DOMContentLoaded', watch)
  addEventListener('load', () => measure(false))
}
