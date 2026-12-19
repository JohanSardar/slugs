import { useCallback, type SyntheticEvent } from 'react'
import { mindFiles, type Slug } from '../../../packages/contracts/index.ts'
import type { Workspace } from '../client.ts'
import { profileEditor } from './editor.ts'

type Position = { start: number; end: number; top: number }
type SkillDraft = { name: string; body: string; original?: string }
type Edits = {
  skillDrafts: Record<string, SkillDraft>
  drafts: Record<string, string>
  positions: Map<string, Position>
}
const useEdits = profileEditor<Edits>(
  ({ drafts, skillDrafts }) =>
    Object.keys(drafts).length > 0 || Object.keys(skillDrafts).length > 0,
)

/** Unsaved file edits for one Slug, shared by its file editor and both file lists. */
export function useMind(app: Workspace, slug: Slug) {
  const editor = useEdits(app, slug, () => ({ drafts: {}, skillDrafts: {}, positions: new Map() }))
  const { base, drafts } = editor.state
  // The PATCH response can arrive before this window's next live snapshot.
  const saved = base.revision > slug.revision ? base.mind : slug.mind
  const all = [...new Set([...mindFiles, ...Object.keys(saved), ...Object.keys(drafts)])]
  return {
    ...editor,
    saved,
    all,
    skills: [...new Set([...all, ...Object.keys(editor.state.skillDrafts)])].filter(isSkill).sort(),
    documents: [
      ...mindFiles,
      ...all.filter((f) => !isStandard(f) && !isSkill(f)).sort(),
    ] as string[],
  }
}

/** Restore the selection after preview, history or a return to an unfinished edit. */
export function useFilePosition(file: string, positions: Map<string, Position>) {
  const ref = useCallback(
    (editor: HTMLTextAreaElement | null) => {
      const last = positions.get(file)
      if (!editor || !last) return
      editor.setSelectionRange(last.start, last.end)
      editor.scrollTop = last.top
    },
    [file, positions],
  )
  const remember = ({ currentTarget: el }: SyntheticEvent<HTMLTextAreaElement>) => {
    positions.set(file, { start: el.selectionStart, end: el.selectionEnd, top: el.scrollTop })
  }
  return { ref, onSelect: remember, onScroll: remember, onBlur: remember }
}

export const isSkill = (file: string) => file.startsWith('skills/')
export const isStandard = (file: string) => (mindFiles as readonly string[]).includes(file)

const standard: Record<string, [title: string, hint: string, about: string]> = {
  'SOUL.md': ['Personality', 'Read in every conversation', 'Tone, voice and initiative'],
  'AGENTS.md': ['Instructions', 'Read in every conversation', 'Working instructions'],
  'USER.md': ['About you', 'Read in main and direct chats', 'Who you are and what you prefer'],
  'MEMORY.md': ['Long-term notes', 'Read in main and direct chats', 'What it keeps in mind'],
  'TOOLS.md': ['Tool notes', 'Read in every conversation', 'How to use its tools'],
  'HEARTBEAT.md': ['Routine notes', 'Read when a routine runs', 'What to do in routines'],
}
export const fileTitle = (file: string) =>
  isSkill(file) ? file.slice('skills/'.length).replace(/\.md$/, '') : (standard[file]?.[0] ?? file)
export const fileHint = (file: string) => standard[file]?.[1] ?? 'Saved with this Slug'
/** What a standard file is for, in a list. */
export const fileAbout = (file: string) => standard[file]?.[2]

/** The first line of prose in a document, for a list row. */
export function excerpt(body: string) {
  const lines = body.replace(/^---\n[\s\S]*?\n---\n/, '').split('\n')
  return (
    /^---\n[\s\S]*?^description:\s*["']?(.+?)["']?\s*$[\s\S]*?^---$/m.exec(body)?.[1] ??
    lines
      .map((line) => line.trim())
      .find((line) => line && !/^(#|---|```|!\[|<)/.test(line))
      ?.replace(/^([-*>]|\d+\.)\s+/, '')
      .replace(/[*_`]/g, '')
  )
}
