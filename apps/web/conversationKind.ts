import type { Chat } from '../../packages/contracts/index.ts'

// Older temporary branches can retain their parent’s ordinary chat kind.
export function conversationKind(chat: Chat): Chat['kind'] {
  return chat.temporary && (chat.kind === 'main' || chat.kind === 'chat') ? 'temporary' : chat.kind
}
