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

// An installed-app OAuth client Rinkie ships for a server without registration.
// Its secret is one the provider documents as not confidential. It accepts only
// loopback callbacks, so it signs in from an Instance opened on this computer.
export type ShippedClient = {
  id: string
  secret?: string
  // Extra authorization request parameters the provider needs, such as for a refresh token.
  authorize?: Record<string, string>
}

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
}

// Keep the gallery and a Rink's catalog search in agreement.
export function catalogSearch(query: string) {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
  return (entry: CatalogEntry) => {
    const text = [entry.id, entry.name, categories[entry.category], entry.description]
      .join(' ')
      .toLowerCase()
    return terms.every((term) => text.includes(term))
  }
}
