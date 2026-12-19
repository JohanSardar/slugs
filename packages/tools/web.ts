import { lookup } from 'node:dns'
import { get as http } from 'node:http'
import { get as https } from 'node:https'
import { isIP } from 'node:net'
import MarkdownIt from 'markdown-it'
import { z } from 'zod'
import type { AddTool } from '../agent/effects.ts'
import { isPublic } from '../connectors/http.ts'
import { Problem } from '../db/index.ts'

const { unescapeAll } = new MarkdownIt().utils
const plain = (html: string) =>
  unescapeAll(
    html
      .replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim(),
  )
const blocked = () =>
  new Problem('Only public HTTP and HTTPS URLs without credentials are allowed.')

function destination(input: string, base?: URL) {
  const url = URL.parse(input, base)
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password)
    throw blocked()
  const host = url.hostname.replace(/^\[|\]$/g, '')
  if (isIP(host) && !isPublic(host)) throw blocked()
  url.hash = ''
  return url
}

// Check the addresses used by the socket itself, including on redirects.
async function page(input: string, signal: AbortSignal, maxBytes: number) {
  const seen = new Set<string>()
  let url = destination(input)
  try {
    while (!seen.has(url.href)) {
      seen.add(url.href)
      const get = url.protocol === 'https:' ? https : http
      const response = await new Promise<import('node:http').IncomingMessage>((resolve, reject) => {
        get(
          url,
          {
            agent: false,
            signal,
            headers: { 'User-Agent': 'Rinkie', 'Accept-Encoding': 'identity' },
            lookup(host, options, done) {
              lookup(host, { all: true }, (error, addresses) => {
                if (error || !addresses.length || addresses.some((a) => !isPublic(a.address)))
                  return done(error ?? blocked(), '', 0)
                if (options.all) done(null, addresses)
                else done(null, addresses[0].address, addresses[0].family)
              })
            },
          },
          resolve,
        ).on('error', reject)
      })
      const status = response.statusCode!
      if ([301, 302, 303, 307, 308].includes(status) && response.headers.location) {
        response.destroy()
        url = destination(response.headers.location, url)
        continue
      }
      const type = response.headers['content-type'] ?? 'text/plain'
      if (
        status < 200 ||
        status >= 300 ||
        !/^(text\/|application\/(json|xml|xhtml\+xml)\b)/i.test(type)
      ) {
        response.destroy()
        throw new Problem(
          status >= 300 ? 'Web request returned HTTP ' + status : 'Expected a text page.',
        )
      }
      const chunks: Buffer[] = []
      let size = 0,
        truncated = false
      for await (const chunk of response) {
        chunks.push(chunk.subarray(0, maxBytes - size))
        size += chunk.length
        if (size > maxBytes) {
          truncated = true
          break
        }
      }
      return {
        url: url.href,
        html: /html/i.test(type),
        body: Buffer.concat(chunks).toString(),
        truncated,
      }
    }
    throw new Problem('Redirect loop.')
  } catch (error) {
    if (error instanceof Problem) throw error
    throw new Problem(
      signal.aborted
        ? 'Web request timed out or was cancelled.'
        : 'Could not reach the public page.',
    )
  }
}

function results(body: string, truncated: boolean) {
  const rows = []
  for (const row of body.split(/(?=<a\b[^>]*class=["']result-link["'])/i).slice(1)) {
    const link = row.match(/^[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/i)
    if (!link) continue
    const href = URL.parse(unescapeAll(link[1]), 'https://duckduckgo.com')
    if (!href) continue
    const url = href.hostname === 'duckduckgo.com' ? href.searchParams.get('uddg') : href.href
    if (!url || !/^https?:\/\//i.test(url)) continue
    const snippet = row.match(/class=["']result-snippet["'][^>]*>([\s\S]*?)<\/td>/i)
    rows.push({ title: plain(link[2]), url, snippet: plain(snippet?.[1] ?? '') })
  }
  if (!rows.length && truncated)
    throw new Problem('Raw HTML download reached maxBytes before the first search result.')
  if (!rows.length && !body.includes('no-results'))
    throw new Problem(
      'Search returned no readable results. The provider may be busy or requesting verification.',
    )
  return rows
}

export function registerWeb(add: AddTool) {
  const limits = {
    timeoutMs: z.int().positive(),
    maxBytes: z
      .int()
      .positive()
      .describe(
        'Download budget in raw HTML bytes, including page headers, scripts and styles before the text.',
      ),
  }
  function fetchPage(
    url: string,
    args: { timeoutMs: number; maxBytes: number },
    signal?: AbortSignal,
  ) {
    const timeout = AbortSignal.timeout(args.timeoutMs)
    return page(url, signal ? AbortSignal.any([signal, timeout]) : timeout, args.maxBytes)
  }
  add(
    'web_search',
    'Search the public web with DuckDuckGo.',
    z.object({ query: z.string().trim().min(1), ...limits }),
    async (_, v) => ({
      local: async (signal) => {
        const p = await fetchPage(
          'https://lite.duckduckgo.com/lite/?' + new URLSearchParams({ q: v.query }),
          v,
          signal,
        )
        return { results: results(p.body, p.truncated), truncated: p.truncated }
      },
    }),
  )
  add(
    'web_fetch',
    'Read a public HTTP or HTTPS page as text.',
    z.object({ url: z.string(), ...limits }),
    async (_, v) => ({
      local: async (signal) => {
        const { url, body, html, truncated } = await fetchPage(v.url, v, signal)
        if (!html) return { url, text: body, truncated }
        const title = plain(body.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '')
        const clean = body
          .replace(/<!--[\s\S]*?(?:-->|$)/g, '')
          .replace(
            /<(script|style|noscript|nav|svg|footer|head)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi,
            ' ',
          )
        const main = clean.match(/<main\b[^>]*>([\s\S]*?)(?:<\/main>|$)/i)?.[1] ?? clean
        return {
          url,
          title,
          text: main
            .split(/<\/?(?:p|h[1-6]|li|br|div|tr)\b[^>]*>/i)
            .map(plain)
            .filter(Boolean)
            .join('\n'),
          truncated,
        }
      },
    }),
  )
}
