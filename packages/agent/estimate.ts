import { getSystemMessageText, type Message } from '@earendil-works/pi-ai'
import {
  estimateMessageTokens as baseMessage,
  estimateTextTokens as baseText,
} from '@earendil-works/pi-ai/utils/estimate'
import { countTokens } from 'gpt-tokenizer/encoding/o200k_base'
export { calculateContextTokens } from '@earendil-works/pi-ai/utils/estimate'

// Use a local BPE count for dense data. Keep Pi's existing prose estimate,
// image allowance and tool overhead. Pasted special-token strings are data.
const options = { disallowedSpecial: new Set<string>() }
export function estimateTextTokens(text: string) {
  return Math.max(baseText(text), countTokens(text, options))
}
function extra(text: string) {
  return estimateTextTokens(text) - baseText(text)
}
export function estimateMessageTokens(message: Message) {
  const base = baseMessage(message)
  if (message.role === 'system') return base + extra(getSystemMessageText(message))
  if (typeof message.content === 'string') return base + extra(message.content)
  let total = base
  for (const block of message.content) {
    if (block.type === 'text') total += extra(block.text)
    else if (block.type === 'thinking') total += extra(block.thinking)
    else if (block.type === 'toolCall') total += extra(JSON.stringify(block.arguments))
  }
  return total
}
