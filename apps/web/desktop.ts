export type LaunchState = {
  recent: string[]
  usePi: boolean
  piAvailable: boolean
  last?: string
  running: boolean
  error?: string
}
export type AlertOptions = {
  preview: boolean
  rinks: string[] | null
  quiet: { start: string; end: string } | null
}
export type AlertPermission =
  'ask' | 'allowed' | 'center' | 'banners' | 'lock' | 'muted' | 'denied' | 'unavailable'
export type AlertState = {
  enabled: boolean
  permission: AlertPermission
  options?: AlertOptions
  revision: string
  offline: boolean
  error?: string
}
export type NoticeTarget = { device: string; notice: string }
export type DesktopAlerts = {
  read(device: string): Promise<AlertState>
  save(device: string, revision: string, options: AlertOptions | null): Promise<AlertState>
  cancel(): void
  settings(): Promise<void>
  onChange(callback: () => void): () => void
  onOpen(callback: (target: NoticeTarget) => void): () => void
}
export type ScreenSelection = { png: string } | 'denied' | 'cancelled' | 'unavailable'
export type DesktopBridge = {
  alerts?: DesktopAlerts
  selectRegion?(device: string): Promise<ScreenSelection>
  platform: string
  localInstance: boolean
  onVideoSaved?(callback: (url: string) => void): () => void
  switchInstance: () => void
  setup?: () => Promise<LaunchState>
  connect?: (address: string, pi: boolean) => Promise<{ error?: string }>
  shareFolder?(device: string, resume?: { id: string; version: number }): Promise<FolderResult>
  // An Instance window asks the start window's Rinkie account to claim this Instance.
  account?: { claim(): Promise<{ error?: string }> }
  // The start window only.
  launcherAccount?: LauncherAccount
}
export type LauncherAccountState = {
  configured: boolean
  methods: ('apple' | 'google' | 'email')[]
  email?: string
  ended?: boolean
  error?: string
  instances?: {
    id: string
    name: string
    address: string | null
    status: 'online' | 'offline' | 'elsewhere'
  }[]
}
export type LauncherAccount = {
  state(): Promise<LauncherAccountState>
  sendCode(email: string): Promise<{ error?: string }>
  verify(email: string, code: string): Promise<{ error?: string }>
  provider(kind: 'apple' | 'google'): Promise<{ error?: string }>
  signOut(): Promise<void>
  open(id: string): Promise<{ error?: string }>
}
export type FolderResult = { id: string } | { error: string } | 'cancelled'
declare global {
  interface Window {
    rinkieDesktop?: DesktopBridge
  }
}
