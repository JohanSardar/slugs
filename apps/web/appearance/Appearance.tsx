import { ScenePicker } from './ScenePicker.tsx'
import { blankScene, type Region } from './scenes.ts'
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { Button, Switch } from '@ghoul/ui'
import { Select } from '../Select.tsx'
import {
  Check,
  FileCode2,
  Film,
  Image as ImageIcon,
  Monitor,
  Moon,
  RotateCcw,
  Sun,
  Trash2,
} from 'lucide-react'
import {
  classifyMediaFile,
  clearAllWallpaperBlobs,
  createWallpaperId,
  deleteWallpaperBlob,
  saveWallpaperBlob,
} from './media.ts'
import { normalizeHexInput, PRESET_LIST } from './palette.ts'
import { DEFAULT_THEME } from './types.ts'
import type { ColorMode, PresetId, Theme } from './types.ts'
import type { ImportMessage } from './theme.worker.ts'
import type { VsCodeImportResult } from './vscode.ts'
import { parseVsCodeTheme } from './vscode.ts'

export type AppearanceProps = {
  value: Theme
  onChange: (next: Theme) => void
}

type StatusNote = {
  tone: 'info' | 'error'
  text: string
}

const MODE_OPTIONS: ReadonlyArray<{ id: ColorMode; label: string }> = [
  { id: 'auto', label: 'Auto' },
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
  { id: 'system', label: 'System' },
]

export function Appearance({
  value,
  onChange,
  resolved,
}: AppearanceProps & { resolved: import('./types.ts').ResolvedAppearance }) {
  const idPrefix = useId()
  const uploadRegion = useRef<Region>('window')
  const mediaInputRef = useRef<HTMLInputElement | null>(null)
  const vscodeInputRef = useRef<HTMLInputElement | null>(null)

  const importer = useRef<Worker | null>(null)
  const importButton = useRef<HTMLButtonElement>(null)
  const [variantIndex, setVariantIndex] = useState('0')
  const current = useRef(value)
  useLayoutEffect(() => {
    current.current = value
  }, [value])
  useEffect(
    () => () => {
      importer.current?.terminate()
      importer.current = null
    },
    [],
  )
  const [labels, setLabels] = useState<string[]>([])
  const [reading, setReading] = useState(false)

  const [hexDraft, setHexDraft] = useState(value.accent ?? resolved.accentSeed)
  const [accentNote, setAccentNote] = useState<StatusNote | null>(null)
  const [wallpaperNote, setWallpaperNote] = useState<StatusNote | null>(null)
  const [vscodeNote, setVscodeNote] = useState<StatusNote | null>(null)
  const [pasteOpen, setPasteOpen] = useState(false)
  const [pasteDraft, setPasteDraft] = useState('')

  useEffect(() => {
    setHexDraft(value.accent ?? resolved.accentSeed)
  }, [value.accent, resolved.accentSeed])

  function selectPreset(preset: PresetId) {
    stopImport()
    onChange({
      ...value,
      preset,
      imported: null,
      accent: null,
    })
    setAccentNote(null)
  }

  function handleAccentPicker(nextColor: string) {
    const normalized = normalizeHexInput(nextColor)
    if (!normalized) return
    setHexDraft(normalized)
    setAccentNote(null)
    onChange({ ...value, accent: normalized })
  }

  function handleAccentText(raw: string) {
    setHexDraft(raw)
    if (!raw.trim()) {
      setAccentNote(null)
      return
    }
    const normalized = normalizeHexInput(raw)
    if (normalized) {
      setAccentNote(null)
      onChange({ ...value, accent: normalized })
    }
  }

  function handleAccentBlur() {
    if (!hexDraft.trim()) {
      setHexDraft(resolved.accentSeed)
      setAccentNote(null)
      return
    }
    const normalized = normalizeHexInput(hexDraft)
    if (!normalized) {
      setHexDraft(value.accent ?? resolved.accentSeed)
      setAccentNote({ tone: 'error', text: 'Enter a valid color such as #a13d21.' })
    } else {
      setHexDraft(normalized)
      setAccentNote(null)
    }
  }

  async function handleWallpaperFile(file: File | undefined) {
    if (!file) return
    const target = uploadRegion.current
    const mediaKind = classifyMediaFile(file)
    if (!mediaKind) {
      setWallpaperNote({
        tone: 'error',
        text: 'Choose a supported image (PNG, JPEG, WebP, GIF, AVIF) or video (MP4, WebM, MOV) file.',
      })
      return
    }

    const previousId = value.artwork[target]?.id
    const id = createWallpaperId()

    try {
      await saveWallpaperBlob(id, file)
      if (previousId) {
        deleteWallpaperBlob(previousId).catch(() => {})
      }
      const scene = current.current.scene ?? blankScene
      const media = {
        kind: 'media',
        id,
        mediaKind,
        name: file.name || (mediaKind === 'video' ? 'Custom video' : 'Custom image'),
        mime: file.type || (mediaKind === 'video' ? 'video/mp4' : 'image/png'),
      } as const
      onChange({
        ...current.current,
        artwork: { ...current.current.artwork, [target]: media },
        scene: {
          ...scene,
          layers: { ...scene.layers, [target]: { ...scene.layers[target], source: 'local' } },
        },
      })
      setWallpaperNote({
        tone: 'info',
        text: `Saved ${mediaKind} on this device.`,
      })
    } catch {
      setWallpaperNote({
        tone: 'error',
        text: 'Could not store this file in browser storage. Try a smaller file or check storage permissions.',
      })
    }
  }

  function removeCustomWallpaper() {
    const previousId = value.wallpaper.kind === 'media' ? value.wallpaper.id : null
    onChange({
      ...value,
      wallpaper: { kind: 'preset' },
    })
    setWallpaperNote({ tone: 'info', text: 'Custom wallpaper removed.' })
    if (previousId) {
      deleteWallpaperBlob(previousId).catch(() => {})
    }
  }

  function stopImport() {
    importer.current?.terminate()
    importer.current = null
    setReading(false)
    setLabels([])
    setVscodeNote(null)
  }

  function applyTheme(result: VsCodeImportResult) {
    setReading(false)
    if (!result.ok) {
      setVscodeNote({ tone: 'error', text: result.error })
      return false
    }
    stopImport()
    onChange({
      ...current.current,
      imported: result.theme,
      accent: null,
    })
    const suffix = result.warnings.length > 0 ? ` ${result.warnings[0]}` : ''
    setVscodeNote({
      tone: 'info',
      text: `Imported "${result.theme.name}".${suffix}`,
    })
    return true
  }

  function handleVsCodeFile(file: File | undefined) {
    if (!file) return
    stopImport()
    setPasteOpen(false)
    setReading(true)
    function failed() {
      stopImport()
      setVscodeNote({ tone: 'error', text: 'Could not open the theme file.' })
    }
    let choosing = false
    try {
      const worker = new Worker(new URL('./theme.worker.ts', import.meta.url), { type: 'module' })
      importer.current = worker
      worker.onmessage = ({ data }: MessageEvent<ImportMessage>) => {
        if (worker !== importer.current) return
        if ('labels' in data) {
          setReading(false)
          choosing = true
          setVariantIndex('0')
          setLabels(data.labels)
        } else if (!applyTheme(data) && !choosing) {
          worker.terminate()
          importer.current = null
        }
      }
      worker.onerror = () => {
        if (worker === importer.current) failed()
      }
      worker.postMessage(file)
    } catch {
      failed()
    }
  }

  function applyVariant() {
    if (!importer.current) return
    setReading(true)
    setVscodeNote(null)
    importButton.current?.focus()
    importer.current.postMessage(Number(variantIndex))
  }

  function cancelImport() {
    stopImport()
    importButton.current?.focus()
  }

  function handleResetAll() {
    stopImport()
    onChange(DEFAULT_THEME)
    setAccentNote(null)
    setWallpaperNote(null)
    setPasteOpen(false)
    setPasteDraft('')
    clearAllWallpaperBlobs().catch(() => {})
  }

  const isDefault =
    !Object.keys(value.artwork).length &&
    !value.scene &&
    value.preset === DEFAULT_THEME.preset &&
    value.trip === DEFAULT_THEME.trip &&
    value.mode === DEFAULT_THEME.mode &&
    value.accent === DEFAULT_THEME.accent &&
    value.density === DEFAULT_THEME.density &&
    value.font === DEFAULT_THEME.font &&
    value.scale === DEFAULT_THEME.scale &&
    value.motion === DEFAULT_THEME.motion &&
    value.wallpaper.kind === DEFAULT_THEME.wallpaper.kind &&
    value.wallpaperMotion === DEFAULT_THEME.wallpaperMotion &&
    value.imported === null

  return (
    <div className="rk-ap" aria-label="Appearance settings">
      <section className="rk-ap-section" aria-labelledby={`${idPrefix}-presets`}>
        <div className="rk-ap-heading">
          <h3 id={`${idPrefix}-presets`} className="rk-ap-title">
            Theme
          </h3>
          <span className="rk-ap-hint">
            {value.imported ? `VS Code · ${value.imported.name}` : resolved.dark ? 'Dark' : 'Light'}
          </span>
        </div>

        <div className="rk-ap-presets" role="group" aria-label="Theme presets">
          {PRESET_LIST.map((preset) => {
            const preview = resolved.dark ? preset.dark : preset.light
            const selected = !value.imported && value.preset === preset.id
            return (
              <button
                key={preset.id}
                type="button"
                className="rk-ap-preset"
                aria-pressed={selected}
                onClick={() => selectPreset(preset.id)}
              >
                <span
                  className="rk-ap-preview"
                  aria-hidden="true"
                  style={
                    preview.backdropImageUrl
                      ? {
                          backgroundImage: `url("${preview.backdropImageUrl}")`,
                          backgroundSize: 'cover',
                          backgroundPosition: 'center',
                        }
                      : { background: preview.backdrop }
                  }
                >
                  <span className="rk-ap-preview-rail" style={{ background: preview.rail }} />
                  <span className="rk-ap-preview-panel" style={{ background: preview.surface }}>
                    <span className="rk-ap-preview-accent" style={{ background: preview.accent }} />
                  </span>
                </span>
                <span className="rk-ap-preset-meta">
                  <span className="rk-ap-preset-name">
                    {preset.name}
                    {selected && <Check size={14} aria-hidden />}
                  </span>
                  <span className="rk-ap-preset-desc">{preset.description}</span>
                </span>
              </button>
            )
          })}
        </div>

        {value.imported ? (
          <div className="rk-ap-imported-row">
            <FileCode2 size={15} aria-hidden="true" />
            <span className="rk-ap-imported-name">
              Imported theme: <strong>{value.imported.name}</strong>
            </span>
            <Button
              variant="quiet"
              size="small"
              onClick={() => {
                stopImport()
                onChange({ ...value, imported: null, accent: null })
              }}
            >
              Clear
            </Button>
          </div>
        ) : null}
      </section>

      {!value.imported && (
        <section className="rk-ap-section" aria-labelledby={`${idPrefix}-mode`}>
          <div className="rk-ap-row">
            <div className="rk-ap-label-col">
              <h3 id={`${idPrefix}-mode`} className="rk-ap-title">
                Color mode
              </h3>
              <span className="rk-ap-hint">Auto uses the original theme</span>
            </div>
            <div className="rk-ap-segment" role="group" aria-labelledby={`${idPrefix}-mode`}>
              {MODE_OPTIONS.map((opt) => {
                const active = value.mode === opt.id
                return (
                  <Button
                    key={opt.id}
                    variant="quiet"
                    size="small"
                    aria-pressed={active}
                    onClick={() => onChange({ ...value, mode: opt.id })}
                  >
                    {opt.id === 'light' ? <Sun size={14} aria-hidden="true" /> : null}
                    {opt.id === 'dark' ? <Moon size={14} aria-hidden="true" /> : null}
                    {opt.id === 'system' ? <Monitor size={14} aria-hidden="true" /> : null}
                    {opt.label}
                  </Button>
                )
              })}
            </div>
          </div>
        </section>
      )}

      <section className="rk-ap-section" aria-labelledby={`${idPrefix}-accent`}>
        <div className="rk-ap-row">
          <div className="rk-ap-label-col">
            <h3 id={`${idPrefix}-accent`} className="rk-ap-title">
              Accent color
            </h3>
            <span className="rk-ap-hint">{value.accent ? 'Custom' : 'Theme default'}</span>
          </div>
          <div className="rk-ap-accent-row">
            <input
              type="color"
              className="rk-ap-swatch"
              aria-label="Pick accent color"
              value={value.accent ?? resolved.accentSeed}
              onChange={(event) => handleAccentPicker(event.target.value)}
            />
            <input
              className="rk-ap-hex"
              aria-label="Accent hex color"
              spellCheck={false}
              autoComplete="off"
              value={hexDraft}
              placeholder="#a13d21"
              onChange={(event) => handleAccentText(event.target.value)}
              onBlur={handleAccentBlur}
            />
            {value.accent ? (
              <Button
                variant="quiet"
                size="small"
                onClick={() => {
                  onChange({ ...value, accent: null })
                  setAccentNote(null)
                }}
              >
                Use theme default
              </Button>
            ) : null}
          </div>
        </div>

        {resolved.accentAdjusted ? (
          <p className="rk-ap-note" role="status">
            <span
              className="rk-ap-chip"
              aria-hidden="true"
              style={{ background: resolved.tokens['--accent'] }}
            />
            Adjusted to <code>{resolved.tokens['--accent']}</code> to keep controls and text
            readable.
          </p>
        ) : null}

        {accentNote ? (
          <p
            className={accentNote.tone === 'error' ? 'rk-ap-error' : 'rk-ap-note'}
            role={accentNote.tone === 'error' ? 'alert' : 'status'}
          >
            {accentNote.text}
          </p>
        ) : null}
      </section>

      <ScenePicker
        resolved={resolved}
        defaults={resolved.style as Record<string, string>}
        value={value}
        paused={resolved.reducedMotion}
        onChange={(next) => {
          stopImport()
          onChange(next)
        }}
        upload={(region) => {
          uploadRegion.current = region
          mediaInputRef.current?.click()
        }}
      />
      <input
        ref={mediaInputRef}
        className="rk-ap-sr-file"
        type="file"
        tabIndex={-1}
        accept="image/*,video/*"
        aria-label="Choose image or video wallpaper"
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          void handleWallpaperFile(file)
        }}
      />
      {value.wallpaper.kind === 'media' ? (
        <div className="rk-ap-media-card">
          <div className="rk-ap-media-info">
            {value.wallpaper.mediaKind === 'video' ? (
              <Film size={15} aria-hidden="true" />
            ) : (
              <ImageIcon size={15} aria-hidden="true" />
            )}
            <span className="rk-ap-media-name" title={value.wallpaper.name}>
              {value.wallpaper.name}
            </span>
            <span className="rk-ap-hint">
              {value.wallpaper.mediaKind === 'video' ? 'Video' : 'Image'}
            </span>
            <Button variant="quiet" size="small" onClick={removeCustomWallpaper}>
              <Trash2 size={14} aria-hidden="true" />
              Remove
            </Button>
          </div>

          {value.wallpaper.mediaKind === 'video' ? (
            <div className="rk-ap-video-motion">
              <Switch
                label="Animate video wallpaper"
                checked={value.wallpaperMotion && !resolved.reducedMotion}
                disabled={resolved.reducedMotion}
                onChange={(event) => onChange({ ...value, wallpaperMotion: event.target.checked })}
              />
              {resolved.reducedMotion ? (
                <span className="rk-ap-hint">Paused while Reduce motion is on.</span>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {wallpaperNote ? (
        <p
          className={wallpaperNote.tone === 'error' ? 'rk-ap-error' : 'rk-ap-note'}
          role={wallpaperNote.tone === 'error' ? 'alert' : 'status'}
        >
          {wallpaperNote.text}
        </p>
      ) : null}

      <section className="rk-ap-section" aria-labelledby={`${idPrefix}-vscode`}>
        <div className="rk-ap-heading">
          <h3 id={`${idPrefix}-vscode`} className="rk-ap-title">
            VS Code color theme
          </h3>
          <span className="rk-ap-hint">JSON, JSONC or VSIX</span>
        </div>

        <div className="rk-ap-actions">
          <Button
            variant="quiet"
            size="small"
            ref={importButton}
            onClick={() => vscodeInputRef.current?.click()}
          >
            <FileCode2 size={14} aria-hidden="true" />
            Import theme file
          </Button>
          <Button
            variant="quiet"
            size="small"
            aria-expanded={pasteOpen}
            onClick={() => {
              stopImport()
              setPasteOpen((open) => !open)
            }}
          >
            {pasteOpen ? 'Hide paste' : 'Paste JSONC'}
          </Button>
          <input
            ref={vscodeInputRef}
            className="rk-ap-sr-file"
            type="file"
            tabIndex={-1}
            accept=".vsix,.json,.jsonc,application/json,text/plain"
            aria-label="Import VS Code color theme JSON, JSONC or VSIX"
            onChange={(event) => {
              const file = event.target.files?.[0]
              event.target.value = ''
              handleVsCodeFile(file)
            }}
          />
        </div>

        {labels.length > 0 || reading ? (
          <div className="rk-ap-paste">
            {labels.length > 0 ? (
              <>
                <div className="rk-ap-row">
                  <span className="rk-ap-paste-label">Theme variant</span>
                  <Select
                    size="small"
                    label="Theme variant"
                    value={variantIndex}
                    options={labels.map((label, index) => ({ value: String(index), label }))}
                    onChange={setVariantIndex}
                  />
                </div>
              </>
            ) : null}
            <div className="rk-ap-actions">
              {labels.length > 0 ? (
                <Button size="small" disabled={reading} onClick={applyVariant}>
                  Apply theme
                </Button>
              ) : null}
              <Button variant="quiet" size="small" onClick={cancelImport}>
                Cancel
              </Button>
              {reading ? (
                <span className="rk-ap-note" role="status">
                  Reading theme…
                </span>
              ) : null}
            </div>
          </div>
        ) : null}

        {pasteOpen ? (
          <div className="rk-ap-paste">
            <label className="rk-ap-paste-label" htmlFor={`${idPrefix}-paste-area`}>
              VS Code theme JSONC
            </label>
            <textarea
              id={`${idPrefix}-paste-area`}
              className="rk-ap-textarea"
              rows={5}
              value={pasteDraft}
              placeholder={
                '{\n  // Paste VS Code color theme JSONC\n  "name": "My Theme",\n  "colors": { "editor.background": "#1f1f1f" }\n}'
              }
              onChange={(event) => setPasteDraft(event.target.value)}
            />
            <div className="rk-ap-actions">
              <Button
                variant="solid"
                size="small"
                onClick={() => {
                  const ok = applyTheme(parseVsCodeTheme(pasteDraft))
                  if (ok) setPasteOpen(false)
                }}
              >
                Apply theme
              </Button>
              <Button
                variant="quiet"
                size="small"
                onClick={() => {
                  setPasteDraft('')
                  setPasteOpen(false)
                }}
              >
                Cancel
              </Button>
            </div>
          </div>
        ) : null}

        {vscodeNote ? (
          <p
            className={vscodeNote.tone === 'error' ? 'rk-ap-error' : 'rk-ap-note'}
            role={vscodeNote.tone === 'error' ? 'alert' : 'status'}
          >
            {vscodeNote.text}
          </p>
        ) : null}
      </section>
      <section className="rk-ap-section" aria-labelledby={`${idPrefix}-motion`}>
        <div className="rk-ap-row">
          <div className="rk-ap-label-col">
            <h3 id={`${idPrefix}-motion`} className="rk-ap-title">
              Motion
            </h3>
            <span className="rk-ap-hint">
              {value.motion === 'system'
                ? resolved.reducedMotion
                  ? 'Following system (reduced)'
                  : 'Following system'
                : value.motion === 'reduce'
                  ? 'Reduced (0ms transitions & paused video)'
                  : 'Full motion'}
            </span>
          </div>
          <div className="rk-ap-motion-controls">
            <Switch
              label="Reduce motion"
              checked={resolved.reducedMotion}
              onChange={(event) =>
                onChange({
                  ...value,
                  motion: event.target.checked ? 'reduce' : 'full',
                })
              }
            />
            {value.motion !== 'system' ? (
              <Button
                variant="quiet"
                size="small"
                onClick={() => onChange({ ...value, motion: 'system' })}
              >
                System
              </Button>
            ) : null}
          </div>
        </div>
      </section>

      <div className="rk-ap-footer">
        <Button variant="quiet" size="small" disabled={isDefault} onClick={handleResetAll}>
          <RotateCcw size={14} aria-hidden="true" />
          Reset appearance
        </Button>
      </div>
    </div>
  )
}
