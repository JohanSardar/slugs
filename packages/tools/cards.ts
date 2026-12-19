import { z } from 'zod'
import type { Card } from '../contracts/index.ts'
const title = z.string().min(1)
export const ref = z.object({ file: z.string(), version: z.number().int().positive() })
const image = ref.describe(
  'A Library image the person can open: file and version exactly as find or read_file returned them.',
)
const url = z.url({ protocol: /^https?$/ })
const when = z.string().describe('A short date, time or order, such as "Apr 1 – 3".')
const place = z.object({
  time: title.describe('Local time, such as "9:47 PM".'),
  place: z.string().optional().describe('A short place, such as an airport code.'),
  day: z
    .string()
    .optional()
    .describe('When it differs from the date in the title, such as “+1” or “Sat, Dec 19”.'),
})
export const card = z
  .discriminatedUnion('type', [
    z.object({
      type: z.literal('compare'),
      title,
      columns: z.array(title).min(1),
      rows: z.array(z.array(z.string())),
    }),
    z.object({
      type: z.literal('chart'),
      title,
      values: z.array(z.object({ label: title, value: z.number() })).min(1),
      unit: z.string().optional(),
    }),
    z.object({ type: z.literal('choice'), title, options: z.array(title).min(1) }),
    z
      .object({
        type: z.literal('story'),
        title,
        body: z.string().optional().describe('Additional Markdown below the cover, if useful.'),
        image: image.optional().describe('Optional cover photo above the stops.'),
        subtitle: z.string().optional().describe('A short line under the title, such as dates.'),
        stops: z
          .array(
            z.object({
              name: title.describe('A short name, such as a place.'),
              when: when.optional(),
              detail: z.string().optional().describe('Markdown shown when the stop is selected.'),
              image: image.optional(),
              url: url.optional(),
            }),
          )
          .optional()
          .describe('Places or steps in order, for an itinerary, route or sequence.'),
      })
      .describe('An illustrated story or plan, optionally with ordered stops.'),
    z
      .object({
        type: z.literal('explore'),
        title,
        items: z.array(
          z.object({
            name: title,
            detail: z.string(),
            url: url.optional(),
            image: image.optional(),
            when: when.optional(),
          }),
        ),
      })
      .describe('Places or things to browse. With images, people page through them one at a time.'),
    z
      .object({
        type: z.literal('estimate'),
        title,
        currency: z.string().length(3).describe('ISO 4217 code, such as USD.'),
        count: title.describe('Column name for each line’s count, such as "Nights".'),
        rate: title.describe('Column name for the price per count, such as "Per night".'),
        items: z
          .array(
            z.object({
              name: title,
              count: z.number().nonnegative(),
              rate: z.number().nonnegative(),
              image: image.optional(),
            }),
          )
          .min(1),
        quantity: z
          .object({
            one: title.describe('Singular, such as "room".'),
            other: title.describe('Plural, such as "rooms".'),
            value: z.number().int().positive().optional(),
          })
          .optional()
          .describe('The only control, −/+ beside the total. Omit for a fixed estimate.'),
        note: z
          .string()
          .optional()
          .describe('Markdown about the assumptions, shown with the arithmetic.'),
      })
      .describe('Shows the total and arithmetic. Fixed count × fixed rate × optional quantity.'),
    z
      .object({
        type: z.literal('html'),
        title: title.describe('Shown above the page.'),
        html: z
          .string()
          .min(1)
          .describe(
            'Self-contained HTML with inline CSS and JavaScript. Canvas, SVG, Web Audio, Workers and downloads work. Network requests, remote files and saved storage do not. It is shown inside a card, on the card’s background, in the reader’s light or dark theme. Height follows the content. CSS variables: --gh-ink, --gh-muted, --gh-bg, --gh-surface, --gh-soft, --gh-line, --gh-edge, --gh-accent, --gh-on-accent, --gh-radius.',
          ),
      })
      .describe('An interactive page in the chat: a tool, dashboard, simulation or game.'),
    z
      .object({
        type: z.literal('audio'),
        title: title.describe('What it is, in words.'),
        audio: ref.describe('A Library audio file as find or read_file returned it.'),
        transcript: z.string().optional().describe('What is said, shown on request.'),
      })
      .describe('A recording or voice memo with a player.'),
    z
      .object({
        type: z.literal('draft'),
        title: title.describe('The subject, or what the message is about.'),
        to: z.array(title).min(1),
        cc: z.array(title).optional(),
        body: z.string().min(1).describe('The message as plain text.'),
        attachments: z.array(ref).optional().describe('Library files to send with it.'),
      })
      .describe(
        'An email or message to review. The reader can edit it. Send or Discard arrives as their reply. Showing it sends nothing.',
      ),
    z
      .object({
        type: z.literal('booking'),
        title: title.describe('Such as "Chicago → Newark".'),
        subtitle: z.string().optional().describe('Such as "Fri, Dec 18 · 1 adult · Economy".'),
        mode: z
          .enum(['options', 'itinerary'])
          .describe('options: the reader chooses one and it arrives as their reply.'),
        trips: z
          .array(
            z.object({
              name: title.describe('An airline, hotel or venue.'),
              detail: z.string().optional().describe('Such as a cabin, room or flight number.'),
              from: place.describe('Departure, check-in or start.'),
              to: place.optional().describe('Arrival, check-out or end.'),
              facts: z.array(title).optional().describe('Such as "2h 12m" and "Nonstop".'),
              price: z.string().optional(),
              more: z.array(z.object({ label: title, value: z.string() })).optional(),
            }),
          )
          .min(1),
        reference: z.string().optional().describe('A confirmation code.'),
        total: z.string().optional(),
      })
      .describe('Flights, trains, stays or reservations to choose from or keep.'),
  ])
  .refine(
    (p: Card) => p.type !== 'compare' || p.rows.every((row) => row.length === p.columns.length),
    'Each row needs one cell per column',
  )
