import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  session,
  shell,
  safeStorage,
  systemPreferences,
  type Session,
  type IpcMainInvokeEvent,
  type WebContents,
} from 'electron'
import { createHash, createPublicKey, verify } from 'node:crypto'
import { execFile, fork, type ChildProcess } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { promisify } from 'node:util'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { controlLinks, folderPicker, onLinksChanged, quitLinks, setControl } from './folders.js'
import type { Capability } from '../../packages/machines/control.ts'
import type { Found } from '../../packages/machines/bonjour.ts'
import type { Pin } from '../../packages/machines/connect.ts'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { LaunchState, NoticeTarget, ScreenSelection } from '../web/desktop.ts'
import { desktopNotices } from './notices.js'
import { computerName, desktopAccount } from './account.js'

process.umask(0o077)
app.setName('Rinkie')
const root = app.isPackaged
  ? join(process.resourcesPath, 'instance')
  : fileURLToPath(new URL('../../../', import.meta.url))
const launcher = pathToFileURL(join(root, 'apps/web/dist/desktop.html')).href
const preload = fileURLToPath(new URL('./preload.cjs', import.meta.url))
const home = resolve(process.env.RINKIE_HOME || join(homedir(), '.rinkie'))
const storage = app.getPath('userData')
const settings = join(storage, 'instances.json')
const local = 'http://127.0.0.1:' + Number(process.env.RINKIE_PORT || 7465)
const mac = process.platform === 'darwin'
const prefs: Pick<LaunchState, 'last' | 'recent' | 'usePi'> = {
  recent: [],
  usePi: process.env.RINKIE_USE_PI === '1',
}
const channels = new Map<string, Session>()
let supervisor: ChildProcess | undefined
let chooser: BrowserWindow | undefined
let opening = false
let quitting = false
let launchError = ''
let launchTarget: string | undefined
const browsers = new Map<string, BrowserWindow>()
let notices: ReturnType<typeof desktopNotices> | undefined
let launchNotice: string | undefined
app.once('ready', (_, info) => {
  if (mac && typeof info?.identifier === 'string') launchNotice = info.identifier
})

function write(path: string, data: Buffer | string) {
  mkdirSync(storage, { recursive: true, mode: 0o700 })
  writeFileSync(path + '.tmp', data, { mode: 0o600 })
  renameSync(path + '.tmp', path)
}
function address(value: string) {
  const url = new URL(value)
  if (url.username || url.password || url.hash || url.search || url.pathname !== '/')
    throw Error('Invalid origin')
  if (
    url.protocol !== 'https:' &&
    !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
  )
    throw Error('HTTPS required')
  return url.origin
}
function readPrefs() {
  try {
    const info = JSON.parse(readFileSync(settings, 'utf8'))
    if (typeof info.usePi === 'boolean') prefs.usePi = info.usePi
    if (Array.isArray(info.recent)) prefs.recent = info.recent.map(address)
    if (info.last) prefs.last = info.last === 'local' ? 'local' : address(info.last)
  } catch {
    /* Unconfigured or moved. Offer the setup screen. */
  }
}
function focus(win: BrowserWindow) {
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}
const chrome = mac
  ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 19, y: 23 } }
  : {}
const isolation = {
  preload,
  sandbox: true,
  contextIsolation: true,
  nodeIntegration: false,
  webviewTag: false,
  webSecurity: true,
}
function inInstance(value?: string, origin?: string) {
  if (!origin || !value) return false
  try {
    const url = new URL(value)
    return url.origin === origin && !url.username && !url.password && url.pathname === '/'
  } catch {
    return false
  }
}
function harden(s: Session, origin?: string) {
  // A click can still end with a cancelled save panel. Report completion
  // only to the window that created this blob, without exposing a disk path.
  s.on('will-download', (_event, item, contents) => {
    const url = item.getURL()
    if (
      !origin ||
      !url.startsWith('blob:' + origin + '/') ||
      !item.getMimeType().startsWith('video/')
    )
      return
    item.once('done', (_event, state) => {
      if (state === 'completed' && !contents.isDestroyed() && inInstance(contents.getURL(), origin))
        contents.send('desktop:video-saved', url)
    })
  })
  const allowed = (p: string) => p === 'clipboard-sanitized-write' || p === 'fullscreen'
  const trusted = (contents: WebContents | null, url?: string) =>
    !!contents &&
    !contents.isDestroyed() &&
    inInstance(contents.getURL(), origin) &&
    inInstance(url, origin)
  s.setPermissionCheckHandler(
    (contents, p, requestingOrigin, details) =>
      allowed(p) ||
      (p === 'media' &&
        details.mediaType === 'audio' &&
        details.isMainFrame &&
        trusted(contents, requestingOrigin) &&
        (!mac || systemPreferences.getMediaAccessStatus('microphone') === 'granted')),
  )
  s.setPermissionRequestHandler((contents, p, answer, details) => {
    if (p !== 'media') return answer(allowed(p))
    if (
      !details.isMainFrame ||
      !('mediaTypes' in details) ||
      details.mediaTypes?.length !== 1 ||
      details.mediaTypes[0] !== 'audio' ||
      !trusted(contents, details.requestingUrl)
    )
      return answer(false)
    if (!mac) return answer(true)
    // Electron can otherwise hand the renderer a silent stream while macOS is still asking.
    void systemPreferences.askForMediaAccess('microphone').then(
      (granted) => answer(granted && trusted(contents, details.requestingUrl)),
      () => answer(false),
    )
  })
}
function protect(contents: WebContents, origin?: string) {
  const inApp = (value: string) => inInstance(value, origin)
  contents.on('will-prevent-unload', (event) => {
    const win = BrowserWindow.fromWebContents(contents)
    if (!win || !inApp(contents.getURL())) return
    // macOS keeps the application menu live during a sheet. A second Quit
    // must not close this window while the first decision is still pending.
    const stay = (pending: Electron.Event) => pending.preventDefault()
    app.on('before-quit', stay)
    win.on('close', stay)
    try {
      const leave = dialog.showMessageBoxSync(win, {
        message: 'Leave without saving your recording?',
        detail: 'Recordings you haven’t downloaded will be lost when you leave this window.',
        buttons: ['Stay', 'Leave without saving'],
        defaultId: 0,
        cancelId: 0,
      })
      // Electron keeps the page open unless we override its beforeunload veto.
      if (leave === 1) event.preventDefault()
    } finally {
      win.off('close', stay)
      app.off('before-quit', stay)
    }
  })
  contents.on('will-navigate', (e, url) => {
    if (!inApp(url)) e.preventDefault()
  })
  contents.on('will-redirect', (e, url) => {
    if (!inApp(url)) e.preventDefault()
  })
  contents.setWindowOpenHandler(({ url }) =>
    inApp(url)
      ? {
          action: 'allow',
          overrideBrowserWindowOptions: {
            ...chrome,
            autoHideMenuBar: true,
            webPreferences: { ...isolation, session: contents.session },
          },
        }
      : { action: 'deny' },
  )
  contents.on('did-create-window', (win) => protect(win.webContents, origin))
  contents.on('will-attach-webview', (e) => e.preventDefault())
}

// Mac control switches, per shared folder. The labels match the Instance's names.
const controlLabels: Record<Capability, string> = {
  screen: 'Screenshots',
  clipboard: 'Clipboard',
  apps: 'Open apps',
  shell: 'Shell commands',
}
// Instances on this network, while the start window is open. Opening one still pairs.
let nearby: Found[] = []
let browser: ChildProcess | undefined
function browseNearby(on: boolean) {
  if (!mac) return
  if (!on) {
    browser?.disconnect()
    browser = undefined
    nearby = []
    return buildMenu()
  }
  if (browser) return
  const child = fork(join(root, 'packages/machines/bonjour.ts'), [], {
    execPath: node.execPath,
    execArgv: [],
    env: { ...process.env, ...node.env },
    stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
  })
  browser = child
  child.on('error', () => {})
  child.on('message', (m: { type?: string; found?: Found[] }) => {
    if (m?.type !== 'found' || !Array.isArray(m.found) || browser !== child) return
    const next = m.found.filter((f) => {
      try {
        return address(f.origin) === f.origin
      } catch {
        return false
      }
    })
    if (JSON.stringify(next) === JSON.stringify(nearby)) return
    nearby = next
    buildMenu()
    if (chooser && !chooser.isDestroyed()) chooser.webContents.send('desktop:nearby', nearby)
  })
  child.once('exit', () => {
    if (browser === child) browser = undefined
  })
}
ipcMain.handle('desktop:nearby', (event) => {
  if (!isChooser(event)) throw Error('Open the Instance chooser first.')
  return nearby
})

// Rinkie Connect. The pin is learned from the Instance over a direct, paired
// connection. When a direct connection fails later, the Instance's own browser
// session goes through an end-to-end encrypted tunnel to that Instance only.
type Reach = { relay: string; pin: Pin; allow: string }
const connectFile = join(storage, 'connect.json')
const tunnels = new Map<string, ChildProcess>()
function readPins(): Record<string, Reach> {
  try {
    return JSON.parse(readFileSync(connectFile, 'utf8'))
  } catch {
    return {}
  }
}
async function learnPin(target: string, origin: string, s: Session) {
  try {
    const response = await s.fetch(origin + '/api/connect', {
      credentials: 'include',
      cache: 'no-store',
      redirect: 'error',
    })
    if (!response.ok) return
    const info = await response.json()
    const pins = readPins()
    const allow = new URL(origin).hostname + ':' + (new URL(origin).port || '443')
    if (info.enabled === true && info.allow === allow && typeof info.relay === 'string')
      pins[target] = { relay: info.relay, pin: info.pin, allow }
    else delete pins[target]
    write(connectFile, JSON.stringify(pins))
  } catch {
    /* Keep the saved pin. */
  }
}
function openTunnel(target: string, reach: Reach) {
  tunnels.get(target)?.disconnect()
  const child = fork(join(root, 'packages/machines/tunnel.ts'), [], {
    execPath: node.execPath,
    execArgv: [],
    env: { ...process.env, ...node.env },
    stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
  })
  child.on('error', () => {})
  tunnels.set(target, child)
  child.once('exit', () => {
    if (tunnels.get(target) === child) tunnels.delete(target)
  })
  return new Promise<number | undefined>((resolve) => {
    child.on('message', (m: { type?: string; port?: number }) =>
      resolve(m?.type === 'ready' && Number.isInteger(m.port) ? m.port : undefined),
    )
    child.once('exit', () => resolve(undefined))
    child.send({ type: 'open', ...reach })
  })
}
/** Direct first. Only a network failure, not an HTTP answer, tries the relay. */
async function reach(target: string, origin: string, s: Session) {
  if (target === 'local') return
  await s.setProxy({ mode: 'direct' })
  tunnels.get(target)?.disconnect()
  try {
    await s.fetch(origin + '/health', { redirect: 'error', credentials: 'omit', cache: 'no-store' })
    return
  } catch {
    const saved = readPins()[target]
    if (!saved) return
    const port = await openTunnel(target, saved)
    if (!port) return
    await s.setProxy({ proxyRules: 'https=127.0.0.1:' + port, proxyBypassRules: '<-loopback>' })
    await s.closeAllConnections()
  }
}

function buildMenu() {
  if (!app.isReady()) return
  const linked = controlLinks()
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: 'Rinkie',
        submenu: [
          { role: 'about' },
          { type: 'separator' },
          {
            label: 'Switch Instance…',
            accelerator: 'CmdOrCtrl+Shift+I',
            click: () => void selectInstance(),
          },
          ...(mac
            ? [
                {
                  label: 'Nearby Instances',
                  submenu: nearby.length
                    ? nearby.map((f) => ({
                        label: new URL(f.origin).host,
                        click: () =>
                          void connect(f.origin, prefs.usePi).then((r) => {
                            if (r.error) void selectInstance(r.error, f.origin)
                          }),
                      }))
                    : [
                        {
                          label: chooser
                            ? 'Looking on this network…'
                            : 'Open Switch Instance to look',
                          enabled: false,
                        },
                      ],
                },
                {
                  label: 'Mac Control',
                  submenu: linked.length
                    ? linked.map((l) => ({
                        label: l.label,
                        submenu: (Object.keys(controlLabels) as Capability[]).map((c) => ({
                          label: controlLabels[c],
                          type: 'checkbox' as const,
                          checked: l.enabled.includes(c),
                          click: (item: Electron.MenuItem) => setControl(l.id, c, item.checked),
                        })),
                      }))
                    : [
                        {
                          label: 'Share a folder with an Instance to allow control',
                          enabled: false,
                        },
                      ],
                },
              ]
            : []),
          { type: 'separator' },
          ...(mac
            ? [
                { role: 'hide' as const },
                { role: 'hideOthers' as const },
                { role: 'unhide' as const },
                { type: 'separator' as const },
              ]
            : []),
          { role: 'quit' },
        ],
      },
      { role: 'editMenu' },
      {
        label: 'View',
        submenu: [
          { role: 'reload' },
          { role: 'resetZoom' },
          { role: 'zoomIn' },
          { role: 'zoomOut' },
          { role: 'togglefullscreen' },
        ],
      },
      { role: 'windowMenu' },
    ]),
  )
}
onLinksChanged(buildMenu)

async function selectInstance(error = '', target?: string) {
  launchError = error
  launchTarget = target
  if (chooser && !chooser.isDestroyed()) {
    focus(chooser)
    return
  }
  const win = new BrowserWindow({
    title: 'Rinkie',
    width: 920,
    height: 700,
    backgroundColor: '#faf3ee',
    show: false,
    ...chrome,
    webPreferences: { ...isolation, partition: 'launcher' },
  })
  chooser = win
  harden(win.webContents.session)
  protect(win.webContents)
  browseNearby(true)
  win.on('closed', () => {
    if (chooser === win) chooser = undefined
    browseNearby(false)
  })
  await win.loadURL(launcher)
  if (!win.isDestroyed()) focus(win)
}
function isChooser(event: IpcMainInvokeEvent) {
  return (
    event.sender === chooser?.webContents &&
    event.senderFrame === event.sender.mainFrame &&
    event.senderFrame.url === launcher
  )
}
// Only the bundled chooser can check. Remote Instances cannot supply a feed,
// a key or an artifact URL. There is deliberately no install IPC.
function desktopUpdates() {
  type Channel = 'stable' | 'beta' | 'development'
  type Release = { version: string; url: string; sha256: string; notes?: string }
  function channel(value: unknown): Channel {
    if (value === 'stable' || value === 'beta' || value === 'development') return value
    throw Error('Unknown update channel.')
  }
  function version(value: string) {
    const match =
      typeof value === 'string' &&
      /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-(beta|dev)\.(0|[1-9]\d*))?$/.exec(value)
    if (!match) throw Error('Invalid desktop version.')
    const [, major, minor, patch, label, build] = match
    return [
      BigInt(major),
      BigInt(minor),
      BigInt(patch),
      label === 'beta' ? 0n : label === 'dev' ? 1n : 2n,
      BigInt(build ?? 0),
    ]
  }
  function compare(a: string, b: string) {
    const left = version(a)
    const right = version(b)
    for (const [i, n] of left.entries()) {
      if (n !== right[i]) return n > right[i] ? 1 : -1
    }
    return 0
  }
  async function check(selected: Channel, expectedHash?: string) {
    let stage = 'configuration'
    try {
      const feed = process.env.RINKIE_UPDATE_FEED
      const pem = process.env.RINKIE_UPDATE_PUBLIC_KEY
      if (!feed || !pem) throw Error('Configure the update feed and public key.')
      const key = createPublicKey(pem)
      if (key.asymmetricKeyType !== 'ed25519') throw Error('Expected an Ed25519 public key.')
      const installed = app.isPackaged
        ? app.getVersion()
        : JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version
      version(installed)
      const endpoint = new URL(feed)
      stage = 'feed'
      const response = await fetch(endpoint)
      if (!response.ok) throw Error('Update feed returned HTTP ' + response.status)
      stage = 'signature'
      const { manifest, signature } = await response.json()
      if (
        typeof manifest !== 'string' ||
        typeof signature !== 'string' ||
        Buffer.from(signature, 'base64').toString('base64') !== signature ||
        !verify(null, Buffer.from(manifest), key, Buffer.from(signature, 'base64'))
      )
        throw Error('Invalid update signature.')
      stage = 'manifest'
      const heads = JSON.parse(manifest)
      function release(name: 'stable' | 'beta' | 'main'): Release {
        const item = heads[name]
        if (
          !item ||
          typeof item.url !== 'string' ||
          !item.url.trim() ||
          !URL.canParse(item.url, endpoint) ||
          typeof item.sha256 !== 'string' ||
          !/^[a-f0-9]{64}$/.test(item.sha256) ||
          (item.notes !== undefined && typeof item.notes !== 'string')
        )
          throw Error('Invalid update metadata.')
        const rank = version(item.version)[3]
        if ((name === 'stable' && rank !== 2n) || (name === 'beta' && rank !== 0n))
          throw Error('Invalid release channel.')
        return item
      }
      let target = release(selected === 'development' ? 'main' : 'stable')
      if (selected === 'beta' && heads.beta !== undefined) {
        const beta = release('beta')
        if (compare(beta.version, target.version) > 0) target = beta
      }
      const { version: candidate, sha256, notes } = target
      const info = { channel: selected, installed, version: candidate, sha256, notes }
      stage = 'safety'
      const order = compare(candidate, installed)
      if (order < 0) throw Error('Refusing a desktop downgrade.')
      if (!order) return { ...info, status: 'current' }
      if (expectedHash === undefined) return { ...info, status: 'available' }
      if (expectedHash !== sha256) throw Error('Release changed. Check again.')
      stage = 'download'
      const artifact = await fetch(new URL(target.url, endpoint))
      if (!artifact.ok || !artifact.body) throw Error('Download returned HTTP ' + artifact.status)
      const hash = createHash('sha256')
      for await (const chunk of artifact.body) hash.update(chunk)
      stage = 'checksum'
      if (hash.digest('hex') !== sha256) throw Error('Invalid update checksum.')
      return { ...info, status: 'verified' }
    } catch (error) {
      return {
        channel: selected,
        status: 'failed',
        stage,
        rollback: 'unnecessary',
        error: error instanceof Error ? error.message : 'Update check failed.',
      }
    }
  }

  let schedule:
    { channel: Channel; interval: number; last?: Awaited<ReturnType<typeof check>> } | undefined
  let timer: NodeJS.Timeout | undefined
  ipcMain.handle('desktop:updates', (event, action, name, value) => {
    if (!isChooser(event)) throw Error('Open the Instance chooser first.')
    if (action === 'status') return schedule
    if (action === 'stop') {
      clearInterval(timer)
      schedule = undefined
      return
    }
    const selected = channel(name)
    if (action === 'check') return check(selected)
    if (action === 'verify' && typeof value === 'string') return check(selected, value)
    // Node coerces out-of-range intervals to 1 ms.
    if (action !== 'schedule' || !Number.isInteger(value) || value < 1 || value > 2147483647)
      throw Error('Invalid update request or timer interval.')
    clearInterval(timer)
    const active: NonNullable<typeof schedule> = { channel: selected, interval: value }
    schedule = active
    let pending = false
    timer = setInterval(async () => {
      if (pending) return
      pending = true
      active.last = await check(selected)
      pending = false
    }, value)
    timer.unref()
    return active
  })
}
desktopUpdates()
ipcMain.handle('desktop:setup', (event): LaunchState => {
  if (!isChooser(event)) throw Error('Open the Instance chooser first.')
  return {
    ...prefs,
    last: launchTarget ?? prefs.last,
    piAvailable: existsSync(join(homedir(), '.pi', 'agent', 'auth.json')),
    running: !!supervisor,
    error: launchError,
  }
})
ipcMain.handle('desktop:connect', async (event, target, pi) => {
  if (!isChooser(event) || typeof target !== 'string' || typeof pi !== 'boolean')
    throw Error('Invalid desktop request.')
  return connect(target, pi)
})
ipcMain.on('desktop:switch', (e) => {
  if (e.senderFrame === e.sender.mainFrame) void selectInstance()
})
ipcMain.on('desktop:external', (e, href) => {
  if (e.senderFrame !== e.sender.mainFrame || typeof href !== 'string') return
  try {
    const url = new URL(href)
    if (
      !url.username &&
      !url.password &&
      ['https:', 'http:'].includes(url.protocol) &&
      channelsHas(e.sender.session)
    )
      void shell.openExternal(url.href).catch(() => {})
  } catch {
    /* No handler for malformed links. */
  }
})
function channelsHas(s: Session) {
  return [...channels.values()].includes(s)
}
const account = desktopAccount({
  root,
  storage,
  local,
  write,
  isChooser,
  windowOf({ sender, senderFrame }) {
    const [target, win] =
      [...browsers].find(([, w]) => !w.isDestroyed() && w.webContents === sender) ?? []
    const origin = target === 'local' ? local : target
    if (
      !target ||
      !win ||
      !origin ||
      senderFrame !== sender.mainFrame ||
      !inInstance(senderFrame.url, origin) ||
      channels.get(partition(target)) !== sender.session
    )
      return
    return { target, origin, session: sender.session }
  },
  connect: (target, viaAccount) => connect(target, prefs.usePi, viaAccount),
  forget,
})
// Signing out of the account leaves the Instances it opened on this app:
// the device is revoked when reachable and its saved session is erased.
async function forget(target: string) {
  const origin = target === 'local' ? local : target
  const id = partition(target)
  const s = channels.get(id) ?? session.fromPartition('persist:rinkie-' + id)
  try {
    const state = await s.fetch(origin + '/api/state', {
      credentials: 'include',
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    })
    if (state.ok) {
      const { device } = await state.json()
      await s.fetch(origin + '/api/devices/' + encodeURIComponent(device), {
        method: 'DELETE',
        credentials: 'include',
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
      })
    }
  } catch {
    /* Offline. The saved session is still erased here; revoke it from another device. */
  }
  const win = browsers.get(target)
  if (win && !win.isDestroyed()) win.destroy()
  await s.clearStorageData()
  rmSync(join(storage, id + '.session'), { force: true })
  tunnels.get(target)?.disconnect()
  const pins = readPins()
  if (pins[target]) {
    delete pins[target]
    write(connectFile, JSON.stringify(pins))
  }
  prefs.recent = prefs.recent.filter((t) => t !== target)
  if (prefs.last === target) prefs.last = undefined
  write(settings, JSON.stringify(prefs))
}

// Only a primary Instance window can ask for a region, for its own origin, session
// and paired device. A paired address can even be the local URL, but it has a
// different session. Detached windows are not in browsers.
let picking = false
ipcMain.handle(
  'desktop:region',
  async ({ sender, senderFrame }, device): Promise<ScreenSelection> => {
    const [target, win] =
      [...browsers].find(([, w]) => !w.isDestroyed() && w.webContents === sender) ?? []
    const origin = target === 'local' ? local : target
    const instance = supervisor
    const operation = new AbortController()
    const { signal } = operation
    const cancel = () => operation.abort()
    const current = () =>
      !signal.aborted &&
      !quitting &&
      target &&
      (target !== 'local' || (instance?.connected && instance === supervisor)) &&
      win &&
      !win.isDestroyed() &&
      browsers.get(target) === win &&
      win.webContents === sender &&
      senderFrame === sender.mainFrame &&
      inInstance(senderFrame.url, origin) &&
      channels.get(partition(target)) === sender.session
    if (!mac || !win || picking || !current() || !sender.isFocused() || typeof device !== 'string')
      return 'unavailable'
    const paired = async () => {
      const state = await sender.session.fetch(origin + '/api/state', {
        credentials: 'include',
        cache: 'no-store',
        redirect: 'error',
        signal,
      })
      return state.ok && (await state.json()).device === device && current()
    }
    picking = true
    sender.once('destroyed', cancel)
    sender.once('did-start-navigation', cancel)
    app.once('before-quit', cancel)
    let dir: string | undefined
    let hidden = false
    try {
      dir = await mkdtemp(join(app.getPath('temp'), 'rinkie-region-'))
      if (!(await paired()) || !sender.isFocused()) return 'unavailable'
      const file = join(dir, 'selection.png')
      win.hide()
      hidden = true
      // Always interactive, rectangle only. The renderer supplies no arguments or path.
      try {
        await promisify(execFile)('/usr/sbin/screencapture', ['-i', '-s', '-t', 'png', file], {
          signal,
        })
      } catch (error) {
        if (signal.aborted) return 'cancelled'
        if (systemPreferences.getMediaAccessStatus('screen') === 'denied') return 'denied'
        if ((error as { code?: number }).code === 1) return 'cancelled'
        return 'unavailable'
      }
      if (!existsSync(file)) return 'cancelled'
      const png = await readFile(file, 'base64')
      return png && (await paired()) ? { png } : 'unavailable'
    } catch {
      return 'unavailable'
    } finally {
      app.off('before-quit', cancel)
      sender.off('did-start-navigation', cancel)
      sender.off('destroyed', cancel)
      picking = false
      // Hiding this window can activate another Instance. The returning
      // preview must own the keyboard as well as being visually on top.
      if (hidden && !quitting && !win.isDestroyed()) focus(win)
      if (dir) await rm(dir, { recursive: true, force: true })
    }
  },
)

const node = (() => {
  const execPath = app.isPackaged
    ? join(process.resourcesPath, 'node')
    : process.env.npm_node_execpath || process.execPath
  return { execPath, env: execPath === process.execPath ? { ELECTRON_RUN_AS_NODE: '1' } : {} }
})()
async function start(usePi: boolean, first: boolean) {
  if (supervisor) return
  const env = {
    ...process.env,
    // Finder launches omit Homebrew. The desktop bundle runs independently of the Instance.
    PATH: [
      ...new Set([...(process.env.PATH?.split(':') ?? []), '/opt/homebrew/bin', '/usr/local/bin']),
    ].join(':'),
    RINKIE_HOME: home,
    RINKIE_HOST: '127.0.0.1',
    RINKIE_USE_PI: usePi ? '1' : '0',
    RINKIE_DESKTOP_LAUNCH: first ? 'pair' : 'resume',
    ...(process.env.RINKIE_INSTANCE_NAME ? {} : { RINKIE_INSTANCE_NAME: computerName() }),
    // The local Instance redeems account grants with the same public project settings.
    ...(account.config && !process.env.RINKIE_ACCOUNT_URL
      ? { RINKIE_ACCOUNT_URL: account.config.url, RINKIE_ACCOUNT_KEY: account.config.key }
      : {}),
  }
  const child = fork(join(root, 'apps/start.ts'), [], {
    cwd: root,
    execPath: node.execPath,
    execArgv: [],
    env: { ...env, ...node.env },
    stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
  })
  supervisor = child
  return new Promise<string | undefined>((resolve, reject) => {
    let ready = false
    const ended = () => {
      if (supervisor !== child) return
      supervisor = undefined
      if (!ready) reject(Error('Local Instance unavailable'))
      else if (!quitting)
        void selectInstance('The local Instance stopped. Reopen it to resume your work.')
    }
    child.once('error', ended)
    child.once('exit', ended)
    child.once('message', (m: unknown) => {
      if (!m || typeof m !== 'object' || !('ready' in m) || m.ready !== true) {
        if (child.connected) child.disconnect()
        return
      }
      ready = true
      prefs.usePi = usePi
      resolve('token' in m && typeof m.token === 'string' ? m.token : undefined)
    })
  })
}
function partition(target: string) {
  return createHash('sha256')
    .update(target === 'local' ? 'local:' + home : target)
    .digest('hex')
}
const pendingNotices = new Map<string, NoticeTarget>()
// Only a primary Instance window can share a folder, with its own origin, session
// and paired device. The local Instance takes the folder over IPC. A remote
// Instance gets an outbound link from this Mac.
if (mac)
  folderPicker(
    {
      script: join(root, 'packages/machines/link.ts'),
      execPath: node.execPath,
      env: { ...process.env, ...node.env },
    },
    ({ sender, senderFrame }) => {
      const [target, win] =
        [...browsers].find(([, w]) => !w.isDestroyed() && w.webContents === sender) ?? []
      const origin = target === 'local' ? local : target
      if (
        quitting ||
        !target ||
        !win ||
        !origin ||
        senderFrame !== sender.mainFrame ||
        !inInstance(senderFrame.url, origin) ||
        channels.get(partition(target)) !== sender.session ||
        (target === 'local' && !supervisor?.connected)
      )
        return
      return { win, origin, instance: target === 'local' ? supervisor : undefined }
    },
  )
function showNotice(address: string) {
  const target = pendingNotices.get(address)
  const win = browsers.get(address)
  if (
    !target ||
    !win ||
    win.isDestroyed() ||
    !inInstance(win.webContents.getURL(), address === 'local' ? local : address)
  )
    return
  pendingNotices.delete(address)
  win.webContents.send('alerts:open', target)
  // Let macOS finish activation before raising the chosen Instance over other windows.
  setImmediate(() => {
    if (quitting || win.isDestroyed()) return
    focus(win)
    win.moveTop()
  })
}
async function openNotice(id: string, target: NoticeTarget) {
  const address = ['local', ...prefs.recent].find((value) => partition(value) === id)
  if (quitting) return
  if (!address) return selectInstance('This notice belongs to an Instance that is no longer here.')
  pendingNotices.set(address, target)
  const existing = browsers.get(address)
  if (existing && !existing.isDestroyed()) return showNotice(address)
  const result = await connect(address, prefs.usePi)
  if (result.error) return selectInstance(result.error, address)
}
async function openSession(target: string, origin: string, usePi: boolean) {
  const id = partition(target)
  const keyfile = join(storage, id + '.session')
  let s = channels.get(id)
  if (!s) {
    s = session.fromPartition('persist:rinkie-' + id)
    harden(s, origin)
    const scoped = s
    scoped.cookies.on('changed', async (_e, cookie, _cause, removed) => {
      if (
        removed ||
        cookie.name !== 'rinkie' ||
        cookie.domain !== new URL(origin).hostname ||
        !cookie.httpOnly
      )
        return
      // A newly paired device can now learn this Instance's Connect key.
      if (target !== 'local' && !tunnels.has(target)) void learnPin(target, origin, scoped)
      try {
        if (await safeStorage.isAsyncEncryptionAvailable()) {
          const protectedValue = await safeStorage.encryptStringAsync(
            JSON.stringify({ id, token: cookie.value }),
          )
          const active = await scoped.cookies.get({ url: origin, name: 'rinkie' })
          if (active.some((c) => c.value === cookie.value)) write(keyfile, protectedValue)
        }
      } catch {
        console.warn('Unlock system storage to keep this device paired across restarts.')
      }
    })
    channels.set(id, s)
  }
  let token: string | undefined
  if (target === 'local')
    token = await start(
      usePi,
      !existsSync(keyfile) && !(await s.cookies.get({ url: origin, name: 'rinkie' })).length,
    )
  if (
    !token &&
    existsSync(keyfile) &&
    !(await s.cookies.get({ url: origin, name: 'rinkie' })).length
  ) {
    try {
      const stored = await safeStorage.decryptStringAsync(readFileSync(keyfile))
      const saved = JSON.parse(stored.result)
      if (saved.id === id && typeof saved.token === 'string') token = saved.token
    } catch {
      /* Pair again if the device key is no longer accessible. */
    }
  }
  if (token)
    await s.cookies.set({
      url: origin,
      name: 'rinkie',
      value: token,
      httpOnly: true,
      path: '/',
      secure: origin.startsWith('https:'),
      sameSite: 'strict',
    })
  notices?.register({ session: s, origin, id })
  return s
}
async function connect(input: string, pi: boolean, viaAccount = false) {
  if (opening) return { error: 'An Instance is already opening.' }
  let target: string
  try {
    target = input === 'local' ? 'local' : address(input)
  } catch {
    return {
      error:
        'Enter an HTTPS server address without a path or sign-in details. Loopback addresses also support HTTP.',
    }
  }
  const origin = target === 'local' ? local : target
  opening = true
  try {
    const s = await openSession(target, origin, pi)
    // An open window keeps the route it has, direct or relayed.
    const open = browsers.get(target)
    if (!open || open.isDestroyed()) await reach(target, origin, s)
    if (viaAccount && target !== 'local') {
      // Reuse this app's saved session for the Instance, or sign in with the account.
      const state = await s.fetch(origin + '/api/state', {
        credentials: 'include',
        cache: 'no-store',
        redirect: 'error',
      })
      if (state.status === 401) {
        const error = await account.signIn(target, origin, s)
        if (error) return { error }
      } else if (!state.ok) throw Error('Unknown Instance')
    }
    const existing = browsers.get(target)
    if (existing && !existing.isDestroyed()) focus(existing)
    else {
      const health = await s.fetch(origin + '/health', {
        redirect: 'error',
        credentials: 'omit',
        cache: 'no-store',
      })
      if (!health.ok || (await health.json()).ok !== true) throw Error('Unknown Instance')
      const win = new BrowserWindow({
        title: 'Rinkie',
        width: 1380,
        height: 900,
        backgroundColor: '#faf3ee',
        show: false,
        ...chrome,
        webPreferences: {
          ...isolation,
          session: s,
          additionalArguments: [
            '--rinkie-window',
            ...(target === 'local' ? ['--rinkie-local-instance'] : []),
          ],
        },
      })
      protect(win.webContents, origin)
      browsers.set(target, win)
      win.on('closed', () => {
        if (browsers.get(target) === win) browsers.delete(target)
      })
      try {
        await win.loadURL(origin + '/')
      } catch (error) {
        win.destroy()
        throw error
      }
      if (!win.isDestroyed()) focus(win)
    }
    if (target !== 'local') prefs.recent = [target, ...prefs.recent.filter((t) => t !== target)]
    prefs.last = target
    write(settings, JSON.stringify(prefs))
    if (chooser && !chooser.isDestroyed()) chooser.close()
    showNotice(target)
    if (account.signedIn()) void account.register(target, origin, s).catch(() => {})
    if (target !== 'local' && !tunnels.has(target)) void learnPin(target, origin, s)
    return {}
  } catch {
    return {
      error:
        target === 'local'
          ? 'Couldn’t start the local Instance. Check whether Rinkie is already running on this Mac, or connect to its address.'
          : 'Couldn’t reach Rinkie at this address. Check the server and network, then try again.',
    }
  } finally {
    opening = false
  }
}
async function activate() {
  const win = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed())
  if (win) return focus(win)
  if (prefs.last) {
    const result = await connect(prefs.last, prefs.usePi)
    if (!result.error) return
    return selectInstance(result.error)
  }
  await selectInstance()
}
if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => {
    if (app.isReady()) void activate()
  })
  app.on('window-all-closed', () => {
    if (!mac) app.quit()
  })
  // A window can cancel quitting while it still holds an unsaved recording.
  // Keep its Instance and shared folders available until every window closes.
  app.on('will-quit', (event) => {
    if (quitting) return
    quitting = true
    const child = supervisor
    // Remote Instances stop sharing this Mac's folders before the app exits.
    const linked = quitLinks()
    if (!child && !linked) return
    event.preventDefault()
    const ended = child && new Promise((resolve) => child.once('exit', resolve))
    void Promise.all([ended, linked]).then(() => app.quit())
    if (!child) return
    if (child.connected) child.disconnect()
    else child.kill('SIGTERM')
  })
  // Electron completes startup after evaluating the ES module.
  void app
    .whenReady()
    .then(async () => {
      readPrefs()
      if (mac) notices = desktopNotices({ write, trusted: inInstance, open: openNotice })
      // A notification click may already have raised a different Instance.
      app.on('activate', (_event, hasVisibleWindows) => {
        if (!opening && !hasVisibleWindows) void activate()
      })
      buildMenu()
      if (!launchNotice || !notices?.open(launchNotice)) await activate()
    })
    .catch(() => {
      console.error('Could not open the Rinkie window.')
      app.quit()
    })
}
