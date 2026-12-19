import { createHash } from 'node:crypto'
import { relayReturn } from '../relay.ts'

// A double-click trick can swap this page in under a resting cursor between two clicks
// (DoubleClickjacking), so Continue works only after the pointer moves here, a tap, or a key.
const arm = `const a=document.querySelector('a[href]'),arm=()=>a.dataset.armed=1;a.onclick=e=>a.dataset.armed||e.preventDefault();onpointermove=onpointerdown=e=>(e.pointerType!=='mouse'||e.movementX||e.movementY)&&arm();onkeydown=arm`
const headers = {
  'cache-control': 'no-store',
  'referrer-policy': 'no-referrer',
  'content-security-policy': `default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-${createHash('sha256').update(arm).digest('base64')}'; frame-ancestors 'none'`,
}
const html = (status: number, body: string) =>
  new Response(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light dark"><title>Slugs</title><main style="font:16px/1.5 system-ui;margin:3rem auto;max-width:28rem;padding:0 1rem">${body}</main>`,
    { status, headers: { ...headers, 'content-type': 'text/html; charset=utf-8' } },
  )
const escape = (text: string) =>
  text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

// The provider sends the browser here after sign-in. Hand the result to the Slugs
// Instance that started it: straight to one on this computer, or to an HTTPS address once the
// person confirms it, so a stranger's link cannot deliver their code elsewhere.
export function GET(request: Request) {
  const query = new URL(request.url).searchParams
  const target = relayReturn(query.get('state'))
  if (!target) return html(400, '<p>This sign-in did not start in Slugs.</p>')
  const next = new URL('/oauth/callback', target.origin)
  next.search = query.toString()
  if (target.loopback)
    return new Response(null, { status: 302, headers: { ...headers, location: next.href } })
  return html(
    200,
    `<p>Finish signing in to Slugs at <strong>${escape(new URL(target.origin).host)}</strong>?</p><p>Continue only if that is your own Slugs. It will receive access to your account.</p><p><a href="${escape(next.href)}">Continue</a></p><script>${arm}</script>`,
  )
}
