import type { ChatSetup, Connection } from './index.ts'

export function offersSetupAction(account: Pick<Connection, 'capabilities'>, setup: ChatSetup) {
  return account.capabilities.some((action) => (setup.write ? !action.readOnly : action.readOnly))
}

export function hasSetupAccess(
  account: Pick<Connection, 'grants' | 'capabilities' | 'error'>,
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

/** The server's title for a tool, else its name as words without the app's prefix. */
export function actionName(action: { name: string; title?: string }, app = '') {
  if (action.title) return action.title
  const words = action.name
    .replace(/[-_.]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .trim()
  const prefix = app.replace(/[-_.]+/g, ' ').toLowerCase() + ' '
  const rest = words.toLowerCase().startsWith(prefix) ? words.slice(prefix.length) : words
  return rest.charAt(0).toUpperCase() + rest.slice(1)
}
