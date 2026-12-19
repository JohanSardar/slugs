import type { App } from './models.ts'
import { permissionsPolicy } from '../../packages/connectors/mcp-apps.ts'

/**
 * Two fixed pages that run HTML a Rink wrote. The workspace frames the relay, the relay
 * frames the page, and the workspace sends the page one document.
 *
 * The page needs its own address: a srcdoc, blob: or data: frame inherits the workspace
 * policy, which blocks inline scripts. The sandbox gives it an opaque origin, so it has
 * no session, storage or access to the workspace, and nothing loads from or connects to
 * the network.
 *
 * Only the document that frames a page decides where it may navigate. The workspace
 * allows blob: for PDFs, so the relay is there to allow nothing but the page itself.
 */
const relay =
  '<!doctype html><style>html,body,iframe{display:block;width:100%;height:100%;margin:0;border:0}</style><script>' +
  'const page=()=>document.querySelector("iframe");' +
  'const tell=m=>parent.postMessage(m,"*");' +
  'addEventListener("message",e=>{const w=page()?.contentWindow;' +
  'if(e.source===parent){if(e.data.scheme)document.documentElement.style.colorScheme=e.data.scheme;w?.postMessage(e.data,"*")}' +
  'else if(e.source===w)tell(e.data)})' +
  '</script><iframe src="/frame/page" sandbox="allow-scripts" onload="tell({rinkie:\'load\'})"></iframe>'
const page =
  '<!doctype html><script>addEventListener("message",e=>{if(e.source!==parent||typeof e.data?.page!="string")return;document.open();document.write(e.data.page);document.close()});parent.postMessage({rinkie:"ready"},"*")</script>'

const relayPolicy =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'self'; sandbox allow-scripts"
const pagePolicy = [
  "default-src 'none'",
  "script-src 'unsafe-inline' 'unsafe-eval' blob:",
  'worker-src blob:',
  "style-src 'unsafe-inline'",
  'img-src data: blob:',
  'font-src data:',
  'media-src data: blob:',
  'connect-src data: blob:',
  "frame-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
  'sandbox allow-scripts',
].join('; ')

export function frameRoute(app: App) {
  const serve = (path: string, body: string, policy: string) =>
    app.get(path, (c) =>
      c.body(body, 200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': policy,
        'Permissions-Policy': permissionsPolicy(),
        'Cross-Origin-Resource-Policy': 'same-origin',
        'Referrer-Policy': 'no-referrer',
        'X-DNS-Prefetch-Control': 'off',
        'Cache-Control': 'no-cache',
      }),
    )
  serve('/frame', relay, relayPolicy)
  serve('/frame/page', page, pagePolicy)
}
