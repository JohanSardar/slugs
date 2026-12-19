import { mkdir, readFile, writeFile } from 'node:fs/promises'
import ts from 'typescript'

const root = new URL('../apps/desktop/', import.meta.url)
await mkdir(new URL('dist/', root), { recursive: true })
for (const name of ['main', 'preload', 'notices', 'folders', 'account', 'supabase', 'identity']) {
  const preload = name === 'preload'
  const extension = preload ? '.cjs' : name === 'main' ? '.mjs' : '.js'
  // The account client is shared with the web app and the Instance.
  const source =
    name === 'supabase'
      ? new URL('../../packages/access/supabase.ts', root)
      : name === 'identity'
        ? new URL('../../packages/contracts/identity.ts', root)
        : new URL(name + '.ts', root)
  const src = (await readFile(source, 'utf8'))
    .replace("'../../packages/access/supabase.ts'", "'./supabase.js'")
    .replace("'../../packages/contracts/identity.ts'", "'./identity.js'")
  const js = ts.transpileModule(src, {
    compilerOptions: {
      module: preload ? ts.ModuleKind.CommonJS : ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2024,
      verbatimModuleSyntax: true,
    },
  }).outputText
  await writeFile(
    new URL('dist/' + name + extension, root),
    preload ? '(function(exports){\n' + js + '\n})({})' : js,
  )
}
