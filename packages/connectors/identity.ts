import { createHash } from 'node:crypto'
import { authenticationError, ConnectorError, send } from './http.ts'
import type { Connection } from './index.ts'

// Compare only stable IDs from the same issuer and identifier space. An MCP
// tools list, an account label and a provider's display name prove no identity.
function identity(authority: string, label: unknown, ...parts: unknown[]) {
  if (!parts.every((part) => typeof part === 'string' && part.length)) return null
  return {
    id: authority + ':' + createHash('sha256').update(JSON.stringify(parts)).digest('hex'),
    label: typeof label === 'string' && label.trim() ? label.trim() : null,
  }
}

export async function providerIdentity(
  { kind, token, services, scopes }: Connection,
  signal?: AbortSignal,
  previous?: string | null,
) {
  if (kind === 'mcp' || kind === 'webdav' || !token) return null
  async function read(url: string, method = 'GET') {
    const response = await send(new URL(url), token, { method, signal })
    if (!response.ok) {
      await response.body?.cancel()
      if (response.status === 401) throw authenticationError('The service', token)
      // Valid tokens with limited permissions may not expose the account.
      if (response.status === 403) return null
      throw Error()
    }
    return response.json()
  }
  try {
    if (kind === 'microsoft') {
      const user = await read('https://graph.microsoft.com/v1.0/me?$select=id,userPrincipalName')
      return identity('microsoft', user?.userPrincipalName, user?.id)
    }
    if (kind === 'github') {
      const user = await read('https://api.github.com/user')
      return Number.isSafeInteger(user?.id) ? identity('github', user.login, String(user.id)) : null
    }
    if (kind === 'slack') {
      const info = await read('https://slack.com/api/auth.test', 'POST')
      if (!info || info.error === 'missing_scope') return null
      if (info.ok !== true) {
        if (
          [
            'not_authed',
            'invalid_auth',
            'token_revoked',
            'token_expired',
            'account_inactive',
          ].includes(info.error)
        )
          throw authenticationError('Slack', token)
        throw Error()
      }
      return identity(
        'slack',
        [info.user, info.team].filter(Boolean).join(' · '),
        info.team_id,
        info.user_id,
      )
    }
    // No additional scopes. Prefer the identifier we can compare with the
    // original grant when both OpenID and Drive metadata are available.
    const subject = async () => {
      if (scopes && !scopes.includes('openid')) return null
      const user = await read('https://openidconnect.googleapis.com/v1/userinfo')
      return identity('google', user?.email_verified === true ? user.email : null, user?.sub)
    }
    const drive = async () => {
      if (services && !services.includes('google-drive')) return null
      const about = await read(
        'https://www.googleapis.com/drive/v3/about?fields=user(permissionId,emailAddress)',
      )
      return identity('drive', about?.user?.emailAddress, about?.user?.permissionId)
    }
    return previous?.startsWith('drive:')
      ? ((await drive()) ?? (await subject()))
      : ((await subject()) ?? (await drive()))
  } catch (error) {
    signal?.throwIfAborted()
    if (error instanceof ConnectorError) throw error
    throw new ConnectorError('Could not check the account with the service. Try again.', 503)
  }
}
