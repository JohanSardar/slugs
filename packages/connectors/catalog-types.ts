export const categories = {
  analytics: 'Analytics',
  finance: 'Finance',
  commerce: 'Commerce',
  productivity: 'Productivity',
  sales: 'Sales',
  marketing: 'Marketing',
  communication: 'Communication',
  operations: 'Operations',
  // Grok Bot marketplace categories, kept with the marketplace's own names.
  design: 'Design',
  developer: 'Developer tools',
  devops: 'DevOps',
  infrastructure: 'Infrastructure',
  databases: 'Databases',
  observability: 'Observability',
  security: 'Security',
  research: 'Research',
  agents: 'Agent orchestration',
  frameworks: 'Languages and frameworks',
  lifestyle: 'Travel and lifestyle',
} as const

// An OAuth client Slugs ships for a server without registration. One without a
// secret signs in with the device flow from any address. An installed-app client
// carries a secret the provider documents as not confidential and accepts only
// loopback callbacks, so it signs in from an Instance opened on this computer.
// A relayed client's secret is confidential: Slugs' relay (relay.ts) receives its
// callback and adds the secret to requests for its token endpoint.
export type ShippedClient = {
  id: string
  // Extra authorization request parameters the provider needs, such as for a refresh token.
  authorize?: Record<string, string>
} & (
  | { secret?: string; relay?: never }
  | { relay: { token: string; auth: 'client_secret_basic' | 'client_secret_post' } }
)

// A listed app is the vendor's remote MCP server. `auth` records what the server
// offered when the list was checked: oauth signs in with dynamic or
// metadata-document registration, or with `client`, and none answered without a
// credential. The Instance discovers sign-in again on every connect.
export type CatalogEntry = {
  id: string
  name: string
  category: keyof typeof categories
  description: string
  url: string
  auth: 'oauth' | 'none'
  client?: ShippedClient
  // The scopes the server's tools need, for a server whose metadata lists every scope it
  // accepts. Without it, sign-in asks for the server's scopes_supported.
  scopes?: string[]
}

// Keep the gallery and a Slug's catalog search in agreement.
export function catalogSearch(query: string) {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
  return (entry: CatalogEntry) => {
    const text = [entry.id, entry.name, categories[entry.category], entry.description]
      .join(' ')
      .toLowerCase()
    return terms.every((term) => text.includes(term))
  }
}
