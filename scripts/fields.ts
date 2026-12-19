import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ESLint, Linter, Rule } from 'eslint'
import {
  transform,
  type BoxShadow,
  type Declaration,
  type Rule as CssRule,
  type Selector,
  type SelectorComponent,
  type TokenOrValue,
} from 'lightningcss'

/*
 * Rinkie draws its own selects, date and time pickers and field surfaces. Native ones
 * bring a white box and the system's own colors into every theme. The rules here also
 * reject the other patterns the owner banned. docs/frontend.md lists them.
 */
const pickers = {
  selector: 'JSXOpeningElement[name.name="select"]',
  message:
    'Use Select from apps/web/ghoul, or SearchPicker for a long list. A native select ignores the theme.',
}
const moments = {
  selector:
    'JSXOpeningElement[name.name="input"] > JSXAttribute[name.name="type"] Literal[value=/^(date|time|datetime-local|month|week)$/]',
  message:
    'Use DateField, TimeField or DateTimeField from apps/web/ghoul. Native date and time inputs ignore the theme.',
}

const disclosures = {
  selector: 'JSXOpeningElement[name.name=/^(details|summary)$/]',
  message:
    'Use Disclosure from apps/web/ghoul. Native details and summary snap open and draw the system marker.',
}

// A setup command or a variable the reader would set by hand on the server.
const sysadmin = [
  String.raw`\bRINKIE_[A-Z]`,
  String.raw`\bDOCKER_HOST\b`,
  String.raw`\b(npm|pnpm|yarn)\s+(start|run|install|ci)\b`,
  String.raw`\bdocker\s+(run|compose|context)\b`,
  String.raw`\bcurl\s+(-|https?:)`,
].join('|')
const assignment = String.raw`\b(?!RINKIE_|DOCKER_HOST=)[A-Z][A-Z0-9]*_[A-Z0-9_]+=`
const anyText = (pattern: string, literal = '') =>
  `JSXText[value=/${pattern}/], Literal[value=/${pattern}/]${literal}, TemplateElement[value.raw=/${pattern}/]`
const dumps = [
  anyText(sysadmin),
  // A placeholder can show the NAME=value format that a field accepts.
  anyText(assignment, ':not(JSXAttribute[name.name="placeholder"] > Literal)'),
].map((selector) => ({
  selector,
  message:
    'Never show environment variables, terminal commands or restart instructions in the product. Do the setup for the person, or offer one plain-language action such as a Connect button.',
}))

const dialogs = ['alert', 'confirm', 'prompt']
const dialogMessage =
  'Use Dialog from @ghoul/ui, or confirm inline beside the action. A browser dialog ignores the theme and blocks the app.'

/** Adds these bans to another config's rules, which a second config block would replace. */
export function banNativeFields(rules: Linter.RulesRecord): Linter.RulesRecord {
  const current = rules['no-restricted-syntax']
  return {
    ...rules,
    'no-restricted-syntax': [
      'error',
      ...(Array.isArray(current) ? current.slice(1) : []),
      pickers,
      moments,
      disclosures,
      ...dumps,
    ],
    // Scope-aware, so a component can still name its own function `confirm`.
    'no-restricted-globals': [
      'error',
      ...dialogs.map((name) => ({ name, message: dialogMessage })),
    ],
    'no-restricted-properties': [
      'error',
      ...['window', 'globalThis'].flatMap((object) =>
        dialogs.map((property) => ({ object, property, message: dialogMessage })),
      ),
    ],
  } as Linter.RulesRecord
}

// Surfaces that are white in the light theme. `Field` and `Canvas` are the system's white.
const surfaces = ['--surface', '--raised', '--gh-surface', '--gh-raised']
const systemWhite = ['white', 'field', 'canvas']
const ticks = /^(checkbox|radio|range|color|file|submit|button)$/

/** Classes that some input, textarea or select in the app wears. */
let worn: Set<string> | undefined
function fieldClasses() {
  if (worn) return worn
  worn = new Set()
  const root = 'apps/web'
  for (const entry of readdirSync(root, { recursive: true, encoding: 'utf8' })) {
    if (!entry.endsWith('.tsx') || /(^|\/)(dist|node_modules)\//.test(entry)) continue
    const source = readFileSync(join(root, entry), 'utf8')
    for (const [tag] of source.matchAll(/<(?:input|textarea|select)\b(?:[^>]|=>)*>/g)) {
      if (/type="(checkbox|radio|range|color|file)"/.test(tag)) continue
      for (const name of /className="([^"]+)"/.exec(tag)?.[1].split(/\s+/) ?? []) worn.add(name)
    }
  }
  return worn
}

/** Whether a selector ends at a text field, rather than at something beside or inside one. */
function isField(selector: Selector): boolean {
  const from = selector.map((c) => c.type).lastIndexOf('combinator') + 1
  const subject = selector.slice(from)
  if (
    subject.some(
      (c) =>
        c.type === 'pseudo-element' ||
        (c.type === 'attribute' && c.name === 'type' && ticks.test(c.operation?.value ?? '')),
    )
  )
    return false
  return subject.some(
    (c) =>
      (c.type === 'type' && ['input', 'textarea', 'select'].includes(c.name)) ||
      (c.type === 'class' && fieldClasses().has(c.name)) ||
      (c.type === 'pseudo-class' &&
        (c.kind === 'is' || c.kind === 'where') &&
        c.selectors.some(isField)),
  )
}

// A tint mixes a surface into something else. Only the plain surface is a white box.
const plain = (value: TokenOrValue[]): boolean =>
  value.some(
    (v) =>
      (v.type === 'var' &&
        (surfaces.includes(v.value.name.ident) || plain(v.value.fallback ?? []))) ||
      (v.type === 'token' &&
        v.value.type === 'ident' &&
        systemWhite.includes(v.value.value.toLowerCase())) ||
      (v.type === 'color' && white(v.value)),
  )
function white(color: unknown): boolean {
  if (typeof color === 'string') return systemWhite.includes(color.toLowerCase())
  const c = color as { type?: string; r?: number; g?: number; b?: number; alpha?: number }
  return c.type === 'rgb' && c.alpha === 1 && c.r === 255 && c.g === 255 && c.b === 255
}

interface Style {
  selectors: Selector[]
  /** The selectors of the rules this one is nested in, outermost first. */
  parents: Selector[][]
  declarations: Declaration[]
  /** Inside `@media (forced-colors: active)`, where backgrounds vanish and borders are the cue. */
  forced: boolean
  loc: { line: number; column: number }
}
/** Visits every block of declarations in a stylesheet, nested ones included. */
function eachStyle(context: Rule.RuleContext, visit: (style: Style) => void) {
  const open: CssRule[] = []
  transform({
    filename: context.filename,
    code: Buffer.from(context.sourceCode.text),
    errorRecovery: true,
    visitor: {
      Rule(rule) {
        if (rule.type === 'style' || rule.type === 'nested-declarations') {
          const parents = open.flatMap((r) => (r.type === 'style' ? [r.value.selectors] : []))
          const { declarations, loc } = rule.value
          visit({
            // Declarations after a nested block, or in a nested @media, style the rule around them.
            selectors: rule.type === 'style' ? rule.value.selectors : (parents.pop() ?? []),
            parents,
            declarations: [
              ...(declarations?.declarations ?? []),
              ...(declarations?.importantDeclarations ?? []),
            ],
            forced: open.some(
              (r) =>
                r.type === 'media' && JSON.stringify(r.value.query).includes('"forced-colors"'),
            ),
            loc: { line: loc.line + 1, column: loc.column - 1 },
          })
        }
        open.push(rule)
      },
      RuleExit() {
        open.pop()
      },
    },
  })
}

const noWhiteFields: Rule.RuleModule = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      white:
        'A text field must not be a white box. Tint it with color-mix(in srgb, var(--ink) 4%, transparent), or use .rk-text.',
    },
  },
  create: (context) => ({
    Program() {
      eachStyle(context, ({ selectors, declarations, loc }) => {
        if (!selectors.some(isField)) return
        const boxed = declarations.some((d) =>
          d.property === 'background'
            ? d.value.some((layer) => white(layer.color))
            : d.property === 'background-color'
              ? white(d.value)
              : d.property === 'unparsed' &&
                ['background', 'background-color'].includes(d.value.propertyId.property) &&
                plain(d.value.value),
        )
        if (boxed) context.report({ loc, messageId: 'white' })
      })
    },
  }),
}

/** Whether a match styles the element itself (2), something inside it (1) or neither (0). */
type Reach = 0 | 1 | 2
function reach(
  selectors: Selector[],
  parents: Selector[][],
  hit: (c: SelectorComponent) => boolean,
): Reach {
  const each = selectors.map((selector) => {
    let found: Reach = 0
    for (const c of selector) {
      if (c.type === 'combinator') {
        const inside = c.value === 'child' || c.value === 'descendant'
        if (found === 2) found = inside ? 1 : 0
        continue
      }
      let here: Reach = hit(c) ? 2 : 0
      if (c.type === 'nesting' && parents.length)
        here = reach(parents[parents.length - 1], parents.slice(0, -1), hit)
      if (c.type === 'pseudo-class' && (c.kind === 'is' || c.kind === 'where'))
        here = reach(c.selectors, parents, hit)
      if (here > found) found = here
    }
    return found
  })
  return Math.max(0, ...each) as Reach
}

/** The current tab, section or choice, however the control says so. */
const isCurrent = (c: SelectorComponent) => {
  if (c.type !== 'attribute') return false
  const value = c.operation?.value
  return /^aria-(pressed|selected|checked)$/.test(c.name)
    ? value === 'true'
    : /^(aria-current|data-(active|current|selected))$/.test(c.name) && value !== 'false'
}
const isFocus = (c: SelectorComponent): boolean =>
  c.type === 'pseudo-class' &&
  (['focus', 'focus-visible', 'focus-within'].includes(c.kind) ||
    (c.kind === 'has' && c.selectors.some((s) => s.some(isFocus))))

const clear = (color: unknown) => (color as { alpha?: number }).alpha === 0
const says = (value: TokenOrValue[], words: RegExp) =>
  value.some((v) => v.type === 'token' && v.value.type === 'ident' && words.test(v.value.value))

/** A hard shadow pushed straight down, or straight up from the inside, draws a line along the bottom. */
const line = (inset: boolean, [x = 0, y = 0, blur = 0, spread = 0]: number[]) =>
  x === 0 && blur === 0 && spread <= 0 && (inset ? y <= -1 : y >= 1.5)
const px = (length: BoxShadow['xOffset']) =>
  length.type === 'value' ? length.value.value : Number.NaN
/** Each layer of a shadow that uses variables, up to the first length a variable hides. */
function layers(value: TokenOrValue[]) {
  const all = [{ inset: false, lengths: [] as number[], done: false }]
  for (const v of value) {
    const layer = all[all.length - 1]
    if (v.type === 'token' && v.value.type === 'comma')
      all.push({ inset: false, lengths: [], done: false })
    else if (v.type === 'token' && v.value.type === 'ident' && v.value.value === 'inset')
      layer.inset = true
    else if (v.type === 'length' && !layer.done) layer.lengths.push(v.value.value)
    else if (v.type === 'token' && v.value.type === 'number' && !layer.done)
      layer.lengths.push(v.value.value)
    else if (!(v.type === 'token' && v.value.type === 'white-space') && layer.lengths.length)
      layer.done = true
  }
  return all
}
const shadowLine = (d: Declaration) =>
  d.property === 'box-shadow'
    ? d.value.some(
        (s) => !clear(s.color) && line(s.inset, [s.xOffset, s.yOffset, s.blur, s.spread].map(px)),
      )
    : d.property === 'unparsed' &&
      d.value.propertyId.property === 'box-shadow' &&
      layers(d.value.value).some((s) => line(s.inset, s.lengths))

const borderLine = (d: Declaration) => {
  if (d.property === 'border-bottom' || d.property === 'border-block-end') {
    const { width, style, color } = d.value
    const none = width.type === 'length' && px(width.value) === 0
    return !none && style !== 'none' && style !== 'hidden' && !clear(color)
  }
  // The usual form: every tab has a clear border and the current one colors it in.
  if (d.property === 'border-bottom-color') return !clear(d.value)
  if (d.property === 'border-bottom-width')
    return d.value.type !== 'length' || px(d.value.value) !== 0
  return (
    d.property === 'unparsed' &&
    ['border-bottom', 'border-block-end', 'border-bottom-color'].includes(
      d.value.propertyId.property,
    ) &&
    !says(d.value.value, /^(none|hidden|transparent)$/i)
  )
}
const underline = (d: Declaration) =>
  d.property === 'text-decoration'
    ? d.value.line.includes('underline')
    : d.property === 'text-decoration-line'
      ? d.value.includes('underline')
      : d.property === 'unparsed' &&
        d.value.propertyId.property === 'text-decoration' &&
        says(d.value.value, /^underline$/i)

/** A thin painted box pinned to the bottom edge, usually an ::after. */
function pinnedBar(declarations: Declaration[]) {
  let top = false
  let bottom = false
  let thin = true
  let painted = false
  for (const d of declarations) {
    if (d.property === 'inset') {
      top = d.value.top.type !== 'auto'
      bottom = d.value.bottom.type !== 'auto'
    } else if (d.property === 'top') top = d.value.type !== 'auto'
    else if (d.property === 'bottom') bottom = d.value.type !== 'auto'
    else if (d.property === 'height' || d.property === 'block-size')
      thin =
        d.value.type === 'length-percentage' &&
        d.value.value.type === 'dimension' &&
        d.value.value.value.value <= 4
    else if (d.property === 'background')
      painted = d.value.some((layer) => !clear(layer.color) || layer.image.type !== 'none')
    else if (d.property === 'background-color') painted = !clear(d.value)
    else if (d.property === 'unparsed') {
      const name = d.value.propertyId.property
      if (name === 'background' || name === 'background-color')
        painted = !says(d.value.value, /^(none|transparent)$/i)
    }
  }
  return bottom && !top && thin && painted
}

const noUnderlineTabs: Rule.RuleModule = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      bar: 'Never mark the current tab with an underline or bottom bar. Use bold text on a soft, rounded fill, as Linear and Notion do: background: var(--selected); border-radius: var(--gh-radius). Segmented from apps/web/ghoul already does this.',
    },
  },
  create: (context) => ({
    Program() {
      eachStyle(context, ({ selectors, parents, declarations, forced, loc }) => {
        if (forced) return
        const current = reach(selectors, parents, isCurrent)
        // Lines between the cells of a selected table row are fine, so a border counts only on
        // the current element itself.
        if (
          (current > 0 && (declarations.some(shadowLine) || pinnedBar(declarations))) ||
          (current === 2 && declarations.some((d) => borderLine(d) || underline(d)))
        )
          context.report({ loc, messageId: 'bar' })
      })
    },
  }),
}

const noBottomFocusBar: Rule.RuleModule = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      bar: 'Never show focus as a heavy bar along the bottom edge. Use a neutral ring: box-shadow: var(--gh-focus-field), or var(--gh-focus-fill) for a button or row.',
    },
  },
  create: (context) => ({
    Program() {
      eachStyle(context, ({ selectors, parents, declarations, forced, loc }) => {
        if (forced || !reach(selectors, parents, isFocus)) return
        if (declarations.some(shadowLine) || pinnedBar(declarations))
          context.report({ loc, messageId: 'bar' })
      })
    },
  }),
}

const motion =
  /(?<![\w-])(?:-webkit-)?(?:transition|animation)(?:-duration|-delay|-timing-function)?\s*:([^;{}]*)/gi
const raw =
  /(?<![\w.-])[-+]?(\d+\.?\d*|\.\d+)m?s(?![\w-])|(?<![\w-])(?:ease(?:-in)?(?:-out)?(?![\w-])|(?:cubic-bezier|linear)\([^)]*\))/gi

// Reads the source: LightningCSS fills in a default `ease` that nobody wrote.
const noRawMotion: Rule.RuleModule = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      raw: 'Use a token from apps/web/motion.css instead of {{value}}: var(--motion-fast) for hover and exits, var(--motion-base) for sections or var(--motion-view) for views, with var(--ease-out), var(--ease-in) or var(--ease-in-out).',
    },
  },
  create: (context) => ({
    Program() {
      // Blank comments and strings without moving anything after them.
      const css = context.sourceCode.text.replace(
        /\/\*[^]*?\*\/|"(?:\\[^]|[^"\\])*"|'(?:\\[^]|[^'\\])*'/g,
        (text) => text.replace(/[^\n]/g, ' '),
      )
      for (const declaration of css.matchAll(motion)) {
        const start = declaration.index + declaration[0].length - declaration[1].length
        for (const value of declaration[1].matchAll(raw)) {
          // Zero is how motion is turned off.
          if (value[1] && Number(value[1]) === 0) continue
          const before = css.slice(0, start + value.index)
          context.report({
            loc: {
              line: before.split('\n').length,
              column: before.length - before.lastIndexOf('\n') - 1,
            },
            messageId: 'raw',
            data: { value: value[0].replace(/\s+/g, ' ') },
          })
        }
      }
    },
  }),
}

/** Lets ESLint carry a stylesheet to a rule that reads its text. */
const stylesheet: Linter.Parser = {
  parseForESLint: (text: string) => {
    const lines = text.split('\n')
    return {
      ast: {
        type: 'Program' as const,
        sourceType: 'module' as const,
        body: [],
        comments: [],
        tokens: [],
        range: [0, text.length] as [number, number],
        loc: {
          start: { line: 1, column: 0 },
          end: { line: lines.length, column: lines[lines.length - 1].length },
        },
      },
    }
  },
}
const plugin: ESLint.Plugin = {
  rules: {
    'no-white-fields': noWhiteFields,
    'no-underline-tabs': noUnderlineTabs,
    'no-bottom-focus-bar': noBottomFocusBar,
    'no-raw-motion': noRawMotion,
  },
}
export const fieldSurfaces: Linter.Config[] = [
  {
    files: ['apps/web/**/*.css'],
    languageOptions: { parser: stylesheet },
    plugins: { rinkie: plugin },
    rules: {
      'rinkie/no-white-fields': 'error',
      'rinkie/no-underline-tabs': 'error',
      'rinkie/no-bottom-focus-bar': 'error',
      'rinkie/no-raw-motion': 'error',
    },
  },
  // motion.css defines the tokens, and mark.css draws the Rink's face to its own clock.
  {
    files: ['apps/web/motion.css', 'apps/web/mark.css'],
    rules: { 'rinkie/no-raw-motion': 'off' },
  },
]
