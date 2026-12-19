import { computerName } from './computers/name.ts'
import { rinkName, rinkNameById } from './profile/types.ts'
import {
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type Ref,
} from 'react'
import { createPortal } from 'react-dom'
import { summaryText } from './rich/index.tsx'
import {
  ActionMenu,
  type ActionMenuProps,
  Button,
  Dialog,
  IconButton,
  Popover,
  Switch,
} from '@ghoul/ui'
import {
  ArrowUp,
  AtSign,
  Brain,
  ChevronDown,
  FileAudio,
  Clock3,
  Cpu,
  Library,
  Maximize2,
  Mic,
  Minimize2,
  Monitor,
  Paperclip,
  Plus,
  Quote,
  Scan,
  Settings2,
  ShieldCheck,
  Square,
  X,
} from 'lucide-react'
import type { EditorView } from 'prosemirror-view'
import { type Chat, type Rink, type Run, type Submission } from '../../packages/contracts/index.ts'
import { Surface } from './appearance/Surface.tsx'
import { api, describe, deviceZone, post, submitMessage, useApp } from './client.ts'
import {
  editor,
  type ComposerPort,
  type Draft,
  type Edit,
  type Token,
  inspectDraft,
  cite,
  draftKey,
  draftDocument,
  delivered,
  fileInfo,
  forgetSent,
  insertSuggestion,
  insertToken,
  loadDraft,
  saveDraft,
  settleSent,
  mentionAt,
} from './editor.ts'
import { useAttachments } from './composer/Attachments.tsx'
import { useStopResponse } from './composer/StopResponse.tsx'
import { readLocal, useLocal } from './instance.ts'
import { EditRef, focusReference, References, ReferenceIcon } from './References.tsx'
import { TopicIcon } from './Parallel.tsx'
import { Voice } from './voice/index.tsx'
import { useDictation } from './voice/dictation.tsx'
import { useLiveVoiceMenu } from './voice/LiveVoice.tsx'
import { canUseComputer, ComputerPicker } from './composer/ComputerPicker.tsx'
import { Suggestions } from './composer/Suggestions.tsx'
import { attachRegions, pickRegion, PointAndChat } from './composer/PointAndChat.tsx'
import { effortLabel } from './Setup.tsx'
import { ModelButton, ModelMenu } from './composer/ModelMenu.tsx'
import { Select } from './Select.tsx'
import { DateTimeField, Field } from './ghoul/index.ts'
import './composer.css'

const pinNames = {
  computer: 'Computer',
  library: 'Library',
  mode: 'Approval mode',
  effort: 'Reasoning',
}
const modes = { auto: 'Auto', ask: 'Ask', full: 'Full access' } as const
export function Composer({
  ref,
  chat,
  rink,
  onSent,
  correction,
  topic,
}: {
  topic?: boolean
  ref?: Ref<ComposerPort>
  correction?: { run: Run; close: () => void }
  chat: Chat
  rink: Rink
  onSent: () => void
}) {
  const { state, models, providers, refresh, open, toast } = useApp()
  const target = correction?.run
  const key = draftKey(state.device, chat.id, target?.id)
  const [draft, setDraft] = useState<Draft>(() => loadDraft(key))
  const [document, setDoc] = useState(() => inspectDraft(draftDocument(draft)))
  const root = useRef<HTMLDivElement>(null),
    view = useRef<EditorView | null>(null),
    picker = useRef<HTMLInputElement>(null)
  const [busy, working] = useState(false)
  const { files, uploads, retries } = useAttachments(view, chat.id, rink.id)
  const [dialog, show] = useState<'pins' | 'schedule' | 'voice'>()
  const [date, when] = useState('')
  const [edit, select] = useState<Edit>()
  const [region, preview] = useState<HTMLImageElement>()
  const [failure, fail] = useState('')
  const [pins, pin] = useLocal('rk:composer:pins', {
    computer: false,
    library: false,
    mode: false,
    effort: false,
  })
  const [mention, suggest] = useState<ReturnType<typeof mentionAt>>()
  const [index, move] = useState(0)
  const dismissed = useRef<number>(undefined)
  const [wide, expand] = useState(false)
  const compact = topic && !wide
  const listId = useId()
  const pending = useRef(false)
  const origin = state.messages.find((m) => m.id === draft.reply)
  const modelId = draft.model || rink.model
  const model = models.find((m) => m.id === modelId)
  const efforts = model?.efforts ?? []
  const inherited = rink.effort && efforts.includes(rink.effort) ? rink.effort : null
  const effort = draft.effort ?? inherited
  const defaultReasoning = inherited ? 'Rink default · ' + effortLabel(inherited) : 'Model default'
  const { stop, responding, stopDialog } = useStopResponse(correction ? undefined : chat.id, () =>
    view.current?.focus(),
  )
  const revision = draft.revision ?? target?.revision
  const sent = useRef<{ id: string; revision?: number; doc: EditorView['state']['doc'] }>(null)
  const delivery = sent.current?.id ?? draft.draftId
  const sentRevision = sent.current?.revision ?? draft.revision
  const received =
    delivery &&
    state.messages.find(
      (m) =>
        m.id === delivery &&
        m.chat === chat.id &&
        m.role === 'user' &&
        (target ? m.run === target.id && m.correction === (sentRevision ?? 0) + 1 : !m.run),
    )
  const latest =
    target && state.messages.find((m) => m.run === target.id && m.correction === target.revision)
  const stale = target && !received && target.revision !== revision
  const finished = target && !received && (target.state === 'stopped' || target.state === 'done')
  const valid = !!(document.body.trim() || document.parts.length)
  const dictation = useDictation({
    view,
    empty: !document.body && !document.parts.length,
    attach: (file) => files([file]),
    note: () => show('voice'),
  })
  // Reads the current state when called, so a fast "@At⏎" picks Atlas before React renders.
  const suggestionsFor = (query: string): Token[] =>
    [
      ...state.rinks
        .filter((r) => chat.members.includes(r.id))
        .map((r) => ({ type: 'mention' as const, rink: r.id, label: rinkName(r, state.rinks) })),
      ...[
        ...new Map(
          state.files
            .filter(
              (f) =>
                f.chat === chat.id ||
                (!chat.temporary &&
                  ['main', 'chat'].includes(chat.kind) &&
                  f.rink === rink.id &&
                  state.chats.some(
                    (c) => c.id === f.chat && !c.temporary && ['main', 'chat'].includes(c.kind),
                  )),
            )
            .map((f) => [f.file, f]),
        ).values(),
      ]
        .reverse()
        .map((f) => ({ type: 'file' as const, file: f.file, version: f.version, label: f.name })),
    ].filter((t) => t.label.toLowerCase().includes(query.toLowerCase()))
  const options = mention ? suggestionsFor(mention.query) : []
  function change(patch: Partial<Draft>) {
    setDraft((d) => ({ ...d, ...patch, draftId: undefined }))
    fail('')
  }
  function add(value: Token) {
    if (view.current) insertToken(view.current, value)
  }
  async function point() {
    const owner = view.current
    fail('')
    try {
      const image = await pickRegion(state.device)
      if (owner && owner === view.current && image) preview(image)
    } catch (e) {
      if (owner === view.current) fail(describe(e))
    }
  }
  function write(text: string) {
    const v = view.current
    if (v) {
      v.dispatch(v.state.tr.insertText(text))
      v.focus()
    }
  }
  function choose(value: Token, at = mention) {
    const v = view.current
    if (v && at) {
      insertSuggestion(v, value, at.from, at.to)
      suggest(undefined)
    }
  }
  function remove(item: Edit) {
    const v = view.current
    if (v) {
      v.dispatch(v.state.tr.delete(item.pos, item.pos + 1))
      v.focus()
    }
  }
  const choices = () => ({ model: draft.model, effort: draft.effort, computer: draft.computer })
  useImperativeHandle(ref, () => ({
    stop,
    choices,
    add,
    write,
    files,
    reply: (id) => {
      change({ reply: id })
      view.current?.focus()
    },
    focus: () => view.current?.focus(),
  }))
  /** Clears what was sent and keeps anything typed while it was sending. */
  function settle(snapshot: EditorView['state']['doc'], id?: string) {
    sent.current = null
    const v = view.current
    if (!v) {
      forgetSent(key, snapshot, id)
      return
    }
    if (!settleSent(v, snapshot)) {
      fail('')
      return
    }
    const remaining = inspectDraft(v.state.doc)
    setDoc(remaining)
    setDraft((d) => ({ model: d.model, effort: d.effort, computer: d.computer }))
    suggest(undefined)
    show(undefined)
    expand(false)
    fail('')
    if (target) {
      if (remaining.parts.length || remaining.body) return v.focus()
      forgetSent(key, snapshot, id)
    }
    onSent()
    if (!target) v.focus()
  }
  async function send(scheduled = false) {
    const v = view.current
    if (!v || pending.current || uploads || dictation.busy || v.composing) return
    const content = inspectDraft(v.state.doc)
    const { body, parts, targets } = content
    if (!body.trim() && !parts.length) return
    if (received || stale || finished) return
    if (scheduled && (parts.length || targets.length || draft.reply))
      return fail(
        'Use a text instruction for this action. You can send references in the conversation.',
      )
    pending.current = true
    working(true)
    fail('')
    try {
      let snapshot = v.state.doc
      if (scheduled) {
        const trigger = 'once:' + new Date(date).toISOString()
        await post('routines', {
          rink: rink.id,
          chat: chat.id,
          title: body.split('\n').find(Boolean) || chat.title,
          instruction: body,
          trigger,
          ...choices(),
          zone: deviceZone(),
          enabled: true,
        })
        toast('Scheduled for ' + new Date(date).toLocaleString())
      } else {
        const id = draft.draftId ?? crypto.randomUUID()
        const ready = parts.every((part) => part.type !== 'region')
          ? { parts, snapshot }
          : await attachRegions(v, content, chat.id, rink.id)
        snapshot = ready.snapshot
        if (v.state.doc.eq(snapshot)) setDraft((d) => ({ ...d, draftId: id }))
        sent.current = { id, revision, doc: snapshot }
        const payload: Submission = { id, chat: chat.id, body, parts: ready.parts }
        if (target) {
          await post('runs/' + target.id + '/steer', { ...payload, revision })
          toast('Sent the correction to ' + target.title)
        } else await submitMessage({ ...payload, targets, reply: draft.reply, ...choices() })
      }
      settle(snapshot, sent.current?.id)
      await refresh()
    } catch (e) {
      if (sent.current && e instanceof TypeError) {
        fail('Couldn’t confirm delivery. Your draft is still here.')
        void refresh()
      } else {
        sent.current = null
        fail(e instanceof TypeError ? 'Could not reach your Instance.' : describe(e))
      }
    } finally {
      working(false)
      pending.current = false
    }
  }
  const placeholder = target
    ? 'What needs to change?'
    : 'Message ' +
      (chat.members.length > 1 || chat.kind === 'group'
        ? chat.title
        : rinkName(rink, state.rinks) +
          (topic && chat.kind !== 'main' ? ' about ' + chat.title : '')) +
      '…'
  const listing = !!mention && options.length > 0
  const aria: Record<string, string> = {
    'aria-label': placeholder.replace(/…$/, ''),
    'aria-autocomplete': 'list',
    'aria-expanded': String(listing),
  }
  if (listing) {
    aria['aria-controls'] = listId
    aria['aria-activedescendant'] = listId + '-' + Math.min(index, options.length - 1)
  }
  const live = useRef({
    send,
    files,
    draft,
    mention,
    suggestionsFor,
    choose,
    index,
    aria,
    wide,
    edit,
    dictation,
  })
  live.current = {
    send,
    files,
    draft,
    mention,
    suggestionsFor,
    choose,
    index,
    aria,
    wide,
    edit,
    dictation,
  }
  useEffect(() => {
    view.current?.setProps({})
  }, [listing, index, placeholder])
  useLayoutEffect(() => {
    const v = editor(root.current!, live.current.draft, {
      attributes: () => live.current.aria,
      update: (s, changed) => {
        live.current.dictation.track(s.doc)
        const info = inspectDraft(s.doc)
        setDoc(info)
        const at = mentionAt(s)
        if (at?.from !== dismissed.current) dismissed.current = undefined
        suggest(dismissed.current === undefined ? at : undefined)
        move(0)
        if (changed && live.current.edit?.inline && view.current?.hasFocus()) select(undefined)
        if (changed && live.current.draft.draftId) setDraft((d) => ({ ...d, draftId: undefined }))
      },
      send: () => void live.current.send(),
      files: (f) => void live.current.files(f),
      select,
      shortcut: (e, state) => {
        const m = live.current
        if (e.isComposing) return false
        if (e.key === 'Escape' && m.dictation.escape()) {
          e.stopPropagation()
          return true
        }
        if (m.edit?.inline) {
          if (e.key === 'Tab' && !e.shiftKey) {
            const panel = root.current?.closest('.rk-draft')?.querySelector('.rk-ref-edit')
            if (panel) {
              focusReference(panel)
              return true
            }
          }
          if (e.key === 'Escape' || (e.key === 'Enter' && !e.shiftKey)) {
            e.stopPropagation()
            select(undefined)
            return true
          }
        }
        const found = mentionAt(state)
        const at = found && found.from !== dismissed.current ? found : undefined
        const list = at ? m.suggestionsFor(at.query) : []
        if (e.key === 'Escape' && (list.length || m.wide)) {
          e.stopPropagation()
          if (at && list.length) {
            dismissed.current = at.from
            suggest(undefined)
          } else expand(false)
          return true
        }
        if (correction && e.key === 'Escape') {
          e.stopPropagation()
          correction.close()
          return true
        }
        if (!at || !list.length) return false
        const current = m.mention?.from === at.from ? Math.min(m.index, list.length - 1) : 0
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          move((current + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length)
          return true
        }
        if (!e.shiftKey && (e.key === 'Enter' || e.key === 'Tab')) {
          m.choose(list[current], at)
          return true
        }
        return false
      },
    })
    view.current = v
    let fit: ResizeObserver | undefined
    if (correction) {
      v.focus()
      const draft = root.current!.closest<HTMLElement>('.rk-draft')!
      const panel = draft.closest('.rk-rink-overview, .rk-inspector-body')
      if (panel) {
        fit = new ResizeObserver(() => {
          if (draft.matches(':focus-within') && draft.offsetHeight <= panel.clientHeight)
            draft.scrollIntoView({ block: 'nearest' })
        })
        fit.observe(panel)
        fit.observe(draft)
      }
    }
    setDoc(inspectDraft(v.state.doc))
    return () => {
      fit?.disconnect()
      v.destroy()
      view.current = null
    }
  }, [key])
  useLayoutEffect(() => {
    if (target && ((valid && draft.revision == null) || (!valid && draft.revision !== undefined))) {
      setDraft((d) => ({ ...d, revision: valid ? target.revision : undefined }))
      return
    }
    if (view.current && !saveDraft(key, draft, view.current.state))
      fail('This device could not save your draft.')
  }, [key, draft, document, valid, target?.revision])
  // The durable owner message can arrive even when the POST response is lost.
  // An edit invalidates a saved ID. During a live send, keep the exact document
  // so settleSent can leave newly typed text in place.
  useLayoutEffect(() => {
    const v = view.current
    if (!v || !received || busy || pending.current) return
    if (!sent.current && draft.draftId !== received.id) return
    const snapshot = sent.current?.doc ?? v.state.doc
    if (!delivered(snapshot, received)) return
    if (target) toast('Sent the correction to ' + target.title)
    settle(snapshot, received.id)
  }, [received, busy])
  useLayoutEffect(() => {
    window.dispatchEvent(new StorageEvent('storage', { key }))
  }, [key, draft.model, draft.computer])
  useEffect(() => {
    const prefix = key + ':attach:'
    let closed = false
    function receive(item: string | null) {
      if (!item?.startsWith(prefix)) return
      const deliver = () => {
        if (closed || !view.current) return
        const token = readLocal<Token | null>(item, null)
        if (token?.type !== 'file') return
        add(token)
        if (saveDraft(key, live.current.draft, view.current.state)) localStorage.removeItem(item)
      }
      if (navigator.locks) void navigator.locks.request(key, deliver)
      else deliver()
    }
    const incoming = (e: StorageEvent) => receive(e.key)
    window.addEventListener('storage', incoming)
    try {
      Object.keys(localStorage).forEach(receive)
    } catch {
      fail('This device could not access saved drafts.')
    }
    return () => {
      closed = true
      window.removeEventListener('storage', incoming)
    }
  }, [key])
  const cancel = () => change({ reply: undefined })
  const access = (Object.keys(modes) as (keyof typeof modes)[]).map((mode) => ({
    label: modes[mode],
    selected: mode === rink.mode,
    onSelect: () => {
      void api('rinks/' + rink.id, 'PATCH', { mode, revision: rink.revision })
        .then(refresh)
        .catch((e) => toast(describe(e)))
    },
  }))
  const reasoning = [
    {
      label: defaultReasoning,
      selected: !draft.effort,
      onSelect: () => change({ effort: undefined }),
    },
    ...efforts.map((e) => ({
      label: effortLabel(e),
      selected: e === draft.effort,
      onSelect: () => change({ effort: e }),
    })),
  ]
  const citable = state.messages
    .filter((m) => m.chat === chat.id && m.role !== 'event' && (m.body || m.parts.length))
    .reverse()
    .map((m) => {
      const author =
        m.role === 'user'
          ? 'You'
          : (rinkNameById(m.rink, state.rinks) ?? rinkName(rink, state.rinks))
      const text = (m.role === 'assistant' ? summaryText(m.body) : m.body) || 'Attachment'
      return {
        label: author,
        description: text.replace(/\s+/g, ' ').trim(),
        onSelect: () => add(cite(m)),
      }
    })
  const selectedComputer = draft.computer
  const computer = state.computers.find(
    (c) => c.id === selectedComputer && chat.members.some((id) => canUseComputer(c, id)),
  )
  const computerLabel = computer
    ? computerName(computer, state)
    : selectedComputer
      ? 'Computer unavailable'
      : 'Computer'
  const selectComputer = (close: () => void) => (
    <ComputerPicker
      members={chat.members}
      selected={draft.computer}
      close={close}
      choose={(computer) => {
        close()
        change({ computer })
        // An unpinned trigger disappears when a selection clears.
        if (!computer && !pins.computer)
          requestAnimationFrame(() => {
            const page = view.current?.dom.ownerDocument
            if (page && page.activeElement === page.body) view.current?.focus()
          })
      }}
    />
  )
  const modelOptions = {
    models,
    providers,
    selected: modelId,
    onSelect: (id: string) => change({ model: id, effort: undefined }),
    customize: () => open('models'),
    controls: efforts.length ? (
      <div className="rk-picker-reasoning" title={'Reasoning for ' + model?.name}>
        <span aria-hidden>Reasoning</span>
        <Select
          label="Reasoning effort"
          size="small"
          value={draft.effort ?? ''}
          onChange={(effort) => change({ effort: effort || undefined })}
          options={[
            { value: '', label: defaultReasoning },
            ...efforts.map((e) => ({ value: e, label: effortLabel(e) })),
          ]}
        />
      </div>
    ) : null,
  }
  const inserts: ActionMenuProps['items'] = [
    { label: 'Attach files', icon: <Paperclip />, onSelect: () => picker.current?.click() },
    { label: 'Library', icon: <Library />, onSelect: () => open('library') },
    ...(window.rinkieDesktop?.selectRegion
      ? [{ label: 'Point and Chat', icon: <Scan data-region-picker="" />, onSelect: point }]
      : []),
    ...(citable.length ? [{ label: 'Reference a message', icon: <Quote />, panel: citable }] : []),
    {
      label: 'Mention or reference',
      icon: <AtSign />,
      onSelect: () => write(view.current?.state.doc.textContent ? ' @' : '@'),
    },
  ]
  const dictate = {
    label: 'Dictate',
    icon: <Mic />,
    shortcut: window.rinkieDesktop?.platform === 'darwin' ? '⌘⇧Space' : 'Ctrl Shift Space',
    disabled: dictation.busy,
    onSelect: () => {
      void dictation.start()
      // Keep typing while speaking. Escape and the shortcut work from the draft.
      requestAnimationFrame(() => view.current?.focus())
    },
  }
  const voice = {
    label: 'Voice note',
    icon: <FileAudio />,
    disabled: dictation.busy,
    onSelect: () => show('voice'),
  }
  const liveVoice = useLiveVoiceMenu(chat, choices())
  const settings: ActionMenuProps['items'] = [
    ...(pins.computer || selectedComputer
      ? []
      : [
          {
            label: 'Computer',
            icon: <Monitor />,
            detail: 'Any authorized',
            panel: selectComputer,
          },
        ]),
    ...(pins.mode
      ? []
      : [
          {
            label: 'Approval mode',
            panelTitle: 'Approval mode for ' + rinkName(rink, state.rinks),
            icon: <ShieldCheck />,
            detail: modes[rink.mode],
            panel: access,
          },
        ]),
    ...(compact
      ? [
          {
            label: 'Model',
            icon: <Cpu />,
            detail: model?.name || modelId.split('/').at(-1),
            panel: (close: () => void) => <ModelMenu {...modelOptions} close={close} />,
          },
        ]
      : []),
  ]
  const plus: ActionMenuProps['items'] = target
    ? [...inserts, dictate, voice]
    : [
        ...inserts,
        dictate,
        voice,
        ...liveVoice,
        { label: 'Schedule message', icon: <Clock3 />, onSelect: () => show('schedule') },
        ...(!wide ? [{ label: 'Expand editor', icon: <Maximize2 />, onSelect: toggleWide }] : []),
        ...settings.map((item, i) => ({ ...item, separator: i === 0 })),
        {
          separator: true,
          label: 'Customize composer',
          icon: <Settings2 />,
          onSelect: () => show('pins'),
        },
      ]
  const showEffort = pins.effort && efforts.length > 0
  const rail =
    !target && (pins.computer || !!selectedComputer || pins.library || pins.mode || showEffort)
  const microphone =
    typeof navigator.mediaDevices?.getUserMedia === 'function' &&
    typeof MediaRecorder !== 'undefined' &&
    typeof OfflineAudioContext !== 'undefined'
  const empty = !document.body && !document.parts.length
  function toggleWide() {
    expand(!wide)
    view.current?.focus()
  }
  return (
    <div
      className="rk-draft"
      data-correction={target?.id}
      data-rail={rail || undefined}
      data-topic={compact || undefined}
      data-expanded={wide || undefined}
      onKeyDown={(e) => {
        if (e.code === 'Space' && e.shiftKey && (e.metaKey || e.ctrlKey) && !e.altKey) {
          e.preventDefault()
          if (!e.repeat) dictation.toggle()
          return
        }
        if (e.key === 'Escape' && !e.defaultPrevented && !dialog && dictation.escape()) {
          e.preventDefault()
          e.stopPropagation()
          return
        }
        if (
          e.key === 'Escape' &&
          (wide || correction) &&
          !dialog &&
          !region &&
          edit?.node.type !== 'region' &&
          !e.defaultPrevented
        ) {
          e.preventDefault()
          if (wide) toggleWide()
          else {
            e.stopPropagation()
            correction?.close()
          }
        }
      }}
    >
      <Surface region="draft" />
      <input
        type="file"
        ref={picker}
        hidden
        multiple
        onChange={(e) => {
          void files(Array.from(e.target.files ?? []))
          e.target.value = ''
        }}
      />
      {rail && (
        <div className="rk-composer-rail rk-composer-controls">
          {(pins.computer || selectedComputer) && (
            <Popover
              label="Choose Computer"
              trigger={(props) => (
                <Button
                  {...props}
                  size="small"
                  variant="quiet"
                  title={'Choose Computer · ' + computerLabel}
                >
                  <Monitor size={18} />
                  <span>{computerLabel}</span>
                  <ChevronDown size={12} data-chevron="" />
                </Button>
              )}
            >
              {selectComputer}
            </Popover>
          )}
          {pins.library && (
            <Button
              size="small"
              variant="quiet"
              aria-label="Library"
              title="Library"
              onClick={() => open('library')}
            >
              <Library size={18} />
              <span>Library</span>
            </Button>
          )}
          {pins.mode && (
            <ActionMenu
              size="small"
              iconOnly={false}
              label={'Approval mode for ' + rinkName(rink, state.rinks)}
              trigger={
                <>
                  <ShieldCheck size={18} />
                  <span>{modes[rink.mode]}</span>
                  <ChevronDown size={12} data-chevron="" />
                </>
              }
              items={access}
            />
          )}
          {showEffort && (
            <ActionMenu
              size="small"
              iconOnly={false}
              label="Reasoning effort"
              trigger={
                <>
                  <Brain size={18} />
                  <span>{effort ? effortLabel(effort) : 'Default'}</span>
                  <ChevronDown size={12} data-chevron="" />
                </>
              }
              items={reasoning}
            />
          )}
        </div>
      )}
      <div className="rk-compose">
        {retries}
        {failure && !received && (
          <div role="alert" className="rk-composer-alert">
            <span>{failure}</span>
            <button type="button" onClick={() => fail('')} aria-label="Dismiss">
              <X size={14} />
            </button>
          </div>
        )}
        {correction && (finished || stale) && (
          <div className="rk-correction-state" role="alert">
            {finished ? (
              'This work has ended. Your draft is still here.'
            ) : (
              <>
                <strong>This work has changed.</strong>
                {target?.correction && <p>{target.correction}</p>}
                {latest?.parts.map((part, i) =>
                  part.type === 'file' ? (
                    <button
                      key={i}
                      type="button"
                      className="act-link"
                      onClick={() => open('library', part.file + ':' + part.version)}
                    >
                      {fileInfo(state, part)?.name ?? 'Attachment'} · v{part.version}
                    </button>
                  ) : part.type === 'quote' ? (
                    <p key={i}>“{part.text}”</p>
                  ) : null,
                )}
                <Button
                  size="small"
                  variant="quiet"
                  onClick={() => {
                    change({ revision: correction.run.revision })
                    view.current?.focus()
                  }}
                >
                  Use revision {correction.run.revision}
                </Button>
              </>
            )}
          </div>
        )}
        {origin && (
          <div className="rk-address">
            <span>Replying to</span>
            <strong>
              {(origin?.role === 'assistant' ? summaryText(origin.body) : origin?.body) ||
                'Attachment'}
            </strong>
            <button type="button" onClick={cancel} aria-label="Cancel reply">
              <X size={14} />
            </button>
          </div>
        )}
        <References edits={document.edits} edit={select} remove={remove} open={edit?.pos} />
        {dictation.row}
        {!!uploads && (
          <p className="rk-composer-status" role="status">
            Adding {uploads === 1 ? 'attachment' : uploads + ' attachments'}…
          </p>
        )}
        <div className="rk-compose-line rk-composer-controls">
          <ActionMenu
            label={target ? 'Add to correction' : 'Add to message'}
            trigger={<Plus size={18} />}
            items={plus}
            size="small"
          />
          <div
            className="rk-edit"
            ref={root}
            data-empty={empty || undefined}
            data-placeholder={dictation.placeholder ?? placeholder}
          />
          {document.inline.map(({ node, pos }) => {
            const dom = view.current?.nodeDOM(pos)
            const host = dom instanceof Element ? dom.querySelector('[data-reference-icon]') : null
            return host && createPortal(<ReferenceIcon token={node} />, host, String(pos))
          })}
          <div className="rk-send-controls rk-composer-controls">
            {correction ? (
              <IconButton
                size="small"
                variant="quiet"
                label="Close correction"
                title="Close correction"
                onClick={correction.close}
              >
                <X size={18} />
              </IconButton>
            ) : compact ? (
              <span className="rk-topic-label" title={chat.title}>
                <TopicIcon chat={chat} />
                <span>{chat.title}</span>
              </span>
            ) : (
              <ModelButton {...modelOptions} />
            )}
            {wide && (
              <IconButton
                size="small"
                variant="quiet"
                label="Collapse editor"
                title="Collapse editor"
                onClick={toggleWide}
              >
                <Minimize2 size={18} />
              </IconButton>
            )}
            {microphone && !dictation.busy && (
              <IconButton
                size="small"
                variant="quiet"
                label="Dictate"
                title={'Dictate · ' + dictate.shortcut}
                onClick={dictate.onSelect}
              >
                <Mic size={17} />
              </IconButton>
            )}
            {responding && (
              <IconButton
                size="small"
                variant="quiet"
                label="Stop response"
                title="Stop response"
                onClick={stop}
              >
                <Square size={13} fill="currentColor" />
              </IconButton>
            )}
            <IconButton
              size="small"
              variant="solid"
              label={target ? 'Send correction' : 'Send message'}
              title="Send  ↵"
              data-send=""
              disabled={busy || !!uploads || dictation.busy || !valid || stale || finished}
              onClick={() => void send()}
            >
              <ArrowUp size={19} strokeWidth={2.2} />
            </IconButton>
          </div>
        </div>
      </div>
      {listing && (
        <Suggestions
          id={listId}
          options={options}
          index={index}
          move={move}
          choose={choose}
          preferBelow={!state.messages.some((m) => m.chat === chat.id)}
          detail={(t) => {
            if (t.type !== 'file') return 'Rink'
            const from = state.files.find((f) => f.file === t.file)?.chat
            return from === chat.id
              ? 'This chat'
              : (state.chats.find((c) => c.id === from)?.title ?? 'File')
          }}
        />
      )}
      {region || edit?.node.type === 'region' ? (
        <PointAndChat
          chat={chat.title}
          start={region}
          previous={edit?.node.type === 'region' ? edit.node : undefined}
          close={() => {
            preview(undefined)
            select(undefined)
          }}
          apply={(next) => {
            preview(undefined)
            select(undefined)
            const v = view.current
            if (!v) return
            const pos =
              edit && inspectDraft(v.state.doc).edits.find((e) => e.node === edit.node)?.pos
            if (edit && pos === undefined) return fail('This selection has changed. Try again.')
            insertToken(v, next, pos)
            // Let the modal release focus before returning to the insertion point.
            requestAnimationFrame(() => {
              if (view.current === v) v.focus()
            })
          }}
        />
      ) : (
        edit && (
          <EditRef
            key={edit.pos}
            item={edit}
            update={(next) => {
              if (view.current && next) insertToken(view.current, next, edit.pos)
              else remove(edit)
              select(undefined)
            }}
          />
        )
      )}
      {dialog === 'voice' && (
        <Voice
          key={key}
          onClose={() => show(undefined)}
          insert={write}
          onFile={(file, upload) => files([file], upload)}
        />
      )}
      {stopDialog}
      <Dialog title="Customize composer" open={dialog === 'pins'} onClose={() => show(undefined)}>
        <div className="rk-stack">
          <p className="rk-muted">Choose which controls stay visible in the composer.</p>
          {(Object.keys(pins) as (keyof typeof pins)[]).map((k) => (
            <Switch
              key={k}
              label={pinNames[k]}
              checked={pins[k]}
              onChange={() => pin({ ...pins, [k]: !pins[k] })}
            />
          ))}
        </div>
      </Dialog>
      <Dialog title="Schedule message" open={dialog === 'schedule'} onClose={() => show(undefined)}>
        <div className="rk-stack">
          <p>{document.body || 'Write the message you want to schedule in chat.'}</p>
          {draft.computer && <p>Computer · {computerLabel}</p>}
          <Field label={`Send to ${rinkName(rink, state.rinks)} in ${deviceZone()}`}>
            <DateTimeField label="Send at" value={date} onChange={when} />
          </Field>
          {failure && <p role="alert">{failure}</p>}
          <Button disabled={!date || !valid || busy} onClick={() => void send(true)}>
            Schedule
          </Button>
        </div>
      </Dialog>
    </div>
  )
}
