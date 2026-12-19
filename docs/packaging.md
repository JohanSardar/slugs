# Rinkie for Apple silicon

Build on an Apple silicon Mac with Xcode Command Line Tools, npm and a standalone
arm64 Node release (24.12 or newer). Use the official Node binary archive with
its directory layout intact. The packager copies the running Node executable and
the `LICENSE` one directory above `bin`. It checks `otool -L` and stops if Node
depends on libraries outside macOS, such as Homebrew libraries.

From the repository root, run

```sh
npm ci
npm run package:mac
```

The first command installs the locked dependencies. The second downloads the
pinned Electron binary if needed, runs `npm run build` and `npm run build:desktop`,
stages a fresh bundle, signs it ad hoc and creates a ZIP with `ditto`. It
replaces only `dist/mac/Rinkie.app` and `dist/mac/Rinkie.zip` after packaging.
Use the same Node and npm versions to repeat a build. ZIP timestamps can vary.

## Bundle contents

- `Contents/MacOS/Rinkie` and the helpers come from Electron 45.7.0. The
  bundle identifier is `com.rinkie.desktop`. The icon comes from
  `apps/web/public/mark.svg` via `sips` and `iconutil`.
- `Contents/Resources/app` contains the Electron entry point, preload and a
  minimal package manifest. The standalone Node executable, Node and Electron
  licenses and Chromium notices sit alongside this directory.
- `Contents/Resources/instance` contains the server TypeScript, SQL migrations,
  compiled web and launcher files and a separate production dependency tree.
  The packager runs `npm ci --omit=dev --ignore-scripts` using the lockfile and
  vendored tarballs, then restores the embedded PostgreSQL links before signing.
  Dependency license files stay in place. The build never needs a running
  Instance, pairing file, provider credentials or database.

## Verify the archive

Extract into a fresh directory to check the same bundle a recipient gets.

```sh
check=$(mktemp -d)
ditto -x -k dist/mac/Rinkie.zip "$check"
codesign --verify --deep --strict --verbose "$check/Rinkie.app"
otool -L "$check/Rinkie.app/Contents/Resources/node"
"$check/Rinkie.app/Contents/Resources/node" --version
```

This is a local developer build. Ad hoc signing checks bundle integrity.
It provides no Developer ID or notarization, so Gatekeeper may block a
downloaded copy.
