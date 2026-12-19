import { contextBridge, ipcRenderer } from 'electron'
import type { DesktopAlerts, DesktopBridge, NoticeTarget } from '../web/desktop.ts'

// No Node, IPC primitives, files or session tokens are available to a page.
if (process.isMainFrame) {
  const launch = location.protocol === 'file:'
  const child: DesktopBridge = {
    platform: process.platform,
    localInstance: process.argv.includes('--rinkie-local-instance'),
    onVideoSaved(callback) {
      const saved = (_event: unknown, url: string) => callback(url)
      ipcRenderer.on('desktop:video-saved', saved)
      return () => {
        ipcRenderer.off('desktop:video-saved', saved)
      }
    },
    switchInstance: () => ipcRenderer.send('desktop:switch'),
    ...(launch
      ? {
          setup: () => ipcRenderer.invoke('desktop:setup'),
          connect: (address: string, pi: boolean) =>
            ipcRenderer.invoke('desktop:connect', address, pi),
          launcherAccount: {
            state: () => ipcRenderer.invoke('account:state'),
            sendCode: (email) => ipcRenderer.invoke('account:send', email),
            verify: (email, code) => ipcRenderer.invoke('account:verify', email, code),
            provider: (kind) => ipcRenderer.invoke('account:provider', kind),
            signOut: () => ipcRenderer.invoke('account:sign-out'),
            open: (id) => ipcRenderer.invoke('account:open', id),
          },
        }
      : process.argv.includes('--rinkie-window')
        ? { account: { claim: () => ipcRenderer.invoke('account:claim') } }
        : {}),
  }
  if (!launch && process.platform === 'darwin') {
    // A notification can open a window before its workspace has finished loading.
    const pending: NoticeTarget[] = []
    let open: Parameters<DesktopAlerts['onOpen']>[0] | undefined
    ipcRenderer.on('alerts:open', (_, target: NoticeTarget) => {
      if (open) open(target)
      else pending.push(target)
    })
    function gesture() {
      if (!navigator.userActivation.isActive || !document.hasFocus())
        throw Error('Choose this setting in the active window.')
    }
    if (process.argv.includes('--rinkie-window')) {
      // A recent activation can outlive the gesture. Require a live, trusted click
      // (including a keyboard press on a button) and consume it only once.
      let click: MouseEvent | undefined
      window.addEventListener(
        'click',
        (event) => {
          const button = event.target instanceof Element && event.target.closest('button')
          click =
            event.isTrusted && button && button.querySelector('[data-region-picker]')
              ? event
              : undefined
        },
        true,
      )
      child.selectRegion = async (device) => {
        gesture()
        if (!click?.eventPhase) throw Error('Choose Point and Chat in this window.')
        click = undefined
        return ipcRenderer.invoke('desktop:region', device)
      }
    }
    child.alerts = {
      read: (device) => ipcRenderer.invoke('alerts:read', device),
      save: (device, revision, options) => {
        gesture()
        return ipcRenderer.invoke('alerts:save', device, revision, options)
      },
      cancel: () => ipcRenderer.send('alerts:cancel'),
      settings: async () => {
        gesture()
        return ipcRenderer.invoke('alerts:settings')
      },
      onChange: (callback) => {
        const changed = () => callback()
        ipcRenderer.on('alerts:changed', changed)
        return () => {
          ipcRenderer.off('alerts:changed', changed)
        }
      },
      onOpen: (callback) => {
        open = callback
        for (const target of pending.splice(0)) callback(target)
        return () => {
          if (open === callback) open = undefined
        }
      },
    }
  }
  if (!launch && process.argv.includes('--rinkie-window') && process.platform === 'darwin') {
    let action: MouseEvent | undefined
    window.addEventListener(
      'click',
      (event) => {
        action =
          event.isTrusted &&
          event.target instanceof Element &&
          event.target.closest('button[data-share-folder]')
            ? event
            : undefined
      },
      true,
    )
    child.shareFolder = async (device, resume) => {
      if (!action?.eventPhase || !navigator.userActivation.isActive || !document.hasFocus())
        throw Error('Choose Share a folder in the active window.')
      action = undefined
      return ipcRenderer.invoke('desktop:folder', device, resume)
    }
  }
  if (launch)
    Object.assign(child, {
      updates: {
        check: (channel: string) => ipcRenderer.invoke('desktop:updates', 'check', channel),
        verify: (channel: string, sha256: string) =>
          ipcRenderer.invoke('desktop:updates', 'verify', channel, sha256),
        schedule: (channel: string, intervalMs: number) =>
          ipcRenderer.invoke('desktop:updates', 'schedule', channel, intervalMs),
        status: () => ipcRenderer.invoke('desktop:updates', 'status'),
        stop: () => ipcRenderer.invoke('desktop:updates', 'stop'),
      },
      // Instances that Bonjour finds on this network: a name and an HTTPS address.
      // Opening one still requires pairing. The start window can offer them.
      nearby: {
        list: () => ipcRenderer.invoke('desktop:nearby'),
        onChange(callback: (found: { name: string; origin: string }[]) => void) {
          const changed = (_event: unknown, found: { name: string; origin: string }[]) =>
            callback(found)
          ipcRenderer.on('desktop:nearby', changed)
          return () => {
            ipcRenderer.off('desktop:nearby', changed)
          }
        },
      },
    })
  contextBridge.exposeInMainWorld('rinkieDesktop', child)
  function follow(e: MouseEvent) {
    if (!e.isTrusted || e.defaultPrevented || !(e.target instanceof Element)) return
    const a = e.target.closest('a[href]')
    if (!(a instanceof HTMLAnchorElement) || a.origin === location.origin) return
    if (a.protocol === 'https:' || a.protocol === 'http:') {
      e.preventDefault()
      ipcRenderer.send('desktop:external', a.href)
    }
  }
  document.addEventListener('click', follow, true)
  document.addEventListener(
    'auxclick',
    (e) => {
      if (e.button === 1) follow(e)
    },
    true,
  )
}
