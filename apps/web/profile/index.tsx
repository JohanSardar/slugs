import './profile.css'
import { useApp } from '../client.ts'
import { FileView } from './FileView.tsx'
import { HistoryPanel } from './HistoryPanel.tsx'
import { RoutinesView } from './RoutinesView.tsx'
import { SettingsView } from './SettingsView.tsx'
import { SkillsView } from './SkillsView.tsx'
import { isSkill } from './mind.ts'

export type ProfileView = 'routines' | 'skills' | 'settings' | 'file' | 'history'

/** Links saved before these pages moved keep working. */
export function profileRoute(
  area: string | undefined,
  detail?: string,
): { tab: ProfileView | 'activity' | 'library'; detail?: string } {
  switch (area) {
    case 'library':
    case 'routines':
    case 'skills':
    case 'settings':
    case 'history':
      return { tab: area, detail }
    case 'file':
    case 'mind':
      return detail ? { tab: 'file', detail } : { tab: 'settings' }
    case 'memory':
    case 'context':
      return { tab: 'settings', detail: area }
    case 'setup':
      return { tab: 'settings', detail }
    default:
      return { tab: 'activity', detail }
  }
}

const fileOf = (detail?: string) => {
  try {
    return detail && decodeURIComponent(detail)
  } catch {
    return detail
  }
}
/** A file opens under Skills when it is one, and under Settings otherwise. */
export const homeTab = (view: ProfileView, detail?: string) =>
  view === 'routines'
    ? 'activity'
    : view === 'skills' ||
        ((view === 'file' || view === 'history') && isSkill(fileOf(detail) ?? ''))
      ? 'skills'
      : 'settings'

export function Profile({ view, id, detail }: { view: ProfileView; id: string; detail?: string }) {
  const app = useApp()
  const slug = app.state.slugs.find((r) => r.id === id)
  if (!slug) return null
  const file = fileOf(detail)
  const skill = view === 'file' && file && isSkill(file) ? file : undefined
  const afterHistory = () =>
    app.open('slug', slug.id + (file ? '/file/' + encodeURIComponent(file) : '/settings'))
  return (
    <div className="rk-pr" data-slug-profile={view}>
      {view === 'routines' && <RoutinesView slug={slug} selected={detail} />}
      {(view === 'skills' || skill) && (
        <SkillsView slug={slug} selected={skill ?? (detail === 'new' ? '' : undefined)} />
      )}
      {view === 'settings' && <SettingsView slug={slug} page={detail} />}
      {view === 'file' && !skill && <FileView slug={slug} file={file ?? 'SOUL.md'} />}
      {view === 'history' && (
        <HistoryPanel
          slug={slug}
          focusFile={file}
          onClose={afterHistory}
          onRestored={afterHistory}
        />
      )}
    </div>
  )
}
