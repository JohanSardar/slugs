import './rich.css'
import type { Card } from '../../../packages/contracts/index.ts'
import { AudioCard } from './audio.tsx'
import { Booking } from './booking.tsx'
import { Chart, Choice, Compare } from './cards.tsx'
import { Draft } from './draft.tsx'
import { Estimate } from './estimate.tsx'
import { Html } from './html.tsx'
import { Explore, Story } from './story.tsx'

export { AudioPlayer } from './audio.tsx'
export { InlineHtml } from './html.tsx'
export { Markdown, summaryText, type RenderText } from './markdown.tsx'

export type RichProps = {
  card: Card
  /** For a choice: the index of the option already chosen, if any. */
  selected?: number
  /** Sends the chosen option as the person's reply. */
  onChoose: (text: string, index: number) => Promise<boolean>
  /** Adds an item from the card to the draft as a reference. */
  onReference: (text: string, label: string) => void
}

/** The interactive content of one card in a reply. The message around it belongs to chat. */
export function Rich({ card, selected, onChoose, onReference }: RichProps) {
  switch (card.type) {
    case 'compare':
      return <Compare card={card} onReference={onReference} />
    case 'chart':
      return <Chart card={card} onReference={onReference} />
    case 'choice':
      return <Choice card={card} selected={selected} onChoose={onChoose} />
    case 'story':
      return <Story card={card} onReference={onReference} />
    case 'explore':
      return <Explore card={card} onReference={onReference} />
    case 'estimate':
      return <Estimate card={card} onReference={onReference} />
    case 'html':
      return <Html card={card} />
    case 'audio':
      return <AudioCard card={card} />
    case 'draft':
      return <Draft card={card} />
    case 'booking':
      return <Booking card={card} />
    default: {
      // A newer Instance may send a card this client does not know yet.
      const title = (card as { title?: unknown }).title
      return typeof title === 'string' ? (
        <section className="rk-rich" data-type="unknown">
          <h3 className="rk-rich-title">{title}</h3>
          <p className="rk-rich-empty">This result needs a newer version of Rinkie.</p>
        </section>
      ) : null
    }
  }
}
