import { Button } from '@ghoul/ui'
import { BookOpen, Pencil, Plus } from 'lucide-react'
import type { Slug } from '../../../packages/contracts/index.ts'
import { useApp } from '../client.ts'
import { PanelPage } from './PanelPage.tsx'
import { excerpt, fileTitle, useMind } from './mind.ts'
import { leaveFrom, useReturn } from './Rows.tsx'
import { SkillDialog } from './SkillDialog.tsx'

export function SkillsView({ slug, selected }: { slug: Slug; selected?: string }) {
  const app = useApp()
  const mind = useMind(app, slug)
  const {
    skills,
    saved,
    state: { skillDrafts },
  } = mind
  const list = useReturn(slug.id)
  return (
    <PanelPage title="Skills">
      <div className="rk-skills" ref={list}>
        <header>
          <span>
            {!skills.length
              ? 'No skills yet'
              : skills.length === 1
                ? '1 skill'
                : skills.length + ' skills'}
          </span>
          <Button
            variant="quiet"
            size="small"
            data-row="new"
            onClick={() => app.open('slug', slug.id + '/skills/new')}
          >
            <Plus size={15} aria-hidden /> {skillDrafts[''] ? 'Resume draft' : 'Create skill'}
          </Button>
        </header>
        {skills.length > 0 && (
          <div className="rk-setting-list">
            {skills.map((file) => {
              const draft = skillDrafts[file]
              const title = fileTitle(file)
              return (
                <button
                  key={file}
                  type="button"
                  className="rk-setting rk-setting-link"
                  data-row={file}
                  aria-label={'Edit ' + title}
                  onClick={() => app.open('slug', slug.id + '/file/' + encodeURIComponent(file))}
                >
                  <BookOpen size={16} className="rk-setting-icon" aria-hidden />
                  <span className="rk-setting-text">
                    <strong>{title}</strong>
                    <small>{excerpt(draft?.body ?? saved[file] ?? '') || 'No preview'}</small>
                  </span>
                  {draft && <small className="rk-setting-value">Unsaved</small>}
                  <Pencil size={15} aria-hidden />
                </button>
              )
            })}
          </div>
        )}
      </div>
      {selected !== undefined && (
        <SkillDialog
          slug={slug}
          file={selected}
          mind={mind}
          close={(row) => {
            leaveFrom(slug.id, row || 'new')
            app.open('slug', slug.id + '/skills')
          }}
        />
      )}
    </PanelPage>
  )
}
