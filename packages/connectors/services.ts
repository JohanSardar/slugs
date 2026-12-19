import { ConnectorError } from './http.ts'
import type { Capability } from './index.ts'
import type { OAuthProvider } from './oauth.ts'

// A permission can enable several actions. Keep Graph's shared permissions
// separate from the locations the owner chose to use in Rinkie.
const mailRead = ['gmail.readonly', 'gmail.modify', 'https://mail.google.com/']
const calendarWrite = ['calendar', 'calendar.events', 'calendar.events.owned']
const driveWrite = ['drive', 'drive.file']
const driveRead = [...driveWrite, 'drive.readonly']
const filesWrite = ['Files.ReadWrite.All', 'Sites.ReadWrite.All']
const filesRead = [...filesWrite, 'Files.Read.All', 'Sites.Read.All']
const graphActions = (read: string[], write: string[]) => ({
  graph_drives: read,
  graph_browse: read,
  graph_download: read,
  graph_upload: write,
})

type Permissions = Record<string, Record<string, string[]>>
const permissions: Record<OAuthProvider, Permissions> = {
  google: {
    gmail: {
      gmail_search: mailRead,
      gmail_get: mailRead,
      gmail_attachment: mailRead,
      gmail_send: ['gmail.send', 'gmail.compose', 'gmail.modify', 'https://mail.google.com/'],
    },
    'google-calendar': {
      calendar_list: [
        ...calendarWrite,
        'calendar.readonly',
        'calendar.events.readonly',
        'calendar.events.owned.readonly',
      ],
      calendar_create: calendarWrite,
    },
    'google-drive': {
      drive_search: [...driveRead, 'drive.metadata', 'drive.metadata.readonly'],
      drive_download: driveRead,
      drive_upload: driveWrite,
    },
  },
  microsoft: {
    onedrive: graphActions(
      ['Files.Read.All', 'Files.ReadWrite.All', 'Files.Read', 'Files.ReadWrite'],
      ['Files.ReadWrite.All', 'Files.ReadWrite'],
    ),
    sharepoint: {
      ...graphActions(filesRead, filesWrite),
      graph_sites: ['Sites.Read.All', 'Sites.ReadWrite.All'],
    },
  },
  slack: {
    slack: {
      slack_channels: ['channels:read'],
      slack_history: ['channels:history'],
      slack_post: ['chat:write'],
    },
  },
  // GitHub App permissions belong to the installation, outside OAuth scopes.
  github: { github: {} },
}

function key(provider: OAuthProvider, scope: string) {
  if (provider === 'google') {
    const prefix = 'https://www.googleapis.com/auth/'
    if (scope.startsWith(prefix)) return scope.slice(prefix.length)
    if (!['openid', 'email', 'profile', 'https://mail.google.com/'].includes(scope)) return ''
  }
  if (provider === 'microsoft') return scope.replace(/^https:\/\/graph\.microsoft\.com\//i, '')
  return scope
}

// Some providers include previous grants in the token. Those do not extend
// the operations configured for this sign-in. RFC 6749 allows omission when
// the grant is identical to the request.
export function effectiveScopes(provider: OAuthProvider, requested: string[], granted?: string[]) {
  if (!granted) return requested
  const names = new Set(granted.map((scope) => key(provider, scope)))
  return requested.filter((scope) => names.has(key(provider, scope)))
}

export function available(provider: OAuthProvider, scopes: string[]) {
  const keys = scopes.map((s) => key(provider, s))
  return Object.entries(permissions[provider])
    .filter(
      ([, actions]) =>
        provider === 'github' ||
        Object.values(actions).some((list) => list.some((s) => keys.includes(s))),
    )
    .map(([id]) => id)
}

export function selection(provider: OAuthProvider, configured: string[], requested?: string[]) {
  const enabled = available(provider, configured)
  const services = requested ? [...new Set(requested)] : enabled
  if (!services.length || services.some((id) => !enabled.includes(id)))
    throw new ConnectorError(
      'Sign-in is not configured for the selected apps on this Instance.',
      400,
    )
  if (provider === 'github' || provider === 'slack') return { services, scopes: configured }
  const allowed = new Set(services.flatMap((id) => Object.values(permissions[provider][id]).flat()))
  const shared =
    provider === 'google'
      ? ['openid', 'profile', 'email', 'userinfo.email', 'userinfo.profile']
      : ['openid', 'profile', 'email', 'offline_access', 'User.Read']
  const scopes = configured.filter((scope) => {
    const name = key(provider, scope)
    return (
      shared.includes(name) ||
      allowed.has(name) ||
      (provider === 'google' && services.includes('gmail') && name === 'gmail.metadata')
    )
  })
  return { services, scopes }
}

export function authorizedActions(
  provider: OAuthProvider,
  actions: Capability[],
  services: string[],
  scopes: string[],
) {
  const granted = new Set(scopes.map((s) => key(provider, s)))
  const permitted = (name: string) =>
    services.filter(
      (id) =>
        provider === 'github' || permissions[provider][id]?.[name]?.some((s) => granted.has(s)),
    )
  return actions
    .filter((a) => permitted(a.name).length)
    .map((action) => ({
      ...action,
      services: permitted(action.name),
    }))
}
