import { rgb, formatHex, parse as parseColor } from 'culori'
import { parse as parseJsonc, printParseErrorCode } from 'jsonc-parser'
import type { ParseError } from 'jsonc-parser'
import type { ImportedTheme } from './types.ts'

export type VsCodeImportResult =
  { ok: true; theme: ImportedTheme; warnings: string[] } | { ok: false; error: string }

export function isRecord(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === Object.prototype
  )
}

function parseOpaqueHex(raw: unknown, base?: string): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed || trimmed.toLowerCase() === 'transparent') return null
  const parsed = parseColor(trimmed)
  if (!parsed) return null
  if (parsed.alpha !== undefined && parsed.alpha <= 0) {
    return null
  }
  if (base && parsed.alpha !== undefined && parsed.alpha < 1) {
    const from = rgb(parsed),
      to = rgb(base)
    if (from && to) {
      const mix = (a: number, b: number) => a * parsed.alpha! + b * (1 - parsed.alpha!)
      return (
        formatHex({
          mode: 'rgb',
          r: mix(from.r, to.r),
          g: mix(from.g, to.g),
          b: mix(from.b, to.b),
        }) ?? null
      )
    }
  }
  const opaque = { ...parsed, alpha: 1 }
  const hex = formatHex(opaque)
  return hex ? hex.toLowerCase() : null
}

function pickFirstColor(
  colors: Record<string, unknown>,
  keys: readonly string[],
  base?: string,
): string | null {
  for (const key of keys) {
    if (!Object.hasOwn(colors, key)) continue
    const hex = parseOpaqueHex(colors[key], base)
    if (hex) return hex
  }
  return null
}

function pickAccentFromTokenColors(root: Record<string, unknown>): string | null {
  const tokens = root.tokenColors
  if (!Array.isArray(tokens)) return null
  const preferredScopes = [
    'keyword',
    'entity.name.function',
    'storage.type',
    'support.function',
    'string',
  ]
  for (const preferred of preferredScopes) {
    for (const entry of tokens) {
      if (!isRecord(entry) || !isRecord(entry.settings)) continue
      const scope = entry.scope
      const scopes =
        typeof scope === 'string'
          ? scope.split(',').map((s) => s.trim())
          : Array.isArray(scope)
            ? scope.filter((s): s is string => typeof s === 'string')
            : []
      if (scopes.some((s) => s === preferred || s.startsWith(`${preferred}.`))) {
        const hex = parseOpaqueHex(entry.settings.foreground)
        if (hex) return hex
      }
    }
  }
  return null
}

function deriveThemeName(root: Record<string, unknown>, fallbackName?: string): string {
  if (typeof root.name === 'string' && root.name.trim()) {
    return root.name.trim()
  }
  if (fallbackName && fallbackName.trim()) {
    const cleaned = fallbackName
      .trim()
      .replace(/\.(jsonc?|color-theme\.jsonc?)$/i, '')
      .replace(/[-_]+/g, ' ')
      .trim()
    if (cleaned) return cleaned
  }
  return 'Imported VS Code theme'
}

export function parseVsCodeTheme(rawText: string, fallbackName?: string): VsCodeImportResult {
  try {
    return mapTheme(readJsonc(rawText), fallbackName)
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Invalid theme file.' }
  }
}

export function readJsonc(rawText: string): Record<string, unknown> {
  const cleaned = rawText.replace(/^\uFEFF/, '').trim()
  if (!cleaned) throw new Error('Theme file is empty.')
  const errors: ParseError[] = []
  const parsed: unknown = parseJsonc(cleaned, errors, { allowTrailingComma: true })
  if (errors.length) {
    throw new Error(
      `Could not parse JSONC (${printParseErrorCode(errors[0].error)}). Check for syntax issues.`,
    )
  }
  if (!isRecord(parsed)) throw new Error('Expected a JSON object.')
  return parsed
}

export function mapTheme(
  parsed: Record<string, unknown>,
  fallbackName?: string,
): VsCodeImportResult {
  const colorsObj = isRecord(parsed.colors)
    ? parsed.colors
    : isRecord(parsed['workbench.colorCustomizations'])
      ? parsed['workbench.colorCustomizations']
      : null

  const hasInclude = typeof parsed.include === 'string' && parsed.include.trim().length > 0

  if (!colorsObj) {
    if (hasInclude) {
      return {
        ok: false,
        error:
          'This theme relies on an external "include" file and has no standalone "colors" block. Choose a self-contained VS Code color theme JSON/JSONC.',
      }
    }
    return {
      ok: false,
      error: 'No "colors" object found. Choose a VS Code color theme JSON or JSONC file.',
    }
  }

  const bg = pickFirstColor(colorsObj, [
    'editor.background',
    'sideBar.background',
    'panel.background',
    'activityBar.background',
    'titleBar.activeBackground',
    'statusBar.background',
  ])

  if (!bg) {
    if (hasInclude) {
      return {
        ok: false,
        error:
          'This theme inherits its background from an external "include" file. Choose a self-contained VS Code color theme with a visible background color.',
      }
    }
    return {
      ok: false,
      error:
        'Could not find a valid visible background color (such as "editor.background" or "sideBar.background").',
    }
  }

  const rail = pickFirstColor(
    colorsObj,
    ['sideBar.background', 'activityBar.background', 'titleBar.activeBackground'],
    bg,
  )

  const ink = pickFirstColor(
    colorsObj,
    [
      'editor.foreground',
      'foreground',
      'sideBar.foreground',
      'panelTitle.activeForeground',
      'input.foreground',
      'titleBar.activeForeground',
    ],
    bg,
  )

  const accent =
    pickFirstColor(
      colorsObj,
      [
        'textLink.foreground',
        'focusBorder',
        'button.background',
        'activityBarBadge.background',
        'statusBar.background',
        'list.activeSelectionBackground',
        'editorCursor.foreground',
        'tab.activeBorder',
      ],
      bg,
    ) ?? pickAccentFromTokenColors(parsed)

  const link = pickFirstColor(colorsObj, ['textLink.foreground', 'textLink.activeForeground'], bg)

  const danger = pickFirstColor(
    colorsObj,
    ['errorForeground', 'editorError.foreground', 'inputValidation.errorBorder'],
    bg,
  )

  const warnings: string[] = []
  if (hasInclude) {
    warnings.push('External "include" references were skipped; using colors present in this file.')
  }
  if (!ink) {
    warnings.push('No foreground color found; derived readable text automatically.')
  }
  if (!accent) {
    warnings.push('No accent color found; keeping fallback accent.')
  }

  const theme: ImportedTheme = {
    name: deriveThemeName(parsed, fallbackName),
    bg,
  }
  const roles = {
    railInk: 'sideBar.foreground',
    input: 'input.background',
    inputInk: 'input.foreground',
    placeholder: 'input.placeholderForeground',
    inputBorder: 'input.border',
    selection: 'list.activeSelectionBackground',
    selectionInk: 'list.activeSelectionForeground',
    hover: 'list.hoverBackground',
    button: 'button.background',
    buttonInk: 'button.foreground',
    focus: 'focusBorder',
    raised: 'editorWidget.background',
    muted: 'descriptionForeground',
    border: 'panel.border',
    quote: 'textBlockQuote.background',
  } as const
  for (const key of Object.keys(roles) as (keyof typeof roles)[]) {
    const base =
      key === 'selection' || key === 'hover' || key === 'railInk'
        ? (rail ?? bg)
        : key === 'selectionInk'
          ? (theme.selection ?? rail ?? bg)
          : key === 'buttonInk'
            ? (theme.button ?? bg)
            : key === 'inputInk' || key === 'placeholder' || key === 'inputBorder'
              ? (theme.input ?? bg)
              : bg
    const color = parseOpaqueHex(colorsObj[roles[key]], base)
    if (color) theme[key] = color
  }
  if (rail) theme.rail = rail
  if (ink) theme.ink = ink
  if (accent) theme.accent = accent
  if (link) theme.link = link
  if (danger) theme.danger = danger

  return { ok: true, theme, warnings }
}
