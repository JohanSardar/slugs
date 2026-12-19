// WhatsApp Business Platform (Cloud API). Outbound text through
// POST /{phone-number-id}/messages; inbound through the app's signed webhook.
import { call, hubSignature, same, secureUrl, setting } from './hooks.ts'

const api = () => process.env.WHATSAPP_API?.trim() || 'https://graph.facebook.com/v21.0'

export async function sendWhatsApp(
  phoneId: string,
  to: string,
  body: string,
  signal?: AbortSignal,
) {
  const token = setting('WHATSAPP_TOKEN', 'send WhatsApp messages from this Instance')
  const url = secureUrl(api() + '/' + encodeURIComponent(phoneId) + '/messages', 'WHATSAPP_API')
  const { json } = await call(
    'WhatsApp',
    url,
    {
      method: 'POST',
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to,
        type: 'text',
        text: { preview_url: false, body },
      }),
    },
    signal,
  )
  const id = (json as { messages?: { id?: string }[] }).messages?.[0]?.id
  return { id }
}

/** Meta's subscription check: echo hub.challenge when the verify token matches. */
export function verifySubscription(query: Record<string, string | undefined>) {
  const token = setting('WHATSAPP_VERIFY_TOKEN', 'verify the WhatsApp webhook')
  if (query['hub.mode'] !== 'subscribe' || !same(query['hub.verify_token'] ?? '', token))
    return null
  return query['hub.challenge'] ?? ''
}

export const verifyWhatsApp = (body: Buffer, signature: string | undefined) =>
  hubSignature(setting('WHATSAPP_APP_SECRET', 'verify WhatsApp webhooks'), body, signature)

export type Inbound = {
  phoneId: string
  display: string
  from: string
  name?: string
  id: string
  body: string
}

/** Text messages from a webhook delivery. Statuses and other types are skipped. */
export function parseWhatsApp(payload: unknown): Inbound[] {
  type Value = {
    metadata?: { phone_number_id?: string; display_phone_number?: string }
    contacts?: { wa_id?: string; profile?: { name?: string } }[]
    messages?: { from?: string; id?: string; type?: string; text?: { body?: string } }[]
  }
  const entries = (payload as { entry?: { changes?: { value?: Value }[] }[] }).entry ?? []
  return entries.flatMap((e) =>
    (e.changes ?? []).flatMap(({ value }) =>
      (value?.messages ?? []).flatMap((m) =>
        m.type === 'text' && m.from && m.id && m.text?.body && value?.metadata?.phone_number_id
          ? [
              {
                phoneId: value.metadata.phone_number_id,
                display: (value.metadata.display_phone_number ?? '').replace(/\D/g, ''),
                from: m.from,
                name: value.contacts?.find((c) => c.wa_id === m.from)?.profile?.name,
                id: m.id,
                body: m.text.body,
              },
            ]
          : [],
      ),
    ),
  )
}
