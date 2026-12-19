import type { Card, Part } from '../../../packages/contracts/index.ts'
import { describe, submitMessage, useApp } from '../client.ts'

/**
 * Answers a card as the person's reply to the message that holds it. The Rink reads
 * the reply and acts under its usual permissions. Nothing is sent or booked here.
 */
export function useRespond(card: Card) {
  const { state, refresh, toast } = useApp()
  const message = state.messages.find((m) => m.parts.includes(card as Part))
  const chat = state.chats.find((c) => c.id === message?.chat)
  const rink = state.rinks.find((r) => r.id === message?.rink)
  return {
    /** False while the reply that holds this card is still being written. */
    ready: !!message,
    rink: rink?.name ?? 'Rink',
    /** The latest reply to this card's message that `test` accepts. */
    answered: (test: (body: string) => boolean) =>
      message &&
      state.messages.findLast((m) => m.reply === message.id && m.role === 'user' && test(m.body))
        ?.body,
    respond: async (body: string) => {
      if (!message) return false
      try {
        await submitMessage({
          id: crypto.randomUUID(),
          chat: message.chat,
          reply: message.id,
          body,
          targets:
            message.rink && chat?.members.includes(message.rink) ? [message.rink] : undefined,
        })
        await refresh()
        return true
      } catch (cause) {
        toast(describe(cause))
        return false
      }
    },
  }
}
