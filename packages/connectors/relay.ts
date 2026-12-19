// Rinkie's sign-in relay at rinkie.vercel.app, deployed from this package (api/
// and public/). It receives the provider's redirect for clients that need a
// confidential secret and adds that secret to their token requests.
export const relayCallback = 'https://rinkie.vercel.app/api/callback'
export const relayToken = 'https://rinkie.vercel.app/api/token'

// The relay keeps nothing, so state carries the origin of the Instance that started sign-in.
export const relayState = (origin: string, nonce: string) =>
  Buffer.from(origin).toString('base64url') + '.' + nonce

// The origin to return a code to: Rinkie on this computer, or an HTTPS address.
export function relayReturn(state: string | null) {
  const [encoded, nonce, extra] = state?.split('.') ?? []
  if (!encoded || !nonce || extra !== undefined) return
  const url = URL.parse(Buffer.from(encoded, 'base64url').toString())
  if (!url || url.href !== url.origin + '/') return
  if (url.protocol === 'https:') return { origin: url.origin, loopback: false }
  if (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
    return { origin: url.origin, loopback: true }
}
