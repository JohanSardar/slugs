/*
 * Proves that each Ghoul ban catches real mistakes and permits legitimate code.
 * Run with `node scripts/test-ghoul-bans.ts`. It lints through eslint.config.js, so it
 * also checks that the rules are switched on for the right files.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Linter } from 'eslint'

const root = join(import.meta.dirname, '..')
// A computed path, because the config has no types to import.
const { default: config } = (await import(join(root, 'eslint.config.js'))) as {
  default: Linter.Config[]
}
const linter = new Linter({ cwd: root })
const lint = (code: string, file: string) =>
  linter.verify(code, config, { filename: join(root, file) })

const css = 'apps/web/feature/feature.css'
const tsx = 'apps/web/feature/index.tsx'
const tabs = 'rinkie/no-underline-tabs'
const focus = 'rinkie/no-bottom-focus-bar'
const motion = 'rinkie/no-raw-motion'
const white = 'rinkie/no-white-fields'
const syntax = 'no-restricted-syntax'
const view = (jsx: string) => `export const View = () => <div>${jsx}</div>`

type Bad = [name: string, file: string, code: string, rule: string, fix: RegExp, count?: number]
const bad: Bad[] = [
  // Existing bans.
  ['native select', tsx, view('<select />'), syntax, /Use Select/],
  ['native date input', tsx, view('<input type="date" />'), syntax, /DateField/],
  ['white field', css, '.x input { background: var(--raised); }', white, /color-mix/],

  // Native disclosure.
  [
    'computers/index.tsx: Use a VPS',
    tsx,
    view('<details><summary>Use a VPS</summary></details>'),
    syntax,
    /Use Disclosure from apps\/web\/ghoul/,
    2,
  ],

  // Browser dialogs.
  ...['alert', 'confirm', 'prompt'].flatMap((name): Bad[] => [
    [
      `bare ${name}()`,
      tsx,
      `export const go = () => ${name}('Sure?')`,
      'no-restricted-globals',
      /Use Dialog/,
      1,
    ],
    [
      `window.${name}()`,
      tsx,
      `export const go = () => window.${name}('Sure?')`,
      'no-restricted-properties',
      /Use Dialog/,
      1,
    ],
  ]),
  [
    "window['confirm']()",
    tsx,
    "export const go = () => window['confirm']('Sure?')",
    'no-restricted-properties',
    /Use Dialog/,
  ],
  [
    'globalThis.confirm()',
    tsx,
    "export const go = () => globalThis.confirm('Sure?')",
    'no-restricted-properties',
    /Use Dialog/,
  ],

  // Setup instructions as product copy.
  [
    'computers/index.tsx: DOCKER_HOST',
    tsx,
    view('<code>DOCKER_HOST=ssh://user@your-vps</code>'),
    syntax,
    /environment variables/,
    1,
  ],
  [
    'backups/index.tsx: RINKIE_BACKUP_CONFIG',
    tsx,
    view('sets <code>RINKIE_BACKUP_CONFIG</code> to that file'),
    syntax,
    /environment variables/,
    1,
  ],
  [
    'backups/index.tsx: npm start',
    tsx,
    view('and <code>npm start</code> read it'),
    syntax,
    /terminal commands/,
    1,
  ],
  [
    'voice/index.tsx: RINKIE_WHISPER_CLI',
    tsx,
    view('On this Instance, set RINKIE_WHISPER_CLI and RINKIE_WHISPER_MODEL.'),
    syntax,
    /environment variables/,
    1,
  ],
  [
    'accounts/models.tsx: RINKIE_LOCAL_BASE_URL',
    tsx,
    view('Set RINKIE_LOCAL_BASE_URL and\n RINKIE_LOCAL_MODEL on the Instance.'),
    syntax,
    /environment variables/,
    1,
  ],
  [
    'in a string',
    tsx,
    "export const hint = 'Set DOCKER_HOST, then restart'",
    syntax,
    /environment variables/,
  ],
  [
    'in a template',
    tsx,
    'export const hint = (h: string) => `OPENAI_API_KEY=${h}`',
    syntax,
    /environment variables/,
  ],
  [
    'in an attribute',
    tsx,
    view('<p title="Run npm run start again" />'),
    syntax,
    /terminal commands/,
  ],
  [
    'curl command',
    tsx,
    view('<code>curl -X POST https://example.com</code>'),
    syntax,
    /terminal commands/,
  ],
  ['docker command', tsx, view('<code>docker compose up</code>'), syntax, /terminal commands/],

  // Underlined tabs.
  [
    'computers.css:81-88',
    css,
    `.rk-computer-list [aria-pressed='true']::after,
.rk-computer-views [aria-pressed='true']::after {
  content: '';
  height: 1.5px;
  position: absolute;
  inset: auto 0 0;
  background: currentColor;
}`,
    tabs,
    /soft, rounded fill, as Linear and Notion/,
  ],
  [
    'rich.css: .rk-route',
    css,
    ".rk-route button[aria-pressed='true'] { font-weight: 560; box-shadow: inset 0 -2px var(--accent); }",
    tabs,
    /rounded fill/,
  ],
  [
    'inset 1.5px shadow',
    css,
    "[aria-selected='true'] { box-shadow: inset 0 -1.5px 0 #222; }",
    tabs,
    /rounded fill/,
  ],
  [
    'second shadow layer',
    css,
    '[aria-current] { box-shadow: 0 0 0 1px var(--line), inset 0 -2px 0 var(--ink); }',
    tabs,
    /rounded fill/,
  ],
  [
    'border-bottom',
    css,
    "[aria-current='page'] { border-bottom: 2px solid var(--accent); }",
    tabs,
    /rounded fill/,
  ],
  [
    'fixed-color border-bottom',
    css,
    "[aria-selected='true'] { border-bottom: 2px solid #222; }",
    tabs,
    /rounded fill/,
  ],
  [
    'colored-in clear border',
    css,
    "[aria-selected='true'] { border-bottom-color: var(--ink); }",
    tabs,
    /rounded fill/,
  ],
  [
    'border width',
    css,
    "[aria-selected='true'] { border-bottom-width: 2px; }",
    tabs,
    /rounded fill/,
  ],
  [
    'text underline',
    css,
    "[aria-current='page'] { text-decoration: underline; }",
    tabs,
    /rounded fill/,
  ],
  [
    'bottom: 0 on ::before',
    css,
    "[aria-selected='true']::before { bottom: 0; left: 0; right: 0; height: 2px; background: var(--ink); }",
    tabs,
    /rounded fill/,
  ],
  [
    'bar on a label inside',
    css,
    "[aria-selected='true'] > span::after { inset: auto 0 -1px; background: var(--ink); }",
    tabs,
    /rounded fill/,
  ],
  [
    'nested &',
    css,
    ".tab { &[aria-selected='true'] { &::after { inset: auto 0 0; background: var(--ink); } } }",
    tabs,
    /rounded fill/,
  ],
  [
    'nested @media',
    css,
    "[aria-selected='true'] { @media (width > 600px) { border-bottom: 2px solid var(--ink); } }",
    tabs,
    /rounded fill/,
  ],
  [
    ':is()',
    css,
    ".tab:is(:hover, [aria-selected='true']) { box-shadow: inset 0 -2px var(--ink); }",
    tabs,
    /rounded fill/,
  ],
  [
    'data-active',
    css,
    '.tab[data-active] { box-shadow: inset 0 -2px var(--ink); }',
    tabs,
    /rounded fill/,
  ],

  // Bottom focus bars.
  [
    'computers.css: frame',
    css,
    '.rk-computer-frame:has(:focus-visible) { box-shadow: 0 3px var(--gh-focus-ink); }',
    focus,
    /neutral ring/,
  ],
  [
    'app.css: checkbox',
    css,
    ":is(input[type='checkbox'], input[type='radio']):focus-visible { box-shadow: 0 3px var(--gh-focus-ink); }",
    focus,
    /neutral ring/,
  ],
  [
    'appearance.css: 2px',
    css,
    '.x:focus-within { box-shadow: 0 2px var(--gh-focus-ink); }',
    focus,
    /neutral ring/,
  ],
  ['fixed color', css, '.x:focus-visible { box-shadow: 0 2px 0 #555; }', focus, /neutral ring/],
  [
    "Ghoul's old inset bar",
    css,
    '.x:focus-visible { box-shadow: inset 0 -2px var(--gh-focus-ink); }',
    focus,
    /neutral ring/,
  ],
  [
    'nested focus',
    css,
    '.x { &:focus-visible { box-shadow: 0 3px var(--gh-focus-ink); } }',
    focus,
    /neutral ring/,
  ],

  // Raw motion.
  ['150ms ease', css, '.x { transition: opacity 150ms ease; }', motion, /motion\.css/, 2],
  [
    'accounts.css: 180ms ease',
    css,
    '.x { transition: transform 180ms ease; }',
    motion,
    /motion\.css/,
    2,
  ],
  [
    'accounts.css: oa-enter',
    css,
    '.x { animation: oa-enter 180ms ease-out; }',
    motion,
    /motion\.css/,
    2,
  ],
  [
    'library.css: spinner',
    css,
    '.x { animation: rk-lib-spin 900ms linear infinite; }',
    motion,
    /instead of 900ms/,
    1,
  ],
  [
    'library.css: token, raw ease',
    css,
    '.x { transition: border-color var(--motion-fast) ease; }',
    motion,
    /instead of ease:/,
    1,
  ],
  [
    'rich.css: token, raw ease-out',
    css,
    '.x { animation: rk-fade var(--rk-slow) ease-out; }',
    motion,
    /instead of ease-out/,
    1,
  ],
  [
    'rich.css: raw fallback',
    css,
    '.x { animation-delay: calc(var(--rk-i) * var(--motion, 130ms) / 5); }',
    motion,
    /instead of 130ms/,
    1,
  ],
  ['seconds', css, '.x { transition-duration: 0.2s; }', motion, /instead of 0\.2s/, 1],
  [
    'bezier',
    css,
    '.x { transition-timing-function: cubic-bezier(0.2, 0, 0, 1); }',
    motion,
    /cubic-bezier\(0\.2, 0, 0, 1\)/,
    1,
  ],
  [
    'many lines',
    css,
    '.x {\n  transition:\n    opacity var(--motion-fast) var(--ease-out),\n    scale 0.1s var(--ease-out);\n}',
    motion,
    /instead of 0\.1s/,
    1,
  ],
  [
    'inside keyframes',
    css,
    '@keyframes x { 50% { animation-timing-function: ease-in-out; } }',
    motion,
    /ease-in-out/,
    1,
  ],
  ['mark.css copied into a feature', css, read('apps/web/mark.css'), motion, /motion\.css/],
]

type Good = [name: string, file: string, code: string]
const good: Good[] = [
  ...[
    'apps/web/motion.css',
    'apps/web/mark.css',
    'apps/web/ghoul/ghoul.css',
    'apps/web/ghoul/Disclosure.tsx',
    'apps/web/ghoul/Segmented.tsx',
    'apps/web/library/CopyDialog.tsx',
  ].map((file): Good => [`${file} as it is`, file, read(file)]),

  [
    'Disclosure',
    tsx,
    `import { Disclosure } from '../ghoul/index.ts'\n${view('<Disclosure summary="Use a VPS">Connected</Disclosure>')}`,
  ],
  [
    'own confirm function',
    tsx,
    'export function Copy() {\n  function confirm() {}\n  return <button onClick={() => confirm()}>Copy</button>\n}',
  ],
  [
    'confirm prop and method',
    tsx,
    'export const go = (dialog: { confirm(): void }) => dialog.confirm()',
  ],
  ['confirm in prose', tsx, view('Confirm the alert before you prompt Atlas.')],
  ['plain setup copy', tsx, view('Connect a server you own. Rinkie sets it up for you.')],
  ['error code', tsx, "export const denied = (code: string) => code === 'ACCESS_DENIED'"],
  ['reading a build variable', tsx, 'export const url = import.meta.env.VITE_API_URL'],
  ['placeholder that shows a format', tsx, view('<textarea placeholder="API_KEY=value" />')],
  [
    'words that resemble commands',
    tsx,
    view('Start the docker computer, then curl up with a book.'),
  ],
  [
    'setup code outside the web app',
    'scripts/example.ts',
    "console.log('RINKIE_BACKUP_CONFIG=/path npm start')",
  ],

  [
    'soft pill',
    css,
    ".tab[aria-selected='true'] { font-weight: 600; background: var(--selected); border-radius: var(--gh-radius); }",
  ],
  [
    'pill drawn by ::before',
    css,
    ".tab[aria-selected='true']::before { inset: 0; background: var(--selected); border-radius: 8px; }",
  ],
  [
    'ring on the current swatch',
    css,
    "[aria-pressed='true'] { box-shadow: inset 0 0 0 2px var(--ink), inset 0 0 0 3.5px var(--surface); }",
  ],
  ['soft elevation', css, "[aria-checked='true'] { box-shadow: 0 1px 2px rgb(0 0 0 / 12%); }"],
  [
    'border removed',
    css,
    "[aria-selected='true'] { border-bottom: none; } [aria-current] { border-bottom: 0; }",
  ],
  [
    'clear border',
    css,
    "[aria-selected='true'] { border-bottom: 1px solid transparent; border-bottom-color: transparent; }",
  ],
  [
    'clear border with a variable',
    css,
    "[aria-selected='true'] { border-bottom: var(--w) solid transparent; }",
  ],
  ['line between rows', css, '.row { border-bottom: 1px solid var(--line); }'],
  [
    'line in a selected table row',
    css,
    "tr[aria-selected='true'] td { border-bottom: 1px solid var(--line); }",
  ],
  [
    'tabs that are not current',
    css,
    ".tab:not([aria-selected='true']) { border-bottom: 1px solid var(--line); } .tab[aria-pressed='false'] { border-bottom: 1px solid var(--line); }",
  ],
  [
    'panel after the current tab',
    css,
    "[aria-selected='true'] + .panel { border-bottom: 1px solid var(--line); }",
  ],
  [
    'forced-colors cue',
    css,
    "@media (forced-colors: active) { [aria-selected='true'] { border-bottom: 2px solid Highlight; } }",
  ],

  ['neutral focus ring', css, '.x:focus-visible { box-shadow: 0 0 0 2px var(--gh-focus-ink); }'],
  [
    'Ghoul focus tokens',
    css,
    '.x:focus-visible { box-shadow: var(--gh-focus-fill); } .y:has(textarea:focus-visible) { box-shadow: var(--gh-focus-field); }',
  ],
  [
    'ring with elevation',
    css,
    '.x:focus-within { box-shadow: 0 0 0 1px var(--gh-focus-ink), 0 2px 8px rgb(0 0 0 / 10%); }',
  ],
  [
    'hard shadow without focus',
    css,
    '.key { box-shadow: 0 2px 0 var(--line); } .x:not(:focus-visible) { box-shadow: 0 2px 0 var(--line); }',
  ],

  [
    'motion tokens',
    css,
    '.x { transition: opacity var(--motion-fast) var(--ease-out), color var(--gh-fast); }',
  ],
  [
    'token stagger',
    css,
    '.x { animation: rk-enter var(--motion-view) var(--ease-out) backwards; animation-delay: calc(3 * var(--motion-step)); }',
  ],
  ['spinner on a token', css, '.x { animation: spin var(--motion-slow) linear infinite; }'],
  [
    'scroll timeline',
    css,
    '.x { animation: rk-scroll-fade linear both; animation-timeline: scroll(self); animation-range: 0 24px; }',
  ],
  [
    'motion off',
    css,
    '.x { transition: none; animation: none !important; transition-duration: 0s !important; animation-delay: 0ms; }',
  ],
  [
    'names and comments',
    css,
    '/* transition: opacity 150ms ease; */ .x { animation-name: rk-ease-2s; view-transition-name: ease; content: "transition: 1s ease"; }',
  ],
]

function read(file: string) {
  return readFileSync(join(root, file), 'utf8')
}
const show = (found: Linter.LintMessage[]) =>
  found.map((m) => `    ${m.line}:${m.column} ${m.ruleId} ${m.message}`).join('\n') || '    nothing'

let failed = 0
function report(ok: boolean, name: string, found: Linter.LintMessage[]) {
  console.log(`  ${ok ? '✓' : '✗'} ${name}`)
  if (ok) return
  failed++
  console.log(show(found))
}

console.log('Caught:')
for (const [name, file, code, rule, fix, count] of bad) {
  const found = lint(code, file)
  const ok =
    found.length > 0 &&
    found.every((m) => m.ruleId === rule && fix.test(m.message)) &&
    (count === undefined || found.length === count)
  report(ok, `${rule}: ${name}`, found)
}
const caught = bad.length - failed
console.log('Permitted:')
for (const [name, file, code] of good) {
  const found = lint(code, file)
  report(found.length === 0, name, found)
}
const permitted = good.length - (failed - (bad.length - caught))

console.log(
  `\n${caught}/${bad.length} mistakes caught, ${permitted}/${good.length} legitimate uses permitted.`,
)
if (failed) process.exitCode = 1
