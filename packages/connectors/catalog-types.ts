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

// A listed app connects either through a native Rinkie service or the vendor's
// remote MCP server. `auth` records what the server offered when the list was
// checked: oauth signs in with dynamic or metadata-document registration,
// registered needs an OAuth app from the Instance operator, and none answered
// without a credential. The Instance discovers sign-in again on every connect.
export type CatalogEntry = {
  id: string
  name: string
  category: keyof typeof categories
  description: string
} & (
  | { service: 'google' | 'microsoft' | 'slack' | 'github'; url?: never; auth?: never }
  | { url: string; auth: 'oauth' | 'registered' | 'none'; service?: never }
)

// Keep the gallery and a Rink's catalog search in agreement.
export function catalogSearch(query: string) {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
  return (entry: CatalogEntry) => {
    const text = [
      entry.id,
      entry.name,
      entry.service,
      categories[entry.category],
      entry.description,
    ]
      .join(' ')
      .toLowerCase()
    return terms.every((term) => text.includes(term))
  }
}
