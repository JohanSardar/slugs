import {
  BarChart3,
  Wallet,
  Store,
  ListChecks,
  Handshake,
  Megaphone,
  MessagesSquare,
  Workflow,
  PenTool,
  CodeXml,
  GitBranch,
  Server,
  Database,
  Activity,
  ShieldCheck,
  BookOpen,
  Bot,
  Blocks,
  Compass,
  Plug,
} from 'lucide-react'
import type { CatalogEntry } from '../../../packages/connectors/catalog-types.ts'
// Local SVGs from Simple Icons (CC0), SVG Logos, Lobe Icons and the publishers.
// Multi-color artwork is an image so gradients and IDs stay scoped to its SVG.
import marks from './marks.json'
// Publisher marks, indexed in a 16-column sprite of 64px images.
import brands from './brands.json'
import sprite from './brands.webp'

const symbols = {
  analytics: BarChart3,
  finance: Wallet,
  commerce: Store,
  productivity: ListChecks,
  sales: Handshake,
  marketing: Megaphone,
  communication: MessagesSquare,
  operations: Workflow,
  design: PenTool,
  developer: CodeXml,
  devops: GitBranch,
  infrastructure: Server,
  databases: Database,
  observability: Activity,
  security: ShieldCheck,
  research: BookOpen,
  agents: Bot,
  frameworks: Blocks,
  lifestyle: Compass,
}

// Bundled images with dark foregrounds and no light backdrop. Path marks
// below have an explicit fill, so new colors can adapt automatically.
const darkImages = new Set([
  'parallel',
  'attio',
  'axiom',
  'wordpress-com',
  'exa',
  'bird',
  'confidence-by-spotify',
  'craft',
  'dadan',
  'engine',
  'evaboot',
  'fireflies',
  'ordalie',
  'pylon',
  'quantum-metric',
  'tomba',
])

const shadedImages = new Set([
  'descript',
  'fast-io',
  'leadpages',
  'usedby',
  'scandit',
  'assemblyai',
  'levels-fyi',
  'chili-piper',
  'hospitable',
])

function darkFill(hex: string) {
  const rgb = parseInt(hex, 16)
  return 0.2126 * (rgb >> 16) + 0.7152 * ((rgb >> 8) & 255) + 0.0722 * (rgb & 255) < 140
}

export function AppMark({ id, category }: { id: string; category?: CatalogEntry['category'] }) {
  const tone = darkImages.has(id) ? 'oa-mono' : shadedImages.has(id) ? 'oa-bright' : ''
  const mark = marks[id as keyof typeof marks]
  if (typeof mark === 'string')
    return (
      <img
        className={tone || undefined}
        src={'data:image/svg+xml,' + encodeURIComponent(mark)}
        alt=""
        width={24}
        height={24}
      />
    )
  if (mark) {
    const [color, path] = mark
    return (
      <svg
        className={darkFill(color) ? 'oa-mono' : undefined}
        width="24"
        height="24"
        viewBox="0 0 24 24"
        aria-hidden
      >
        <path d={path} fill={color === '000000' ? 'currentColor' : '#' + color} />
      </svg>
    )
  }
  const index = brands[id as keyof typeof brands]
  // The Natural sprite is a solid square with no glyph.
  if (typeof index === 'number' && id !== 'natural') {
    return (
      <span
        aria-hidden
        className={'oa-brand ' + tone}
        style={{
          backgroundSize: '384px auto',
          backgroundImage: 'url(' + sprite + ')',
          backgroundPosition: -(index % 16) * 24 + 'px ' + -Math.floor(index / 16) * 24 + 'px',
        }}
      />
    )
  }
  const Icon = category ? symbols[category] : Plug
  return <Icon size={22} strokeWidth={1.65} aria-hidden />
}
