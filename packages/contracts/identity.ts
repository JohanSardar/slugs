// Keep a Rink's chosen name intact. When names collide, the mark distinguishes
// them. Peers with the same mark use their creation order, never a database ID.
export const markNames = ['Face', 'Star', 'Waves', 'Flower', 'Cat']
type Identity = { id: string; name: string; mark: number }
export function rinkName(rink: Identity, rinks: Identity[]) {
  const peers = rinks.filter((r) => r.name === rink.name)
  if (peers.length < 2) return rink.name
  const mark = rink.mark % markNames.length
  const matches = peers.filter((r) => r.mark % markNames.length === mark)
  const number = matches.length > 1 ? ' ' + (matches.findIndex((r) => r.id === rink.id) + 1) : ''
  return rink.name + ' · ' + markNames[mark] + number
}
