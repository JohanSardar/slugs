import { deleteWallpaperBlob, useMediaUrl } from './media.ts'
import { useId, useState, type ReactNode } from 'react'
import { Button, IconButton, Switch } from '@ghoul/ui'
import { ImagePlus, Minus, Plus, Trash2 } from 'lucide-react'
import { Select, type SelectOption } from '../Select.tsx'
import { Background } from './Background.tsx'
import { Surface } from './Surface.tsx'
import { navigationHeight } from './palette.ts'
import {
  blankScene,
  defaultOpacity,
  pictures,
  regions,
  roles,
  treatments,
  type Region,
  type Scene,
  type Source,
} from './scenes.ts'
import type { AppearanceProps } from './Appearance.tsx'
import type { Density, FontChoice, ResolvedAppearance } from './types.ts'

const notes: Record<Region, string> = {
  window: 'Behind every pane',
  rail: 'Navigation and conversations',
  chat: 'Messages and replies',
  draft: 'Where you type',
  card: 'Rich replies and your messages',
  detail: 'Inspector and Settings',
}

const DENSITY: ReadonlyArray<{ id: Density; label: string }> = [
  { id: 'tight', label: 'Tight' },
  { id: 'compact', label: 'Compact' },
  { id: 'relaxed', label: 'Relaxed' },
]

const FONTS: ReadonlyArray<{ id: FontChoice; label: string }> = [
  { id: 'system', label: 'System' },
  { id: 'sans', label: 'Sans' },
  { id: 'serif', label: 'Serif' },
  { id: 'mono', label: 'Mono' },
]

/**
 * A clickable miniature of the window. Choosing a part shows its controls
 * beside the preview and every change applies to the live app at once.
 */
export function ScenePicker({
  value,
  onChange,
  upload,
  paused,
  defaults,
  resolved,
}: AppearanceProps & {
  upload: (region: Region) => void
  paused: boolean
  defaults: Record<string, string>
  resolved: ResolvedAppearance
}) {
  const id = useId()
  const [region, setRegion] = useState<Region>('window')
  const scene = value.scene ?? blankScene
  const patch = (next: Partial<Scene>) => onChange({ ...value, scene: { ...scene, ...next } })
  const customized =
    value.scene ||
    value.wallpaper.kind === 'media' ||
    value.density !== 'compact' ||
    value.font !== 'system' ||
    value.scale !== 14
  return (
    <section className="rk-ap-section rk-studio" aria-labelledby={id}>
      <div className="rk-ap-heading">
        <div>
          <h3 id={id} className="rk-ap-title">
            Customize
          </h3>
          <span className="rk-ap-hint">Choose a part of the window to change it.</span>
        </div>
        {customized && (
          <Button
            variant="quiet"
            size="small"
            onClick={() =>
              onChange({
                ...value,
                scene:
                  scene.pill ||
                  Object.keys(scene.overrides ?? {}).length ||
                  scene.treatment !== 'Theme' ||
                  scene.joined
                    ? { ...scene, layers: blankScene.layers }
                    : null,
                wallpaper: value.wallpaper.kind === 'media' ? { kind: 'preset' } : value.wallpaper,
              })
            }
          >
            Reset artwork
          </Button>
        )}
      </div>
      <div className="rk-studio-body">
        <div className="rk-studio-preview">
          <Preview value={value} resolved={resolved} region={region} select={setRegion} />
        </div>
        <div className="rk-studio-panel" key={region} role="group" aria-labelledby={id + '-part'}>
          <div className="rk-studio-panel-head">
            <h4 id={id + '-part'}>{regions[region]}</h4>
            <span className="rk-ap-hint">{notes[region]}</span>
          </div>
          <Artwork
            value={value}
            onChange={onChange}
            region={region}
            upload={upload}
            paused={paused}
          />
          {region === 'window' && (
            <Switch
              label="Join panes"
              checked={scene.joined}
              onChange={(e) => patch({ joined: e.target.checked })}
            />
          )}
          {region === 'rail' && (
            <>
              <Segment
                label="Density"
                hint={navigationHeight(value.density) + ' px rows'}
                options={DENSITY}
                value={value.density}
                onChange={(density) => onChange({ ...value, density })}
              />
              <Color
                role="selection"
                scene={scene}
                fallback={defaults['--row-fill']}
                patch={patch}
              />
            </>
          )}
          {region === 'chat' && (
            <>
              <Segment
                label="Font"
                hint="Interface typeface"
                options={FONTS}
                value={value.font}
                onChange={(font) => onChange({ ...value, font })}
              />
              <Scale value={value.scale} onChange={(scale) => onChange({ ...value, scale })} />
              <Segment
                label="Trip replies"
                hint="Stops with photos"
                options={[
                  { id: 'original', label: 'Original' },
                  { id: 'story', label: 'Story' },
                ]}
                value={value.trip}
                onChange={(trip) => onChange({ ...value, trip })}
              />
              <Color role="text" scene={scene} fallback={defaults['--ink']} patch={patch} />
              <Color role="secondary" scene={scene} fallback={defaults['--muted']} patch={patch} />
            </>
          )}
          {region === 'draft' && (
            <Color role="model" scene={scene} fallback={defaults['--model-fill']} patch={patch} />
          )}
          {region === 'card' && (
            <>
              <Segment
                label="Finish"
                hint="Cards and message bubbles"
                options={treatments.map((t) => ({ id: t, label: t }))}
                value={scene.treatment}
                onChange={(treatment) => patch({ treatment })}
              />
              <div className="rk-ap-row">
                <div className="rk-ap-label-col">
                  <span className="rk-ap-label">Bubble color</span>
                  <span className="rk-ap-hint">
                    {scene.pill ? scene.pill : 'Matches the accent'}
                  </span>
                </div>
                <div className="rk-studio-color">
                  <input
                    type="color"
                    className="rk-ap-swatch"
                    aria-label="Bubble color"
                    value={scene.pill ?? defaults['--pill']}
                    onChange={(e) => patch({ pill: e.target.value })}
                  />
                  {scene.pill && (
                    <Button size="small" variant="quiet" onClick={() => patch({ pill: undefined })}>
                      Match accent
                    </Button>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </section>
  )
}

function Preview({
  value,
  resolved,
  region,
  select,
}: {
  value: AppearanceProps['value']
  resolved: ResolvedAppearance
  region: Region
  select: (region: Region) => void
}) {
  const wallpaper = value.wallpaper.kind === 'media' ? value.wallpaper : null
  const url = useMediaUrl(wallpaper?.id)
  const part = (key: Region, children?: ReactNode) => (
    <button
      type="button"
      className="rk-mock-part"
      data-part={key}
      aria-pressed={key === region}
      aria-label={'Edit ' + regions[key]}
      title={regions[key]}
      onClick={(event) => {
        event.stopPropagation()
        select(key)
      }}
    >
      <Surface region={key} />
      {children}
      <span className="rk-mock-label" aria-hidden>
        {regions[key]}
      </span>
    </button>
  )
  return (
    <div
      className="rk-mock"
      data-joined={value.scene?.joined || undefined}
      data-material={value.scene ? value.scene.treatment : undefined}
      aria-label="Window preview"
      role="group"
    >
      <div className="rk-mock-backdrop" aria-hidden>
        <Background
          backdropCss={resolved.backdropCss}
          backdropImageUrl={resolved.backdropImageUrl}
          mediaUrl={url}
          mediaKind={wallpaper?.mediaKind ?? null}
          animateVideo={false}
        />
      </div>
      {part('window')}
      <div className="rk-mock-panes">
        {part(
          'rail',
          <span className="rk-mock-lines" aria-hidden>
            <i data-active />
            <i />
            <i />
            <i />
          </span>,
        )}
        <div className="rk-mock-main">
          {part(
            'chat',
            <span className="rk-mock-lines rk-mock-chat" aria-hidden>
              <i data-user />
              <i />
              <i />
            </span>,
          )}
          {part(
            'card',
            <span className="rk-mock-lines" aria-hidden>
              <i />
              <i />
            </span>,
          )}
          {part(
            'draft',
            <span className="rk-mock-lines" aria-hidden>
              <i />
            </span>,
          )}
        </div>
        {part(
          'detail',
          <span className="rk-mock-lines" aria-hidden>
            <i />
            <i />
            <i />
          </span>,
        )}
      </div>
    </div>
  )
}

function Artwork({
  value,
  onChange,
  region,
  upload,
  paused,
}: AppearanceProps & {
  region: Region
  upload: (region: Region) => void
  paused: boolean
}) {
  const scene = value.scene ?? blankScene
  const active = scene.layers[region]
  const local = value.artwork[region]
  const setLayer = (layer: Partial<Scene['layers'][Region]>) =>
    onChange({
      ...value,
      scene: { ...scene, layers: { ...scene.layers, [region]: { ...active, ...layer } } },
    })
  const thumb = (src: string) => <img className="rk-studio-thumb" src={src} alt="" />
  const options: SelectOption<Source>[] = [
    {
      value: 'through',
      label:
        region === 'window' ? 'Theme backdrop' : region === 'card' ? 'Card finish' : 'See through',
    },
    { value: 'plain', label: 'Plain' },
    ...(local ? [{ value: 'local' as const, label: local.name, detail: 'Your file' }] : []),
    ...(value.wallpaper.kind === 'media'
      ? [{ value: 'upload' as const, label: value.wallpaper.name, detail: 'Your file' }]
      : []),
    ...(
      Object.entries(pictures) as [
        keyof typeof pictures,
        (typeof pictures)[keyof typeof pictures],
      ][]
    ).map(([key, p]) => ({
      value: key,
      label: p.name,
      detail: 'video' in p ? 'Video' : undefined,
      icon: thumb(p.image),
    })),
  ]
  const adjustable =
    active.source !== 'plain' && !(active.source === 'through' && region === 'window')
  const hasVideo = (Object.keys(regions) as Region[]).some((key) => {
    const { source } = scene.layers[key]
    return source === 'local'
      ? value.artwork[key]?.mediaKind === 'video'
      : source === 'upload'
        ? value.wallpaper.kind === 'media' && value.wallpaper.mediaKind === 'video'
        : source !== 'plain' && source !== 'through' && 'video' in pictures[source]
  })
  return (
    <>
      <div className="rk-ap-row">
        <div className="rk-ap-label-col">
          <span className="rk-ap-label">Artwork</span>
        </div>
        <Select
          size="small"
          label={regions[region] + ' artwork'}
          value={active.source}
          options={options}
          onChange={(source) => setLayer({ source })}
        />
      </div>
      {adjustable && (
        <Range
          label="Image opacity"
          unit="%"
          max={100}
          value={active.opacity ?? defaultOpacity(region)}
          onChange={(opacity) => setLayer({ opacity })}
        />
      )}
      {adjustable && (
        <Range
          label="Blur"
          unit=" px"
          max={40}
          value={active.blur}
          onChange={(blur) => setLayer({ blur })}
        />
      )}
      <div className="rk-ap-actions">
        <Button variant="quiet" size="small" onClick={() => upload(region)}>
          <ImagePlus size={14} aria-hidden />
          Choose image or video
        </Button>
        {local && (
          <Button
            variant="quiet"
            size="small"
            onClick={() => {
              const artwork = { ...value.artwork }
              delete artwork[region]
              onChange({
                ...value,
                artwork,
                scene:
                  active.source === 'local'
                    ? {
                        ...scene,
                        layers: { ...scene.layers, [region]: { ...active, source: 'through' } },
                      }
                    : scene,
              })
              void deleteWallpaperBlob(local.id).catch(() => {})
            }}
          >
            <Trash2 size={14} aria-hidden />
            Remove {local.name}
          </Button>
        )}
      </div>
      {hasVideo && region === 'window' && (
        <Switch
          label={paused ? 'Video paused by reduced motion' : 'Play video'}
          checked={!paused && value.wallpaperMotion}
          disabled={paused}
          onChange={(e) => onChange({ ...value, wallpaperMotion: e.target.checked })}
        />
      )}
    </>
  )
}

function Range({
  label,
  unit,
  max,
  value,
  onChange,
}: {
  label: string
  unit: string
  max: number
  value: number
  onChange: (value: number) => void
}) {
  const id = useId()
  return (
    <div className="rk-ap-row">
      <div className="rk-ap-label-col">
        <label htmlFor={id} className="rk-ap-label">
          {label}
        </label>
        <span className="rk-ap-hint rk-ap-tabular">
          {value}
          {unit}
        </span>
      </div>
      <input
        id={id}
        type="range"
        className="rk-ap-range"
        min={0}
        max={max}
        value={value}
        style={{ '--fill': (value / max) * 100 + '%' } as React.CSSProperties}
        onChange={(e) => onChange(e.target.valueAsNumber)}
      />
    </div>
  )
}

function Segment<T extends string>({
  label,
  hint,
  options,
  value,
  onChange,
}: {
  label: string
  hint: string
  options: ReadonlyArray<{ id: T; label: string }>
  value: T
  onChange: (value: T) => void
}) {
  const id = useId()
  return (
    <div className="rk-ap-row">
      <div className="rk-ap-label-col">
        <span id={id} className="rk-ap-label">
          {label}
        </span>
        <span className="rk-ap-hint">{hint}</span>
      </div>
      <div className="rk-ap-segment" role="group" aria-labelledby={id}>
        {options.map((opt) => (
          <Button
            key={opt.id}
            variant="quiet"
            size="small"
            aria-pressed={value === opt.id}
            onClick={() => onChange(opt.id)}
          >
            {opt.label}
          </Button>
        ))}
      </div>
    </div>
  )
}

function Scale({ value, onChange }: { value: number; onChange: (value: number) => void }) {
  const id = useId()
  return (
    <div className="rk-ap-row">
      <div className="rk-ap-label-col">
        <label htmlFor={id} className="rk-ap-label">
          Text scale
        </label>
        <span className="rk-ap-hint rk-ap-tabular">{value} px</span>
      </div>
      <div className="rk-ap-scale">
        <IconButton
          label="Decrease text scale"
          variant="quiet"
          size="small"
          disabled={value <= 12}
          onClick={() => onChange(Math.max(12, value - 1))}
        >
          <Minus size={14} aria-hidden="true" />
        </IconButton>
        <input
          id={id}
          className="rk-ap-range"
          type="range"
          min={12}
          max={18}
          step={1}
          value={value}
          style={{ '--fill': ((value - 12) / 6) * 100 + '%' } as React.CSSProperties}
          onChange={(event) => onChange(Number(event.target.value))}
        />
        <IconButton
          label="Increase text scale"
          variant="quiet"
          size="small"
          disabled={value >= 18}
          onClick={() => onChange(Math.min(18, value + 1))}
        >
          <Plus size={14} aria-hidden="true" />
        </IconButton>
      </div>
    </div>
  )
}

function Color({
  role,
  scene,
  fallback,
  patch,
}: {
  role: keyof typeof roles
  scene: Scene
  fallback: string | undefined
  patch: (next: Partial<Scene>) => void
}) {
  const hex = scene.overrides?.[role]
  return (
    <div className="rk-ap-row">
      <div className="rk-ap-label-col">
        <span className="rk-ap-label">{roles[role]}</span>
        <span className="rk-ap-hint">{hex ?? 'Theme'}</span>
      </div>
      <div className="rk-studio-color">
        <input
          type="color"
          className="rk-ap-swatch"
          aria-label={roles[role] + ' color'}
          value={hex ?? toHex(fallback)}
          onChange={(e) => patch({ overrides: { ...scene.overrides, [role]: e.target.value } })}
        />
        {hex && (
          <Button
            size="small"
            variant="quiet"
            aria-label={'Reset ' + roles[role]}
            onClick={() => patch({ overrides: { ...scene.overrides, [role]: undefined } })}
          >
            Reset
          </Button>
        )}
      </div>
    </div>
  )
}

/** Color inputs only take #rrggbb. Theme tokens can be any CSS color. */
function toHex(color: string | undefined) {
  return color && /^#[0-9a-f]{6}$/i.test(color) ? color : '#808080'
}
