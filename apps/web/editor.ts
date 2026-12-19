import { Schema, type Node as Doc } from 'prosemirror-model'
import { EditorState, type Selection, TextSelection } from 'prosemirror-state'
import { EditorView } from 'prosemirror-view'
import { closeHistory, history, undo, redo } from 'prosemirror-history'
import { keymap } from 'prosemirror-keymap'
import { baseKeymap } from 'prosemirror-commands'
import type {
  Citation,
  Mention,
  Message,
  Ref,
  InstanceState,
} from '../../packages/contracts/index.ts'
import { readLocal, writeLocal } from './instance.ts'
import 'prosemirror-view/style/prosemirror.css'

export type Region = {
  type: 'region'
  label: string
  png: string
  uploadId: string
  uploaded?: Ref | null
}
export type Token = Citation | Omit<Mention, 'at'> | Region
export type Edit = { node: Token; pos: number; inline?: boolean }
export type Draft = {
  content?: unknown
  reply?: string
  model?: string
  effort?: string
  computer?: string
  draftId?: string
  revision?: number
  selection?: { anchor: number; head: number }
}
export type Choice = 'attachment' | 'reference' | 'reply'
export type ComposerPort = {
  choices: () => Pick<Draft, 'model' | 'effort' | 'computer'>
  add: (part: Token) => void
  write: (text: string) => void
  reply: (id: string) => void
  files: (files: File[]) => void
  focus: () => void
  stop: () => boolean
}
export const draftKey = (device: string, chat: string, correction?: string) =>
  'rk:draft:' + device + ':' + chat + (correction ? ':correction:' + correction : '')
export const loadDraft = (key: string): Draft => readLocal(key, {})
export function saveDraft(key: string, draft: Draft, state: EditorState) {
  const { anchor, head } = state.selection
  return writeLocal(key, { ...draft, content: state.doc.toJSON(), selection: { anchor, head } })
}
/** Message parts are flat. The database can return their fields in any order. */
export function delivered(doc: Doc, message: Message) {
  const { body, parts } = inspectDraft(doc)
  if (body !== message.body || parts.length !== message.parts.length) return false
  return parts.every((token, i) => {
    const sent =
      token.type === 'region'
        ? { type: 'file', ...token.uploaded, label: token.label, icon: 'image', at: token.at }
        : token
    const received = message.parts[i]
    return Object.keys({ ...sent, ...received }).every(
      (k) => Reflect.get(sent, k) === Reflect.get(received, k),
    )
  })
}

/** The app may have reloaded, or the draft's panel may be closed by the time
 * the Instance confirms a send. Only inspect drafts for newly arrived messages. */
export function recoverSends({ device, messages }: InstanceState, previous?: string) {
  const drafts = new Map<string, Draft>()
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]
    if (m.id === previous) break
    if (m.role !== 'user' || (m.run && !m.correction)) continue
    const key = draftKey(device, m.chat, m.run ?? undefined)
    const draft = drafts.get(key) ?? loadDraft(key)
    drafts.set(key, draft)
    if (draft.draftId !== m.id || (draft.reply ?? null) !== m.reply) continue
    if (m.correction && m.correction !== (draft.revision ?? 0) + 1) continue
    try {
      const doc = draftDocument(draft)
      if (delivered(doc, m)) forgetSent(key, doc, m.id)
    } catch {
      // Leave a draft from a different editor version alone.
    }
  }
  return messages.at(-1)?.id
}
/** After a send finishes while this chat is closed, drop the saved draft only if it is still the sent text. */
export function forgetSent(key: string, sent: Doc, id?: string) {
  const saved = loadDraft(key)
  if (id && saved.draftId !== id) return true
  try {
    if (saved.content && schema.nodeFromJSON(saved.content).eq(sent))
      return writeLocal(key, { model: saved.model, effort: saved.effort, computer: saved.computer })
  } catch {
    // A draft this version cannot read stays as it is.
  }
  return true
}
export function fileInfo(state: InstanceState, ref: Ref) {
  return state.files.find((f) => f.file === ref.file && f.version === ref.version)
}
export function caption(t: Token) {
  return t.label || (t.type === 'file' ? 'Attachment' : t.type === 'quote' ? t.text : 'Rink')
}
export function cite(m: Message, text?: string): Citation {
  return {
    type: 'quote',
    message: m.id,
    text: text || m.body || JSON.stringify(m.parts),
    label: text ? undefined : 'Message',
    icon: 'quote',
  }
}
const schema = new Schema({
  nodes: {
    doc: { content: 'paragraph+' },
    paragraph: {
      group: 'block',
      content: 'inline*',
      toDOM: () => ['p', 0],
      parseDOM: [{ tag: 'p' }],
    },
    text: { group: 'inline' },
    token: {
      inline: true,
      atom: true,
      group: 'inline',
      attrs: { value: {} },
      selectable: true,
      toDOM(node) {
        const value: Token = node.attrs.value
        const title = value.type === 'quote' ? value.text : caption(value)
        const icon = ['span', { 'data-reference-icon': '', 'aria-hidden': 'true' }] as const
        const attrs = { class: 'draft-token', 'data-type': value.type, contenteditable: 'false' }
        // A mention shows its mark and name; the @ stays in the text for copying and screen readers.
        return value.type === 'mention'
          ? [
              'span',
              { ...attrs, title: '@' + caption(value) },
              icon,
              ['span', { class: 'rk-at' }, '@'],
              caption(value),
            ]
          : ['span', { ...attrs, title }, icon, caption(value)]
      },
    },
  },
})
export function inspectDraft(doc: Doc) {
  const edits: Edit[] = [],
    parts: (Citation | Mention | (Region & { at: number }))[] = [],
    inline: Edit[] = [],
    targets = new Set<string>()
  let body = ''
  doc.descendants((n, pos) => {
    if (n.isText) body += n.text
    else if (n.type === schema.nodes.paragraph && pos > 0) body += '\n'
    else if (n.type === schema.nodes.token) {
      const node: Token = n.attrs.value
      inline.push({ node, pos })
      parts.push({ ...node, at: body.length })
      if (node.type === 'mention') {
        body += '@' + node.label
        targets.add(node.rink)
      } else {
        edits.push({ node, pos })
      }
    }
  })
  return { body, parts, targets: [...targets], edits, inline }
}
// A file may arrive after another file or after the user has kept typing.
// Track its original insertion point without putting the file in the saved draft.
const pendingFiles = new WeakMap<EditorView, Set<{ pos: number }>>()

export function filePosition(view: EditorView) {
  const places = pendingFiles.get(view) ?? new Set<{ pos: number }>()
  pendingFiles.set(view, places)
  const { doc, selection } = view.state
  const place = { pos: TextSelection.near(selection.$from).from }
  places.add(place)
  const release = () => places.delete(place)
  return {
    release,
    attach(value: Token) {
      if (!places.has(place) || view.isDestroyed) return
      const { tr } = view.state
      const same = doc === tr.doc && selection.eq(tr.selection)
      const token = schema.nodes.token.create({ value })
      if (same && !selection.empty) {
        // Keep the deletion and insertion separate so later files map past the
        // token even when they started at the left edge of a replaced range.
        tr.setSelection(TextSelection.between(selection.$from, selection.$to)).deleteSelection()
      }
      tr.insert(same ? tr.selection.from : place.pos, token)
      view.dispatch(closeHistory(tr.setMeta('attachedFile', place)))
      release()
      view.dispatch(closeHistory(view.state.tr))
    },
  }
}

export function insertToken(view: EditorView, value: Token, pos?: number) {
  const token = schema.nodes.token.create({ value })
  const tr = view.state.tr
  if (pos === undefined) tr.replaceSelectionWith(token, false)
  else if (!tr.doc.nodeAt(pos)?.eq(token)) tr.replaceWith(pos, pos + 1, token)
  tr.setSelection(
    TextSelection.near(tr.doc.resolve(pos !== undefined ? pos + 1 : tr.selection.to), 1),
  )
  // A reference edit and the text typed beside it are separate undo steps.
  view.dispatch(closeHistory(tr.scrollIntoView()))
  if (tr.docChanged) view.dispatch(closeHistory(view.state.tr))
  view.focus()
}
// The space placed after a chosen suggestion, until the next edit or caret move.
const autoSpace = new WeakMap<EditorView, number>()
// A space or closing punctuation already separates a token from what follows.
const separator = /^[\s,.;:!?)\]}…’”]/
/**
 * Replaces the typed @query with a token. When nothing separates it from the following text,
 * a space follows that a space or punctuation typed next replaces.
 */
export function insertSuggestion(view: EditorView, value: Token, from: number, to: number) {
  const { parent, parentOffset } = view.state.doc.resolve(to)
  const end = Math.min(parentOffset + 1, parent.content.size)
  // An adjacent token reads as an object, not a separator.
  const spaced = !separator.test(parent.textBetween(parentOffset, end, undefined, '\ufffc'))
  const token = schema.nodes.token.create({ value })
  const tr = view.state.tr.delete(from, to)
  const at = tr.mapping.map(from)
  tr.insert(at, spaced ? [token, schema.text(' ')] : token)
  const caret = at + (spaced ? 2 : 1)
  tr.setSelection(TextSelection.create(tr.doc, caret))
  view.dispatch(tr.scrollIntoView())
  if (spaced) autoSpace.set(view, caret)
  view.focus()
}
export function mentionAt(state: EditorState) {
  const { empty, $from } = state.selection
  if (!empty) return
  const text = $from.parent.textBetween(0, $from.parentOffset, ' ', ' ')
  const match = /(?:^|\s)@([^\s@]*)$/.exec(text)
  if (match) return { query: match[1], from: $from.pos - match[1].length - 1, to: $from.pos }
}

type Callbacks = {
  attributes: () => Record<string, string>
  update: (state: EditorState, changed: boolean) => void
  send: () => void
  select: (edit: Edit) => void
  files: (files: File[]) => void
  shortcut: (e: KeyboardEvent, state: EditorState) => boolean
}
export function draftDocument(draft: Draft) {
  return draft.content ? schema.nodeFromJSON(draft.content) : schema.topNodeType.createAndFill()!
}
export function editor(root: HTMLElement, draft: Draft, actions: Callbacks) {
  const doc = draftDocument(draft)
  let selection: Selection = TextSelection.atEnd(doc)
  try {
    if (draft.content && draft.selection)
      selection = TextSelection.between(
        doc.resolve(draft.selection.anchor),
        doc.resolve(draft.selection.head),
      )
  } catch {
    // A saved caret outside this document falls back to the end.
  }
  const state = EditorState.create({
    schema,
    doc,
    selection,
    plugins: [
      history(),
      keymap({
        'Mod-z': undo,
        'Mod-Shift-z': redo,
        'Mod-y': redo,
        Enter: () => {
          actions.send()
          return true
        },
      }),
      keymap(baseKeymap),
    ],
  })
  const view = new EditorView(root, {
    state,
    attributes: () => ({
      role: 'textbox',
      'aria-multiline': 'true',
      spellcheck: 'true',
      autocapitalize: 'sentences',
      ...actions.attributes(),
    }),
    dispatchTransaction(tr) {
      autoSpace.delete(view)
      if (tr.docChanged) {
        let side = -1
        for (const slot of pendingFiles.get(view) ?? []) {
          if (slot === tr.getMeta('attachedFile')) side = 1
          slot.pos = TextSelection.near(tr.doc.resolve(tr.mapping.map(slot.pos, side))).from
        }
      }
      const next = view.state.apply(tr)
      view.updateState(next)
      actions.update(next, tr.docChanged)
    },
    handleClickOn(v, _pos, node, nodePos) {
      if (node.type !== schema.nodes.token) return false
      // A click in the text can mean “type here”. Keep the caret just after the reference.
      v.dispatch(v.state.tr.setSelection(TextSelection.create(v.state.doc, nodePos + 1)))
      v.focus()
      actions.select({ node: node.attrs.value, pos: nodePos, inline: true })
      return true
    },
    // Preserve Shift before ProseMirror can synthesize an unmodified Enter
    // for a virtual keyboard, or the suggestion list can accept a mention.
    handleDOMEvents: {
      keydown(v, e) {
        if (
          e.key !== 'Enter' ||
          !e.shiftKey ||
          e.ctrlKey ||
          e.altKey ||
          e.metaKey ||
          e.isComposing ||
          v.composing
        )
          return false
        e.preventDefault()
        baseKeymap.Enter(v.state, v.dispatch, v)
        return true
      },
    },
    handleKeyDown: (v, e) => actions.shortcut(e, v.state),
    handleTextInput(v, from, to, text) {
      // "@Nova, " reads naturally: a space or punctuation typed right after a suggestion takes its space.
      if (
        autoSpace.get(v) !== from ||
        from !== to ||
        !separator.test(text) ||
        v.state.doc.textBetween(from - 1, from) !== ' '
      )
        return false
      v.dispatch(v.state.tr.insertText(text, from - 1, from).scrollIntoView())
      return true
    },
    handlePaste(_view, e) {
      const files = Array.from(e.clipboardData?.files ?? [])
      if (!files.length) return false
      actions.files(files)
      return true
    },
    handleDrop(_view, e) {
      const files = Array.from(e.dataTransfer?.files ?? [])
      if (!files.length) return false
      e.stopPropagation()
      actions.files(files)
      return true
    },
    clipboardTextSerializer(slice) {
      return slice.content.textBetween(0, slice.content.size, '\n', (n) => {
        const value: Token = n.attrs.value
        return (value.type === 'mention' ? '@' : '') + caption(value)
      })
    },
  })
  return view
}
export function clearEditor(view: EditorView) {
  const { plugins } = view.state
  view.updateState(EditorState.create({ schema, plugins }))
  for (const slot of pendingFiles.get(view) ?? []) slot.pos = view.state.selection.from
}
/**
 * Clears the text that was just sent. Anything typed meanwhile stays in the draft.
 * Returns false and changes nothing when the sent text itself was edited during the send.
 */
export function settleSent(view: EditorView, sent: Doc) {
  const now = view.state.doc
  const start = sent.content.findDiffStart(now.content)
  if (start === null) {
    clearEditor(view)
    return true
  }
  let { a, b } = sent.content.findDiffEnd(now.content)!
  const overlap = start - Math.min(a, b)
  if (overlap > 0) {
    a += overlap
    b += overlap
  }
  if (a !== start) return false
  const typed = now.slice(start, b)
  clearEditor(view)
  view.dispatch(view.state.tr.replaceSelection(typed).scrollIntoView())
  return true
}
