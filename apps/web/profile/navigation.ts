// Keep explicit deep links independent of the last place visited in this window.
const visited = new Map<string, string>()

export function profileDetail(device: string, rink: string) {
  return visited.get(device + '/' + rink) ?? rink + '/activity'
}

export function rememberProfile(device: string, rink: string, detail: string) {
  visited.set(device + '/' + rink, detail)
}
