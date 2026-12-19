import { randomUUID } from 'node:crypto'
import type { AssistantMessage, Message } from '@earendil-works/pi-ai'

// Receipts and transcript repair identify a tool call by its ID within a Run.
// Some OpenAI-compatible servers omit IDs or restart them in every response.
// Give those calls a fresh ID before the turn is saved or any call runs.
export function distinctCalls(turn: AssistantMessage, history: readonly Message[]) {
  const used = new Set<string>()
  for (const m of history)
    if (m.role === 'assistant') for (const c of m.content) if (c.type === 'toolCall') used.add(c.id)
  for (const c of turn.content) {
    if (c.type !== 'toolCall') continue
    if (!c.id || used.has(c.id)) c.id = 'call_' + randomUUID().replaceAll('-', '')
    used.add(c.id)
  }
}
