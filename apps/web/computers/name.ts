import type { Computer, InstanceState } from '../../../packages/contracts/index.ts'
import { rinkName } from '../../../packages/contracts/identity.ts'

type Workspace = Pick<InstanceState, 'computers' | 'rinks'>

// Keep the distinguishing part visible when a narrow title bar clips the saved name.
export function computerSuffix(computer: Computer, state: Workspace) {
  const peers = state.computers.filter((c) => c.name === computer.name)
  if (peers.length < 2) return ''
  const owner = state.rinks.find((r) => r.id === computer.owner)
  if (!owner || peers.some((c) => c.id !== computer.id && c.owner === computer.owner))
    return ' · ' + (peers.findIndex((c) => c.id === computer.id) + 1)
  const identity = rinkName(owner, state.rinks)
  return computer.name === owner.name + '’s Computer' && identity !== owner.name
    ? identity.slice(owner.name.length)
    : ' · ' + identity
}

export function computerName(computer: Computer, state: Workspace) {
  return computer.name + computerSuffix(computer, state)
}
