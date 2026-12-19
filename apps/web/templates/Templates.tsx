import { useRef, useState, type ReactNode } from 'react'
import { ActionMenu, Button, Dialog, SearchList } from '@ghoul/ui'
import { ChevronDown, Copy, Download, FolderOpen } from 'lucide-react'
import type { Mind, ModelOption, Rink } from '../../../packages/contracts/index.ts'
import { Disclosure } from '../ghoul/index.ts'
import { rinkName } from '../profile/types.ts'
import { Mark } from '../Mark.tsx'
import { download, marks, readTemplate, select, type Settings } from './template.ts'
import './templates.css'

type Props = {
  rinks: Rink[]
  models: ModelOption[]
  draft: Settings
  apply: (settings: Settings) => void
  children: ReactNode
}

type Source = { name?: string; settings: Settings }

function documentLabel(file: string) {
  if (file === 'SOUL.md') return 'Personality'
  if (file === 'AGENTS.md') return 'Instructions'
  return 'Skill'
}

export function Instructions({ files, update }: { files: Mind; update: (next: Mind) => void }) {
  const entries = Object.entries(files)
  if (!entries.length) return null
  return (
    <div>
      {entries.map(([name, value]) => (
        <Disclosure key={name} className="rk-template-file" summary={<bdi>{name}</bdi>}>
          <textarea
            rows={4}
            aria-label={name}
            value={value}
            onChange={(e) => update({ ...files, [name]: e.target.value })}
          />
          <Button
            variant="quiet"
            size="small"
            onClick={(e) => {
              const next = { ...files }
              delete next[name]
              e.currentTarget.form
                ?.querySelector<HTMLButtonElement>('.rk-template-actions > button')
                ?.focus()
              update(next)
            }}
          >
            Remove from draft
          </Button>
        </Disclosure>
      ))}
    </div>
  )
}

function RinkList({
  rinks,
  models,
  pick,
}: Pick<Props, 'rinks' | 'models'> & { pick: (r: Rink) => void }) {
  const [query, search] = useState('')
  return (
    <SearchList
      label="Find a Slug"
      placeholder="Find a Slug"
      query={query}
      onQuery={search}
      empty="No matching Slugs."
      items={rinks
        .filter((r) => rinkName(r, rinks).toLowerCase().includes(query.trim().toLowerCase()))
        .map((r) => ({
          id: r.id,
          label: rinkName(r, rinks),
          icon: <Mark rink={r} decorative />,
          detail: models.find((m) => m.id === r.model)?.name ?? r.model,
          onSelect: () => pick(r),
        }))}
    />
  )
}

function Review({
  source: { name, settings },
  models,
  apply,
  close,
}: Pick<Props, 'apply' | 'models'> & { source: Source; close: () => void }) {
  const [keys, setKeys] = useState(new Set<string>())
  const { mark, model, mind } = settings
  const save = name === undefined
  function choice(key: string, label: string, detail?: ReactNode) {
    return (
      <label>
        <input
          type="checkbox"
          checked={keys.has(key)}
          onKeyDown={(e) => {
            // Enter on a checkbox must not submit the surrounding New Slug form.
            if (e.key === 'Enter') e.preventDefault()
          }}
          onChange={(e) => {
            const next = new Set(keys)
            if (e.target.checked) next.add(key)
            else next.delete(key)
            setKeys(next)
          }}
        />
        <span>{label}</span>
        {detail}
      </label>
    )
  }
  return (
    <Dialog title={save ? 'Save as template' : 'Choose settings'} open onClose={close}>
      <div className="rk-template-review">
        <small>
          {save ? (
            'Choose what to save in a local JSON file. Check the text for private details.'
          ) : (
            <>
              Choose what to copy from <bdi>{name}</bdi>. Check the text for private details.
            </>
          )}
        </small>
        {mark !== undefined &&
          choice(
            'mark',
            'Mark',
            <Mark rink={{ name: String((mark % marks.length) + 1), mark }} size={21} />,
          )}
        {model &&
          choice(
            'model',
            'Model',
            <small>
              {model}
              {!models.some((m) => m.id === model) && ' · Unavailable here'}
            </small>,
          )}
        {Object.entries(mind).map(([file, body]) => (
          <div key={file}>
            {choice(
              file,
              documentLabel(file),
              <small>
                <bdi>{file}</bdi>
              </small>,
            )}
            <div className="rk-template-text">{body || <small>Empty document</small>}</div>
          </div>
        ))}
      </div>
      <footer>
        <Button variant="quiet" onClick={close}>
          Cancel
        </Button>
        <Button
          disabled={!keys.size}
          onClick={() => {
            const chosen = select(settings, keys)
            if (save) download(chosen)
            else apply(chosen)
            close()
          }}
        >
          {save ? 'Download template' : 'Apply to draft'}
        </Button>
      </footer>
    </Dialog>
  )
}

export function Templates({ rinks, models, draft, apply, children }: Props) {
  const [source, review] = useState<Source>()
  const [error, fail] = useState('')
  const actions = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const reading = useRef<File | null>(null)
  function open(next: Source) {
    reading.current = null
    fail('')
    review(next)
  }
  async function load(file: File) {
    reading.current = file
    fail('')
    try {
      const settings = await readTemplate(file)
      if (reading.current === file) open({ name: file.name, settings })
    } catch {
      if (reading.current === file)
        fail('Couldn’t read this template. Choose a Slug template in JSON format.')
    }
  }
  return (
    <>
      {error && <div role="alert">{error}</div>}
      <div ref={actions} className="rk-template-actions">
        <ActionMenu
          label="Slug"
          iconOnly={false}
          trigger={
            <>
              Templates <ChevronDown size={13} />
            </>
          }
          items={[
            ...(rinks.length
              ? [
                  {
                    label: 'Duplicate a Slug',
                    icon: <Copy />,
                    panel: (close: () => void) => (
                      <RinkList
                        rinks={rinks}
                        models={models}
                        pick={(r) => {
                          close()
                          open({ name: rinkName(r, rinks), settings: select(r) })
                        }}
                      />
                    ),
                  },
                ]
              : []),
            {
              label: 'Open template…',
              icon: <FolderOpen />,
              onSelect: () => input.current?.click(),
            },
            {
              label: 'Save as template…',
              icon: <Download />,
              separator: true,
              onSelect: () => open({ settings: select(draft) }),
            },
          ]}
        />
        <input
          ref={input}
          hidden
          type="file"
          accept=".json,application/json"
          aria-label="Open Slug template"
          onChange={(e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (file) void load(file)
          }}
        />
        {children}
      </div>
      {source && (
        <Review
          source={source}
          models={models}
          apply={(settings) => {
            apply(settings)
            // Added files can move the returning focus below the visible draft.
            requestAnimationFrame(() => actions.current?.scrollIntoView({ block: 'nearest' }))
          }}
          close={() => review(undefined)}
        />
      )}
    </>
  )
}
