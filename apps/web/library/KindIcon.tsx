import {
  File as FileIcon,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Film,
  Image as ImageIcon,
  Music,
} from 'lucide-react'
import type { Kind } from './kinds.ts'

const icons: Record<Kind, typeof FileIcon> = {
  image: ImageIcon,
  video: Film,
  audio: Music,
  pdf: FileText,
  markdown: FileText,
  table: FileSpreadsheet,
  code: FileCode2,
  text: FileText,
  other: FileIcon,
}

export function KindIcon({ kind, size = 16 }: { kind: Kind; size?: number }) {
  const Icon = icons[kind]
  return <Icon size={size} aria-hidden className="rk-lib-icon" />
}
