import {
  app,
  dialog,
  ipcMain,
  type BrowserWindow,
  type IpcMainInvokeEvent,
  type Session,
} from 'electron'
import { fork, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import type { InstanceState } from '../../packages/contracts/index.ts'
import { rinkName } from '../../packages/contracts/identity.ts'
import type { FolderResult } from '../web/desktop.ts'
import type { Capability } from '../../packages/machines/control.ts'
import type { ApprovalAsk } from '../../packages/machines/link.ts'

type Resume = { id: string; version: number }
/** The local supervised Instance has an instance process. A remote one has only its origin. */
export type FolderTarget = { win: BrowserWindow; origin: string; instance?: ChildProcess }
type Runner = { script: string; execPath: string; env: NodeJS.ProcessEnv }
const unavailable = { error: 'Reopen the paired local Instance on this Mac and try again.' }
const unreachable = {
  error: 'Couldn’t reach this Instance. Check the network on this Mac and try again.',
}
const unreadable = { error: 'Couldn’t open this folder. Check Mac permissions and try again.' }
// One process per folder shared with a remote Instance, until Rinkie quits.
const links = new Map<string, ChildProcess>()
// Mac control for each link. Every capability starts off and ends with the link.
type Control = { origin: string; name: string; enabled: Set<Capability> }
const controls = new Map<string, Control>()
let changed = () => {}
/** The desktop menu rebuilds when links or their switches change. */
export function onLinksChanged(callback: () => void) {
  changed = callback
}
export function controlLinks() {
  return [...controls].map(([id, c]) => ({
    id,
    label: c.name + ' — ' + new URL(c.origin).host,
    enabled: [...c.enabled],
  }))
}
export function setControl(id: string, capability: Capability, on: boolean) {
  const entry = controls.get(id)
  const child = links.get(id)
  if (!entry || !child?.connected) return
  if (on) entry.enabled.add(capability)
  else entry.enabled.delete(capability)
  child.send({ type: 'control', enabled: [...entry.enabled] })
  changed()
}

// One question at a time. Deny is the default, so a stray Return refuses.
let asking = Promise.resolve()
function ask(
  child: ChildProcess,
  host: string,
  request: ApprovalAsk,
  cancels: Map<number, AbortController>,
) {
  const stop = new AbortController()
  cancels.set(request.id, stop)
  asking = asking.then(async () => {
    let allowed = false
    try {
      if (!stop.signal.aborted) {
        app.dock?.bounce('critical')
        app.focus({ steal: true })
        const { response } = await dialog.showMessageBox({
          type: 'warning',
          message: request.message,
          detail: 'From the Instance at ' + host + '.\n\n' + request.detail,
          buttons: ['Deny', 'Allow once'],
          defaultId: 0,
          cancelId: 0,
          signal: stop.signal,
        })
        allowed = response === 1 && !stop.signal.aborted
      }
    } catch {
      allowed = false
    }
    cancels.delete(request.id)
    if (child.connected) child.send({ type: 'approval', id: request.id, allowed })
  })
}
function watchControl(id: string, child: ChildProcess, origin: string, name: string) {
  const host = new URL(origin).host
  const cancels = new Map<number, AbortController>()
  controls.set(id, { origin, name, enabled: new Set() })
  child.on('message', (m: ApprovalAsk | { type: 'approval-cancel'; id: number }) => {
    if (m?.type === 'approve' && Number.isSafeInteger(m.id)) ask(child, host, m, cancels)
    else if (m?.type === 'approval-cancel') cancels.get(m.id)?.abort()
  })
  child.once('exit', () => {
    for (const stop of cancels.values()) stop.abort()
    if (links.get(id) === child || !links.has(id)) controls.delete(id)
    changed()
  })
  changed()
}

function share(instance: ChildProcess, device: string, folder: string, resume?: Resume) {
  const request = randomUUID()
  return new Promise<FolderResult>((resolve) => {
    function done(result: FolderResult) {
      instance.off('message', reply)
      instance.off('disconnect', lost)
      resolve(result)
    }
    function lost() {
      done(unavailable)
    }
    function reply(message: { type?: string; request?: string; response: FolderResult }) {
      if (message?.type === 'desktop:folder' && message.request === request) done(message.response)
    }
    instance.on('message', reply)
    instance.once('disconnect', lost)
    instance.send({ type: 'desktop:folder', request, device, folder, resume }, (error) => {
      if (error) lost()
    })
  })
}

type Selected = { path: string; name: string; root: string; token: string }
function select(child: ChildProcess, folder: string) {
  return new Promise<Selected | undefined>((resolve) => {
    const reply = (m: { type?: string } & Partial<Selected>) => {
      if (m?.type !== 'selected' && m?.type !== 'failed') return
      child.off('message', reply)
      child.off('exit', lost)
      resolve(m.type === 'selected' ? (m as Selected) : undefined)
    }
    const lost = () => resolve(undefined)
    child.on('message', reply)
    child.once('exit', lost)
    child.send({ type: 'select', folder })
  })
}

// The Mac dials out to the Instance it already uses. The page never sees the
// folder path, the bridge token or the link credential.
async function link(
  runner: Runner,
  origin: string,
  session: Session,
  folder: string,
  resume?: Resume,
): Promise<FolderResult> {
  const child = fork(runner.script, [], {
    execPath: runner.execPath,
    execArgv: [],
    env: runner.env,
    stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
  })
  child.on('error', () => {})
  let id: string | undefined
  try {
    const selected = await select(child, folder)
    if (!selected) return unreadable
    const { path, name, root, token } = selected
    let response: Response
    try {
      response = await session.fetch(origin + '/api/machines/link', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ path, name, root, token, resume }),
        credentials: 'include',
        redirect: 'error',
        cache: 'no-store',
      })
    } catch {
      return unreachable
    }
    const body = await response.json().catch(() => ({}))
    if (!response.ok || typeof body.id !== 'string' || typeof body.secret !== 'string')
      return { error: typeof body.error === 'string' ? body.error : unreachable.error }
    id = body.id as string
    links.get(id)?.kill()
    links.set(id, child)
    child.once('exit', () => {
      if (links.get(id!) === child) links.delete(id!)
    })
    watchControl(id, child, origin, name)
    child.send({ type: 'connect', origin, id, secret: body.secret }, () => {})
    return { id }
  } finally {
    if (!id) child.kill()
  }
}

/** Tell every Instance that sharing stops because Rinkie is quitting. */
export function quitLinks() {
  if (!links.size) return
  return Promise.all(
    [...links.values()].map(
      (child) =>
        new Promise<void>((resolve) => {
          if (child.exitCode !== null || child.signalCode) return resolve()
          child.once('exit', () => resolve())
          if (child.connected) child.send({ type: 'quit' })
          else child.kill()
        }),
    ),
  )
}

export function folderPicker(
  runner: Runner,
  target: (e: IpcMainInvokeEvent) => FolderTarget | undefined,
) {
  let picking = false
  ipcMain.handle('desktop:folder', async (event, device, input): Promise<FolderResult> => {
    const chosen = target(event)
    const sender = event.sender
    if (!chosen || picking || !sender.isFocused() || typeof device !== 'string') return unavailable
    if (
      input !== undefined &&
      (typeof input?.id !== 'string' || !Number.isSafeInteger(input.version))
    )
      return unavailable
    // Never accept a path, a default directory or a label from the renderer.
    const resume = input && { id: input.id, version: input.version }
    const { origin, instance, win } = chosen
    const controller = new AbortController()
    const cancel = () => controller.abort()
    const current = () => {
      const now = !controller.signal.aborted && target(event)
      return !!now && now.win === win && now.origin === origin && now.instance === instance
    }
    async function state() {
      const response = await sender.session.fetch(origin + '/api/state', {
        credentials: 'include',
        redirect: 'error',
        cache: 'no-store',
        signal: controller.signal,
      })
      const snapshot: InstanceState = await response.json()
      if (!response.ok || !current() || snapshot.device !== device) throw new Error()
      return snapshot
    }
    picking = true
    sender.once('did-start-navigation', cancel)
    sender.once('destroyed', cancel)
    try {
      const snapshot = await state()
      let message = instance
        ? 'Share a folder with your local Instance. No Rink has access until you grant it in Connections.'
        : 'Share a folder with the Instance at ' +
          new URL(origin).host +
          '. No Rink has access until you grant it in Connections.'
      if (resume) {
        const machine = snapshot.machines.find((m) => m.id === resume.id)
        const folder = machine?.folder
        if (
          !folder ||
          (folder.active && folder.online !== false) ||
          machine.version !== resume.version
        )
          return {
            error: 'This link changed. Review the latest access in Connections and try again.',
          }
        if (folder.mine === false)
          return { error: 'Choose this folder again on the Mac that shared it.' }
        const grants = snapshot.rinks
          .filter((r) => machine.grants[r.id])
          .map(
            (r) =>
              rinkName(r, snapshot.rinks) +
              (machine.grants[r.id] === 'write' ? ' (read and write)' : ' (read only)'),
          )
        message =
          'Choose “' +
          machine.name +
          '” again' +
          (instance ? '. ' : ' to share it with ' + new URL(origin).host + '. ') +
          (grants.length
            ? 'Access will resume for ' + grants.join(', ') + '.'
            : 'No Rink has access.')
      }
      if (!sender.isFocused()) return unavailable
      const result = await dialog.showOpenDialog(win, {
        message,
        buttonLabel: 'Share until you quit Rinkie',
        properties: ['openDirectory', 'noResolveAliases'],
      })
      if (result.canceled || !result.filePaths[0] || !current()) return 'cancelled'
      await state()
      if (instance) return await share(instance, device, result.filePaths[0], resume)
      return await link(runner, origin, sender.session, result.filePaths[0], resume)
    } catch {
      return instance ? unavailable : unreachable
    } finally {
      sender.off('did-start-navigation', cancel)
      sender.off('destroyed', cancel)
      picking = false
    }
  })
}
