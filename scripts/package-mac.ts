import { execFileSync } from 'node:child_process'
import {
  copyFileSync,
  globSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'

process.chdir(resolve(import.meta.dirname, '..'))
const [major, minor] = process.versions.node.split('.').map(Number)
if (
  process.platform !== 'darwin' ||
  process.arch !== 'arm64' ||
  major < 24 ||
  (major === 24 && minor < 12)
)
  throw new Error('Build on Apple silicon with native Node >=24.12.')
const electron = 'node_modules/electron/dist'
const manifest = JSON.parse(readFileSync('package.json', 'utf8'))
const version: string = manifest.version
run(process.execPath, 'node_modules/electron/install.js')
if (readFileSync(join(electron, 'version'), 'utf8').trim() !== manifest.devDependencies.electron)
  throw new Error('Install the pinned Electron release before packaging.')

function run(command: string, ...args: string[]) {
  execFileSync(command, args, { stdio: 'inherit' })
}

function copy(from: string, to: string) {
  if (!lstatSync(from).isFile()) throw new Error('Expected a regular file at ' + from)
  mkdirSync(dirname(to), { recursive: true })
  copyFileSync(from, to)
}

const libraries = execFileSync('otool', ['-arch', 'arm64', '-L', process.execPath], {
  encoding: 'utf8',
})
for (const line of libraries.trimEnd().split('\n').slice(1)) {
  if (!/^\s+\/(usr\/lib|System\/Library)\//.test(line))
    throw new Error('Use standalone Node. Found a non-system dependency ' + line.trim())
}

run('npm', 'run', 'build')
run('npm', 'run', 'build:desktop')

const output = resolve('dist/mac')
mkdirSync(output, { recursive: true })
const stage = mkdtempSync(join(output, '.package-'))
const bundle = join(stage, 'Rinkie.app')
const contents = join(bundle, 'Contents')
const resources = join(contents, 'Resources')
const archive = join(stage, 'Rinkie.zip')

function icon() {
  const set = join(stage, 'Rinkie.iconset')
  mkdirSync(set)
  for (const size of [16, 32, 128, 256, 512]) {
    for (const scale of [1, 2]) {
      const pixels = String(size * scale)
      const filename = `icon_${size}x${size}${scale === 2 ? '@2x' : ''}.png`
      run(
        'sips',
        '-s',
        'format',
        'png',
        '-z',
        pixels,
        pixels,
        'apps/web/public/mark.svg',
        '--out',
        join(set, filename),
      )
    }
  }
  run('iconutil', '-c', 'icns', set, '-o', join(resources, 'Rinkie.icns'))
}

function brand() {
  const plist = join(contents, 'Info.plist')
  run('plutil', '-remove', 'ElectronAsarIntegrity', plist)
  rmSync(join(resources, 'default_app.asar'))
  rmSync(join(resources, 'electron.icns'))
  icon()
  const id = 'com.rinkie.desktop'
  for (const [key, value] of Object.entries({
    CFBundleName: 'Rinkie',
    CFBundleDisplayName: 'Rinkie',
    CFBundleExecutable: 'Rinkie',
    CFBundleIdentifier: id,
    CFBundleIconFile: 'Rinkie.icns',
    NSLocalNetworkUsageDescription: 'Find nearby Rinkie Instances on your local network.',
    NSMicrophoneUsageDescription: 'Record a voice message or dictate text for your draft.',
    CFBundleVersion: version,
    CFBundleShortVersionString: version,
  }))
    run('plutil', '-replace', key, '-string', value, plist)
  run('plutil', '-replace', 'NSBonjourServices', '-json', '["_rinkie._tcp"]', plist)
  renameSync(join(contents, 'MacOS/Electron'), join(contents, 'MacOS/Rinkie'))
  const frameworks = join(contents, 'Frameworks')
  for (const role of ['', 'GPU', 'Plugin', 'Renderer']) {
    const suffix = role ? ' (' + role + ')' : ''
    const old = 'Electron Helper' + suffix
    const name = 'Rinkie Helper' + suffix
    const helper = join(frameworks, old + '.app')
    const info = join(helper, 'Contents/Info.plist')
    run('plutil', '-replace', 'CFBundleName', '-string', name, info)
    run('plutil', '-replace', 'CFBundleExecutable', '-string', name, info)
    run(
      'plutil',
      '-replace',
      'CFBundleIdentifier',
      '-string',
      id + '.helper' + (role ? '.' + role : ''),
      info,
    )
    renameSync(join(helper, 'Contents/MacOS', old), join(helper, 'Contents/MacOS', name))
    renameSync(helper, join(frameworks, name + '.app'))
  }
}

function instance() {
  const root = join(resources, 'instance')
  // Install separately so npm metadata, build tools and local configuration stay out.
  for (const file of ['package.json', 'package-lock.json']) copy(file, join(stage, file))
  for (const spec of Object.values<string>(manifest.dependencies)) {
    if (spec.startsWith('file:vendor/') && spec.endsWith('.tgz')) {
      const file = spec.slice(5)
      copy(file, join(stage, file))
    }
  }
  run('npm', 'ci', '--prefix', stage, '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund')
  const modules = join(root, 'node_modules')
  mkdirSync(root)
  renameSync(join(stage, 'node_modules'), modules)
  rmSync(join(modules, '.package-lock.json'), { force: true })
  run(
    process.execPath,
    join(modules, '@embedded-postgres/darwin-arm64/scripts/hydrate-symlinks.js'),
  )
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({ type: 'module', version, private: true }),
  )
  for (const file of [
    'apps/start.ts',
    'apps/postgres.ts',
    'scripts/backup.ts',
    ...globSync([
      'apps/api/*.ts',
      'apps/worker/*.ts',
      'packages/*/*.ts',
      'packages/db/migrations/*.sql',
    ]),
    'apps/web/dist/index.html',
    'apps/web/dist/desktop.html',
    'apps/web/dist/mark.svg',
    ...globSync(['apps/web/dist/assets/*', 'apps/web/dist/services/*']),
  ])
    copy(file, join(root, file))
  // Official builds name the dedicated Rinkie account project. Both values are public.
  const url = process.env.RINKIE_ACCOUNT_URL?.trim()
  const key = process.env.RINKIE_ACCOUNT_KEY?.trim()
  if (url && key) writeFileSync(join(root, 'account.json'), JSON.stringify({ url, key }))
}

try {
  run('ditto', '--norsrc', '--noextattr', join(electron, 'Electron.app'), bundle)
  brand()
  copy(join(electron, 'LICENSE'), join(resources, 'LICENSE.electron'))
  copy(join(electron, 'LICENSES.chromium.html'), join(resources, 'LICENSES.chromium.html'))
  copy(resolve(dirname(process.execPath), '../LICENSE'), join(resources, 'LICENSE.node'))
  copy(process.execPath, join(resources, 'node'))
  const app = join(resources, 'app')
  for (const file of [
    'main.mjs',
    'preload.cjs',
    'notices.js',
    'folders.js',
    'account.js',
    'supabase.js',
    'identity.js',
  ])
    copy(join('apps/desktop/dist', file), join(app, file))
  // Query permission in the signed process, using the official Node headers.
  run(
    'clang',
    '-bundle',
    '-undefined',
    'dynamic_lookup',
    '-fobjc-arc',
    '-framework',
    'Foundation',
    '-framework',
    'UserNotifications',
    '-I',
    resolve(dirname(process.execPath), '../include/node'),
    'apps/desktop/authorization.m',
    '-o',
    join(app, 'authorization.node'),
  )
  writeFileSync(
    join(app, 'package.json'),
    JSON.stringify({
      name: 'rinkie',
      productName: 'Rinkie',
      main: 'main.mjs',
      type: 'module',
      version,
    }),
  )
  instance()
  const entitlements = join(stage, 'Rinkie.entitlements')
  writeFileSync(
    entitlements,
    '<plist version="1.0"><dict><key>com.apple.security.device.audio-input</key><true/></dict></plist>',
  )
  run('codesign', '--force', '--deep', '--sign', '-', bundle)
  run('codesign', '--force', '--sign', '-', '--entitlements', entitlements, bundle)
  run('codesign', '--verify', '--deep', '--strict', '--verbose=2', bundle)
  run('ditto', '-c', '-k', '--keepParent', '--norsrc', '--noextattr', bundle, archive)
  const target = join(output, 'Rinkie.app')
  rmSync(target, { recursive: true, force: true })
  renameSync(bundle, target)
  renameSync(archive, join(output, 'Rinkie.zip'))
  console.log('Packaged dist/mac/Rinkie.app and dist/mac/Rinkie.zip')
} finally {
  rmSync(stage, { recursive: true, force: true })
}
