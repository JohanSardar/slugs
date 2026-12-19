import { computerName } from '../computers/name.ts'
import { activityPlace, useReadingPlace } from '../activity/place.ts'
import { slugName } from '../profile/types.ts'
import { useLayoutEffect, useRef, useState } from 'react'
import { IconButton } from '@ghoul/ui'
import { ArrowLeft, ChevronRight, History, Monitor, Plus } from 'lucide-react'
import type { Computer, Slug, Rule } from '../../../packages/contracts/index.ts'
import { Activity } from '../activity/index.tsx'
import { focusNext, useRefocus } from '../activity/shared.tsx'
import { useApp, WorkspaceContext } from '../client.ts'
import { running, verbs } from '../instance.ts'
import { liveLine, LiveText, WorkIcon } from '../Runs.tsx'
import { RoutineForm } from './RoutineForm.tsx'
import { RoutineRow } from './RoutineRow.tsx'

function ComputerCard({ computer, slug }: { computer?: Computer; slug: Slug }) {
  const app = useApp()
  const setup = !computer || computer.location === 'unconfigured'
  const status = setup
    ? undefined
    : computer.control === app.state.device
      ? 'You control'
      : computer.state === 'sleeping'
        ? 'Asleep'
        : computer.state.charAt(0).toUpperCase() + computer.state.slice(1)
  return (
    <button
      type="button"
      className="rk-slug-row rk-slug-computer"
      onClick={() => app.open('computers', computer?.id ?? 'slug:' + slug.id)}
    >
      <Monitor size={17} aria-hidden />
      <span>
        {computer
          ? computerName(computer, app.state)
          : slugName(slug, app.state.slugs) + '’s Computer'}
      </span>
      {status && <small>{status}</small>}
      <ChevronRight size={16} aria-hidden />
    </button>
  )
}

// Keep the shared Activity controls and their links inside the individual inspector.
function WorkDetails({ slug, id }: { slug: string; id?: string }) {
  const app = useApp()
  return (
    <WorkspaceContext.Provider
      value={{
        ...app,
        open(view, target, setupDecision) {
          if (view === 'library') {
            const file = app.state.files.find((f) => f.file + ':' + f.version === target)
            return app.open(
              'slug',
              (file?.slug ?? slug) + '/library' + (target ? '/' + target : ''),
            )
          }
          if (view !== 'activity') return app.open(view, target, setupDecision)
          const owner = app.state.runs.find((r) => r.id === target)?.slug ?? slug
          app.open('slug', owner + '/activity' + (target ? '/' + target : ''))
        },
      }}
    >
      <Activity slug={slug} id={id} />
    </WorkspaceContext.Provider>
  )
}

export function ActivityOverview({ slug, selected }: { slug: Slug; selected?: string }) {
  const app = useApp()
  const place = activityPlace(app.state.device, slug.id)
  const [show, select] = useState(place.open && !selected ? 'all' : 'overview')
  const reading = useReadingPlace(app.state.device + '/' + slug.id + '/' + (selected ?? show))
  function setShow(value: 'overview' | 'all') {
    place.open = value === 'all'
    select(value)
  }
  const runs = app.state.runs.filter((r) => r.slug === slug.id)
  const current = runs.filter(running)
  const [editing, edit] = useState<Rule | 'new'>()
  const routines = app.state.routines.filter((r) => r.slug === slug.id)
  const computers = app.state.computers.filter(
    (c) => c.owner === slug.id || c.members.includes(slug.id),
  )
  const go = (view: string) => app.open('slug', slug.id + '/' + view)
  useRefocus()
  const search = useRef<HTMLButtonElement>(null)
  const returning = useRef(false)
  useLayoutEffect(() => {
    if (show !== 'overview' || !returning.current) return
    returning.current = false
    search.current?.focus()
  }, [show])

  if (show !== 'overview' || selected) {
    return (
      <div ref={reading} className="rk-slug-overview">
        {show === 'all' && (
          <button
            className="rk-slug-back"
            type="button"
            onClick={() => {
              returning.current = true
              setShow('overview')
            }}
          >
            <ArrowLeft size={14} aria-hidden /> Activity
          </button>
        )}
        <WorkDetails slug={slug.id} id={show === 'all' ? undefined : selected} />
      </div>
    )
  }

  return (
    <div ref={reading} className="rk-slug-overview">
      <h3>
        Current work
        {runs.some((r) => !running(r)) && (
          <IconButton
            size="small"
            variant="quiet"
            ref={search}
            data-activity-history
            label="Search activity history"
            title="Search activity history"
            onClick={() => {
              focusNext('.rk-slug-back')
              setShow('all')
            }}
          >
            <History size={14} />
          </IconButton>
        )}
      </h3>
      {current.length === 0 && <p className="rk-slug-empty">Ready when you are.</p>}
      {current.map((run) => {
        const status = run.state
        const title =
          run.kind === 'chat' && !run.parent
            ? (app.state.chats.find((c) => c.id === run.chat)?.title ?? run.title)
            : run.title
        const line = liveLine(run, app.state)
        return (
          <div key={run.id} className="rk-slug-job">
            <button
              className="rk-slug-step"
              type="button"
              data-run={run.id}
              onClick={() => go('activity/' + run.id)}
            >
              <WorkIcon run={run} size={17} />
              <span>
                <strong dir="auto">{title}</strong>
                <small>
                  <LiveText
                    live={status === 'running'}
                    text={[
                      run.kind === 'chat' && run.parent && 'Follow-up',
                      line && line !== title ? line : verbs[status],
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  />
                </small>
              </span>
              <ChevronRight size={12} aria-hidden />
            </button>
          </div>
        )
      })}
      {computers.length > 1 && <h3>Computers</h3>}
      {computers.length ? (
        computers.map((computer) => (
          <ComputerCard key={computer.id} computer={computer} slug={slug} />
        ))
      ) : (
        <ComputerCard slug={slug} />
      )}
      <h3>
        <button type="button" onClick={() => go('routines')}>
          Routines <ChevronRight size={14} aria-hidden />
        </button>
        <button type="button" aria-label="New routine" onClick={() => edit('new')}>
          <Plus size={15} aria-hidden /> New
        </button>
      </h3>
      {routines.map((rule) => (
        <RoutineRow key={rule.id} rule={rule} size={17} onOpen={() => edit(rule)} />
      ))}
      {editing && (
        <RoutineForm
          slug={slug}
          rule={editing === 'new' ? undefined : editing}
          close={() => edit(undefined)}
        />
      )}
    </div>
  )
}
