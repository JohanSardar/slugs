// Keep explicit deep links independent of the last place visited in this window.
const visited = new Map<string, string>()

export function profileDetail(device: string, slug: string) {
  return visited.get(device + '/' + slug) ?? slug + '/activity'
}

export function rememberProfile(device: string, slug: string, detail: string) {
  visited.set(device + '/' + slug, detail)
}
