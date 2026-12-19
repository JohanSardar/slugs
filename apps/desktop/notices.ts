import {
  app,
  BrowserWindow,
  ipcMain,
  Notification,
  shell,
  type IpcMainInvokeEvent,
  type Session,
  type WebContents,
} from 'electron'
import { rinkName } from '../../packages/contracts/identity.ts'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import type { AlertOptions, AlertPermission, AlertState, NoticeTarget } from '../web/desktop.ts'

// The packaged Instance contains the production dependencies. Keep the preload sandboxed.
const dependencies = createRequire(
  app.isPackaged ? join(process.resourcesPath, 'instance/package.json') : import.meta.url,
)
const { EventSource } = dependencies('eventsource') as typeof import('eventsource')
const { z } = dependencies('zod') as typeof import('zod')
class PairingChanged extends Error {}
const clock = z.iso.time({ precision: -1 })
const options = z.object({
  preview: z.boolean(),
  rinks: z.array(z.string()).nonempty().nullable(),
  quiet: z
    .object({ start: clock, end: clock })
    .refine(({ start, end }) => start !== end)
    .nullable(),
})
const saved = z.object({
  device: z.string(),
  revision: z.string(),
  cursor: z.string().regex(/^\d+$/),
  enabled: z.boolean(),
  options,
})
const snapshot = z.object({
  device: z.string(),
  cursor: saved.shape.cursor,
  notices: z.array(
    z.object({
      id: z.string(),
      run: z.string().nullable(),
      title: z.string(),
      body: z.string(),
      seen: z.boolean(),
    }),
  ),
  runs: z.array(z.object({ id: z.string(), rink: z.string() })),
  rinks: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      mark: z.number().default(0),
      workspace: z.string().nullish(),
    }),
  ),
})
type Saved = ReturnType<typeof saved.parse>
type Scope = { session: Session; origin: string; id: string }
type Wiring = {
  write(path: string, data: string): void
  trusted(url: string, origin: string): boolean
  open(id: string, target: NoticeTarget): Promise<void>
}

async function permission(request = false): Promise<AlertPermission> {
  if (!app.isPackaged) return 'unavailable'
  try {
    const check = createRequire(import.meta.url)('./authorization.node')
    return await check(request)
  } catch {
    return 'unavailable'
  }
}
const allowed = (p: AlertPermission) =>
  p === 'allowed' || p === 'center' || p === 'banners' || p === 'lock'
function quietNow(quiet: AlertOptions['quiet']) {
  if (!quiet) return false
  const now = new Date()
  const t = [now.getHours(), now.getMinutes()].map((v) => String(v).padStart(2, '0')).join(':')
  const { start, end } = quiet
  return start < end ? t >= start && t < end : t >= start || t < end
}

// This is an identifier only. A click cannot supply a URL, shell command or decision.
const route = z.tuple([z.literal('rinkie'), z.string(), z.string(), z.string()])
export function desktopNotices(wiring: Wiring) {
  const subscriptions = new Map<Session, ReturnType<typeof watch>>()
  const pending = new WeakMap<WebContents, symbol>()
  const live = new Map<string, Notification>()
  function open(id: string) {
    try {
      const [, partition, device, notice] = route.parse(JSON.parse(id))
      void wiring.open(partition, { device, notice }).catch(() => {})
      return true
    } catch {
      // Leave ordinary app activation intact for unknown notifications.
      return false
    }
  }
  function listen(n: Notification) {
    const id = n.id
    live.set(id, n)
    n.once('click', () => {
      live.delete(id)
      open(id)
    })
    n.once('close', () => live.delete(id))
  }
  async function restore() {
    if (!allowed(await permission())) return
    for (const n of await Notification.getHistory()) {
      if (!live.has(n.id)) listen(n)
    }
  }
  const restored = restore().catch(() => {})
  function watch({ session, origin, id }: Scope) {
    const path = join(app.getPath('userData'), id + '.alerts')
    let current: Saved | undefined
    let feed: InstanceType<typeof EventSource> | undefined
    let offline = false
    let failure: string | undefined
    try {
      if (existsSync(path)) current = saved.parse(JSON.parse(readFileSync(path, 'utf8')))
    } catch {
      failure = 'Couldn’t read desktop alert settings. Choose your settings again.'
    }
    function changed() {
      for (const win of BrowserWindow.getAllWindows()) {
        const wc = win.webContents
        if (wc.session === session && wiring.trusted(wc.getURL(), origin)) wc.send('alerts:changed')
      }
    }
    function persist(next: Saved) {
      wiring.write(path, JSON.stringify(next))
      current = next
    }
    function stop() {
      feed?.close()
      feed = undefined
      offline = false
    }
    async function get(endpoint: string, signal?: AbortSignal) {
      const response = await session.fetch(origin + '/api/' + endpoint, {
        signal,
        cache: 'no-store',
        credentials: 'include',
        redirect: 'error',
      })
      if (response.status === 401 || response.status === 403) {
        throw new PairingChanged()
      }
      if (!response.ok) throw Error('Instance unavailable')
      return response
    }
    async function state(device: string, signal?: AbortSignal) {
      const data = snapshot.parse(await (await get('state', signal)).json())
      if (data.device !== device) throw new PairingChanged()
      return data
    }
    function pause(message: string) {
      stop()
      failure = message
      changed()
    }
    function start(retry = false) {
      stop()
      const config = current
      if (!app.isPackaged || !config?.enabled) return
      const source = new EventSource(origin + '/api/events', {
        // Let EventSource handle reconnection, including a failed snapshot mid-stream.
        fetch: async (_, { signal }): Promise<Response> => {
          if (retry) {
            retry = false
            throw Error('Refresh failed')
          }
          try {
            await state(config.device, signal)
            return await get('events?after=' + config.cursor, signal)
          } catch (error) {
            if (error instanceof PairingChanged && source === feed)
              pause('Pair this Mac again to receive alerts.')
            throw error
          }
        },
      })
      feed = source
      source.onopen = () => {
        if (source !== feed) return
        offline = false
        changed()
      }
      source.onerror = () => {
        if (source !== feed) return
        if (source.readyState === EventSource.CLOSED) {
          pause('Couldn’t open the notice feed. Save your settings to try again.')
          return
        }
        offline = true
        changed()
      }
      let work = Promise.resolve()
      source.addEventListener('change', (event) => {
        let change
        try {
          change = JSON.parse(event.data)
        } catch {
          return
        }
        if (change?.kind !== 'notice.created' || typeof change.data?.notice !== 'string') return
        const key = change.data.notice
        const seq = event.lastEventId
        if (!saved.shape.cursor.safeParse(seq).success) return
        work = work
          .then(async () => {
            if (source !== feed || BigInt(seq) <= BigInt(config.cursor)) return
            await restored
            if (source !== feed) return
            const [data, auth] = await Promise.all([state(config.device), permission()])
            if (source !== feed) return
            const item = data.notices.find((n) => n.id === key)
            const rink = data.runs.find((r) => r.id === item?.run)?.rink
            const { preview, quiet, rinks } = config.options
            const identifier = JSON.stringify(['rinkie', id, config.device, key])
            if (
              item &&
              !item.seen &&
              (!rinks || (rink && rinks.includes(rink))) &&
              !quietNow(quiet) &&
              allowed(auth) &&
              !live.has(identifier)
            ) {
              const sender = data.rinks.find((r) => r.id === rink)
              const name =
                sender &&
                rinkName(
                  sender,
                  data.rinks.filter((r) => r.workspace === sender.workspace),
                )
              const n = new Notification({
                id: identifier,
                title: preview ? name || item.title : 'New notice',
                subtitle:
                  preview && name && sender?.name !== item.title && name !== item.title
                    ? item.title
                    : '',
                body: preview ? item.body : 'Open Rinkie to see the details.',
              })
              listen(n)
              n.once('failed', () => {
                live.delete(identifier)
                if (source !== feed) return
                failure =
                  'macOS couldn’t show an alert. Check Notification Settings and Notice history.'
                changed()
              })
              n.show()
            }
            try {
              persist({ ...config, cursor: seq })
              config.cursor = seq
            } catch {
              pause('Couldn’t save alert progress on this Mac. Save your settings to retry.')
            }
          })
          .catch((error) => {
            if (source !== feed) return
            if (error instanceof PairingChanged) pause('Pair this Mac again to receive alerts.')
            else start(true)
          })
      })
    }
    async function read(device: string, error?: string): Promise<AlertState> {
      const permissionState = await permission()
      const own = current?.device === device ? current : undefined
      return {
        enabled: !!own?.enabled,
        options: own?.options,
        revision: own?.revision ?? '',
        offline: !!own && offline,
        permission: permissionState,
        error: error ?? (current && !own ? undefined : failure),
      }
    }
    async function save(device: string, revision: string, value: unknown, active: () => boolean) {
      const stale = () => (current?.device === device ? current.revision : '') !== revision
      const conflict = 'Settings changed in another window. Review them and try again.'
      if (stale()) return read(device, conflict)
      try {
        if (value === null) {
          if (current?.device !== device) return read(device, conflict)
          persist({ ...current, enabled: false, revision: randomUUID() })
        } else {
          const next = options.parse(value)
          const [auth, before] = await Promise.all([permission(), state(device)])
          if (!active()) return read(device)
          if (stale()) return read(device, conflict)
          let data = before
          if (auth === 'ask') {
            const result = await permission(true)
            // The Mac can grant permission after this dialog has been canceled.
            for (const scope of subscriptions.values()) scope.changed()
            if (!allowed(result) || !active()) return read(device)
            data = await state(device)
          } else if (!allowed(auth)) return read(device)
          if (!active()) return read(device)
          if (stale()) return read(device, conflict)
          if (next.rinks?.some((key) => !data.rinks.some((r) => r.id === key)))
            return read(device, 'Check the selected Rinks.')
          const cursor =
            current?.device === device && current.enabled ? current.cursor : data.cursor
          persist({ device, revision: randomUUID(), enabled: true, options: next, cursor })
        }
        failure = undefined
        start()
        changed()
        return read(device)
      } catch (error) {
        return read(
          device,
          error instanceof PairingChanged
            ? 'Pair this Mac again to receive alerts.'
            : 'Couldn’t save desktop alerts. Check your connection and try again.',
        )
      }
    }
    start()
    return { origin, read, save, stop, changed }
  }
  function from(event: IpcMainInvokeEvent) {
    const scoped = subscriptions.get(event.sender.session)
    if (
      !scoped ||
      event.senderFrame !== event.sender.mainFrame ||
      !wiring.trusted(event.senderFrame.url, scoped.origin)
    )
      throw Error('Open your Instance first.')
    return scoped
  }
  ipcMain.handle('alerts:read', (event, device) => from(event).read(device))
  ipcMain.handle('alerts:save', (event, device, revision, value) => {
    const scope = from(event)
    const { sender, senderFrame } = event
    if (!sender.isFocused()) throw Error('Choose this setting in the active window.')
    const operation = Symbol()
    pending.set(sender, operation)
    const active = () =>
      pending.get(sender) === operation && !sender.isDestroyed() && sender.mainFrame === senderFrame
    return scope.save(device, revision, value, active)
  })
  ipcMain.on('alerts:cancel', ({ sender, senderFrame }) => {
    if (senderFrame === sender.mainFrame) pending.delete(sender)
  })
  ipcMain.handle('alerts:settings', (event) => {
    from(event)
    return shell.openExternal(
      'x-apple.systempreferences:com.apple.Notifications-Settings.extension?id=com.rinkie.desktop',
    )
  })
  app.once('will-quit', () => {
    for (const scope of subscriptions.values()) scope.stop()
  })
  return {
    open,
    register(scope: Scope) {
      if (!subscriptions.has(scope.session)) subscriptions.set(scope.session, watch(scope))
    },
  }
}
