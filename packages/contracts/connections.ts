import type { ChatSetup, Connection } from './index.ts'

// A grouped account may have different permissions for each app.
export function offersSetupAction(
  account: Pick<Connection, 'kind' | 'capabilities'>,
  setup: ChatSetup,
) {
  return account.capabilities.some((action) => {
    if (setup.kind === 'app' && account.kind !== 'mcp' && !action.services?.includes(setup.id))
      return false
    return setup.write ? !action.readOnly : action.readOnly
  })
}

export function hasSetupAccess(
  account: Pick<Connection, 'kind' | 'grants' | 'capabilities' | 'error'>,
  rink: string,
  setup: ChatSetup,
) {
  const grant = account.grants[rink]
  return (
    !account.error &&
    !!grant &&
    (!setup.write || grant === 'write') &&
    offersSetupAction(account, setup)
  )
}
