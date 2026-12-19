import type { ComponentProps } from 'react'
import { InlineHtml } from '../rich/index.tsx'

/** An HTML file as a working page, in the same isolated frame as HTML in a conversation. */
export function Page({
  source,
  ...props
}: { source: string } & Omit<ComponentProps<typeof InlineHtml>, 'html'>) {
  if (!source.trim()) return <p className="rk-lib-note">This page is empty.</p>
  return <InlineHtml html={source} {...props} />
}
