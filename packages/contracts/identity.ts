// Keep a Slug's chosen name intact. When names collide, the mark distinguishes
// them. Peers with the same mark use their creation order, never a database ID.
export const markNames = ['Face', 'Star', 'Waves', 'Flower', 'Cat']
type Identity = { id: string; name: string; mark: number }
export function slugName(slug: Identity, slugs: Identity[]) {
  const peers = slugs.filter((r) => r.name === slug.name)
  if (peers.length < 2) return slug.name
  const mark = slug.mark % markNames.length
  const matches = peers.filter((r) => r.mark % markNames.length === mark)
  const number = matches.length > 1 ? ' ' + (matches.findIndex((r) => r.id === slug.id) + 1) : ''
  return slug.name + ' · ' + markNames[mark] + number
}
