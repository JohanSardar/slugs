import type { Chat } from './index.ts'

/** A link back to an ordinary conversation or topic stays with its original audience.
 * An explicit text copy is separate and carries no link, file or access grant. */
export function canLinkQuote(from: Chat, to: Chat) {
  if (from.id === to.id) return true
  if (from.temporary || to.temporary || from.kind === 'isolated' || to.kind === 'isolated')
    return false
  return (
    from.members.length === to.members.length &&
    from.members.every((member) => to.members.includes(member))
  )
}
