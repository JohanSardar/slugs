// The Slugs sign-in relay at slugs.eilmer.si, deployed from this package (api/ and
// public/). It receives the provider's redirect for clients that need a confidential
// secret and adds that secret to their token requests. rinkie.vercel.app serves the
// same deployment, for connections made before the move.
export const relayCallback = 'https://slugs.eilmer.si/api/callback'
export const relayToken = 'https://slugs.eilmer.si/api/token'

// The relay keeps nothing, so state carries the origin of the Instance that started sign-in.
export const relayState = (origin: string, nonce: string) =>
  Buffer.from(origin).toString('base64url') + '.' + nonce

// The origin to return a code to: Slugs on this computer, or an HTTPS address.
export function relayReturn(state: string | null) {
  const [encoded, nonce, extra] = state?.split('.') ?? []
  if (!encoded || !nonce || extra !== undefined) return
  const url = URL.parse(Buffer.from(encoded, 'base64url').toString())
  if (!url || url.href !== url.origin + '/') return
  if (url.protocol === 'https:') return { origin: url.origin, loopback: false }
  if (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
    return { origin: url.origin, loopback: true }
}
