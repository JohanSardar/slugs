import type { categories } from './catalog-types.ts'

// Apps without one fixed MCP address. Each record says what the owner must
// supply and what the provider requires, as checked on the date given. These
// are not catalog listings: the catalog only lists addresses Rinkie can connect.
export type SetupEntry = {
  id: string
  name: string
  category: keyof typeof categories
  description: string
  /** How a connection is made from this Instance. */
  connect:
    | {
        kind: 'account-url'
        /** Where the owner finds their own MCP address. */
        where: string
        example: string
        /** The path every account's address ends with, when the provider fixes one. */
        path?: RegExp
        auth: 'oauth'
      }
    | { kind: 'unavailable'; reason: string }
  requirements: string[]
  /** Provider features Rinkie's MCP connection does not support, with the alternative. */
  unsupported: string[]
  docs: string[]
  checked: string
  evidence: string
}

export const setupEntries: SetupEntry[] = [
  {
    id: 'dbt',
    name: 'dbt',
    category: 'analytics',
    description: 'Query models, metrics, lineage and jobs in your dbt platform account.',
    connect: {
      kind: 'account-url',
      where:
        'dbt platform → Account settings → Access URLs → MCP Endpoint URL. Add it as a custom MCP server and sign in.',
      example: 'https://ACCOUNT_PREFIX.us1.dbt.com/api/ai/v1/mcp/',
      path: /^\/api\/ai\/v1\/mcp\/?$/,
      auth: 'oauth',
    },
    requirements: [
      'Sign-in (OAuth) works on Starter, Enterprise and Enterprise+ accounts.',
      "Use your account's own host, such as ACCOUNT_PREFIX.us1.dbt.com, ACCOUNT_PREFIX.eu1.dbt.com or your single-tenant address. The shared cloud.getdbt.com host refuses sign-in.",
      'Tools follow your dbt permissions. The Semantic Layer tools need read access to its configuration on the selected project.',
    ],
    unsupported: [
      'Token access needs the x-dbt-prod-environment-id header (and x-dbt-user-id and x-dbt-dev-environment-id for SQL tools). Rinkie sends only an Authorization header, so use sign-in instead.',
    ],
    docs: [
      'https://docs.getdbt.com/docs/dbt-ai/setup-remote-mcp',
      'https://docs.getdbt.com/docs/platform/about-platform/access-regions-ip-addresses',
    ],
    checked: '2026-12-14',
    evidence:
      'cloud.getdbt.com/api/ai/v1/mcp answers 401 with protected resource metadata. Its authorization server only accepts sign-in through an account URL. The docs list dynamic client registration and PKCE.',
  },
  {
    id: 'rippling',
    name: 'Rippling',
    category: 'operations',
    description: 'HR, payroll, devices and spend data from your Rippling company.',
    connect: {
      kind: 'account-url',
      where:
        'Rippling → MCP Gateway → copy the Remote MCP server URL. Add it as a custom MCP server and sign in.',
      example: 'https://mcp.rippling.com/mcp',
      auth: 'oauth',
    },
    requirements: [
      'A super admin, full admin or admin with Manage MCP Gateway permission must create an access assignment for you.',
      'Tools return no data without an active Rippling AI subscription or trial.',
      'Each user authorizes the connection when signing in.',
    ],
    unsupported: [
      "Sign-in from Rinkie fails: Cloudflare serves a bot challenge to server requests for Rippling's sign-in details (mcp.rippling.com/.well-known/oauth-protected-resource/mcp). The connection cannot be completed until Rippling allows them.",
    ],
    docs: [
      'https://developer.rippling.com/documentation/rippling-platform/rippling-mcp/setup',
      'https://developer.rippling.com/documentation/rippling-platform/rippling-mcp/overview',
    ],
    checked: '2026-12-14',
    evidence:
      'mcp.rippling.com/mcp answers 401 with a resource_metadata link. The metadata URL returns a Cloudflare challenge page instead of JSON.',
  },
  {
    id: 'quickbooks',
    name: 'QuickBooks',
    category: 'finance',
    description: 'Intuit QuickBooks Online accounting data.',
    connect: {
      kind: 'unavailable',
      reason:
        "Intuit publishes no remote MCP address for other apps. Its open-source server runs locally over stdio, and Connections adds remote MCP servers only. The hosted address third-party directories list refuses this Instance's requests.",
    },
    requirements: [
      'The local Intuit server needs your own Intuit Developer app: QUICKBOOKS_CLIENT_ID, QUICKBOOKS_CLIENT_SECRET, QUICKBOOKS_REFRESH_TOKEN, QUICKBOOKS_REALM_ID and QUICKBOOKS_ENVIRONMENT (sandbox or production).',
      'Production Intuit apps need a public HTTPS redirect address.',
    ],
    unsupported: ['Command (stdio) MCP servers. Connections adds remote MCP servers only.'],
    docs: ['https://github.com/intuit/quickbooks-online-mcp-server'],
    checked: '2026-12-14',
    evidence:
      'mcp.api.intuit.com/mcp and ai-inc.quickbooks.intuit.com/v1/mcp (listed by third-party directories) both answer 403 from the CDN with no MCP or sign-in metadata.',
  },
]

/** Check an owner-entered address for an account-specific app before signing in. */
export function setupAddress(entryId: string, address: string) {
  const entry = setupEntries.find((e) => e.id === entryId)
  if (!entry) throw new Error('Unknown app.')
  if (entry.connect.kind !== 'account-url') throw new Error(entry.connect.reason)
  let url: URL
  try {
    url = new URL(address.trim())
  } catch {
    throw new Error(`Enter the full address, such as ${entry.connect.example}`)
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.hash)
    throw new Error(`Use an https address, such as ${entry.connect.example}`)
  if (entry.connect.path && !entry.connect.path.test(url.pathname))
    throw new Error(`The address should end like ${new URL(entry.connect.example).pathname}`)
  return url.href
}
