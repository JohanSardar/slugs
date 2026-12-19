import type { Ref } from './index.ts'

/** A place, step or item in a story or exploration. Images are Library file versions. */
export type Stop = {
  name: string
  when?: string
  detail?: string
  image?: Ref
  url?: string
}

/** One priced line of an estimate: `count` units at `rate` each. */
export type Line = { name: string; count: number; rate: number; image?: Ref }

/** Where a trip or stay starts or ends. */
export type Place = { time: string; place?: string; day?: string }

/** One flight, train, stay or reservation. */
export type Trip = {
  name: string
  detail?: string
  from: Place
  to?: Place
  /** Short facts such as "2h 12m" and "Nonstop". */
  facts?: string[]
  price?: string
  /** Labeled details, such as a seat or terminal. */
  more?: { label: string; value: string }[]
}

export type Card =
  | { type: 'compare'; title: string; columns: string[]; rows: string[][] }
  | { type: 'chart'; title: string; values: { label: string; value: number }[]; unit?: string }
  | { type: 'choice'; title: string; options: string[] }
  | {
      type: 'story'
      title: string
      body?: string
      image?: Ref
      subtitle?: string
      stops?: Stop[]
    }
  | {
      type: 'explore'
      title: string
      items: { name: string; detail: string; url?: string; image?: Ref; when?: string }[]
    }
  | {
      type: 'estimate'
      title: string
      currency: string
      /** Column names for the count and the rate, such as "Nights" and "Per night". */
      count: string
      rate: string
      items: Line[]
      /** An amount people can change, such as rooms or travelers. Every line is multiplied by it. */
      quantity?: { one: string; other: string; value?: number }
      note?: string
    }
  /** A complete page that runs in an isolated frame without network access. */
  | { type: 'html'; title: string; html: string }
  | { type: 'audio'; title: string; audio: Ref; transcript?: string }
  | {
      type: 'draft'
      /** The subject, or what the message is about. */
      title: string
      to: string[]
      cc?: string[]
      body: string
      attachments?: Ref[]
    }
  | {
      type: 'booking'
      title: string
      subtitle?: string
      /** Options can be chosen. An itinerary is already arranged. */
      mode: 'options' | 'itinerary'
      trips: Trip[]
      /** A confirmation code. */
      reference?: string
      total?: string
    }

/** Every Library file version a card shows. */
export function cardRefs(card: Card): Ref[] {
  switch (card.type) {
    case 'story':
      return [card.image, ...(card.stops ?? []).map((s) => s.image)].filter((r) => r !== undefined)
    case 'explore':
      return card.items.map((i) => i.image).filter((r) => r !== undefined)
    case 'estimate':
      return card.items.map((i) => i.image).filter((r) => r !== undefined)
    case 'audio':
      return [card.audio]
    case 'draft':
      return card.attachments ?? []
    default:
      return []
  }
}

/** The same card with each Library reference passed through `map`. */
export function mapCardRefs(card: Card, map: (ref: Ref) => Ref): Card {
  const at = <T extends { image?: Ref }>(x: T): T => (x.image ? { ...x, image: map(x.image) } : x)
  switch (card.type) {
    case 'story':
      return { ...at(card), ...(card.stops && { stops: card.stops.map(at) }) }
    case 'explore':
      return { ...card, items: card.items.map(at) }
    case 'estimate':
      return { ...card, items: card.items.map(at) }
    case 'audio':
      return { ...card, audio: map(card.audio) }
    case 'draft':
      return { ...card, ...(card.attachments && { attachments: card.attachments.map(map) }) }
    default:
      return card
  }
}
