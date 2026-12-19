import type { Decision } from './index.ts'

type Question = Pick<
  Decision,
  'id' | 'created' | 'resolved' | 'answerSource' | 'question' | 'answer'
>
export type Exchange<D extends Question = Decision> = { decision: D; owner: boolean; at: string }

// A chat answer already has a message. Only a form answer needs its own row.
// Respect the message sequence even for concurrent sends with tied clocks.
export function journal<M extends { created: string }, D extends Question>(
  messages: M[],
  questions: D[],
) {
  if (!questions.length) return messages
  const extra: Exchange<D>[] = []
  for (const decision of questions) {
    extra.push({ decision, owner: false, at: decision.created })
    if (decision.answerSource === 'control' && decision.resolved)
      extra.push({ decision, owner: true, at: decision.resolved })
  }
  extra.sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime())
  const rows: (M | Exchange<D>)[] = []
  let next = 0
  for (const message of messages) {
    while (next < extra.length && new Date(extra[next].at) < new Date(message.created))
      rows.push(extra[next++])
    rows.push(message)
  }
  return rows.concat(extra.slice(next))
}
