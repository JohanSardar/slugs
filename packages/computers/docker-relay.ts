import { execFile, spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { once } from 'node:events'
import { createServer, type AddressInfo, type Socket } from 'node:net'
import { promisify } from 'node:util'
import { validToken } from 'screen-relay/protocol'
import { dockerEnv, dockerHost } from './docker.ts'
import type { RelayTarget } from './relay.ts'

const run = promisify(execFile)
const version = '0.2.0'
// Former names, installed and running inside existing Computers. New names would strand them.
const former = 'rinkie'
const user = former + '-desktop'
const root = '/opt/' + former + '-screen'
const marker = former.toUpperCase() + '_DESKTOP=1'

// Existing Computers have no published ports and already contain their owner's files.
// Install in place on first use. Keep Node private, including on Debian with Node <22.
export const install = String.raw`
set -eu
if [ ! -f ${root}/installed ]; then
  for path in ${root} /home/${user}; do
    test ! -e "$path" && test ! -L "$path" || exit 1
  done
  if id ${user} >/dev/null 2>&1; then exit 1; fi
  case "$(dpkg --print-architecture)" in
    arm64) arch=arm64; sha=1d72b6c0f94bed300f455af7a57c373b1b899cf6768c51176b336a200db5de31 ;;
    amd64) arch=x64; sha=e18f625c59096773a08eabc889e41a9b44a265478ca3ad36441b66f8216dde17 ;;
    *) exit 1 ;;
  esac
  mkdir -p /opt
  work=$(mktemp -d ${root}.XXXXXXXX)
  trap 'rm -rf -- "$work"' EXIT
  cd "$work"
  export DEBIAN_FRONTEND=noninteractive APT_CONFIG=$work/apt.conf XDG_DATA_HOME=$work/data
  echo 'APT::Get::Remove "false";' > apt.conf
  apt-get update -qq
  apt-get install -y --no-install-recommends --no-remove curl ca-certificates xz-utils socat \
    firefox-esr fonts-noto-core fonts-noto-cjk fonts-noto-color-emoji
  node=node-v24.24.0-linux-$arch
  curl -fsSLo node.tar.xz "https://nodejs.org/dist/v24.24.0/$node.tar.xz"
  echo "$sha  node.tar.xz" | sha256sum -c -
  tar -xJf node.tar.xz --no-same-owner --strip-components=2 "$node/bin/node"
  curl -fsSLo relay.tgz https://registry.npmjs.org/screen-relay/-/screen-relay-${version}.tgz
  echo '787c0d65a21982b2cdd94926c4cd8ba168807973d960ce70ca2b99d7d69144c3  relay.tgz' | sha256sum -c -
  tar -xzf relay.tgz --no-same-owner --strip-components=1
  rm node.tar.xz relay.tgz
  ./node dist/cli/relay.mjs install --yes --backend x11 --json
  mv data/screen-relay/engine/${version}/relay-engine dist/relay-engine
  chmod -R a+rX .
  useradd --system --user-group --create-home --home-dir /home/${user} --shell /bin/bash ${user}
  touch installed
  mv -T "$work" ${root}
  trap - EXIT
fi
# Sleep stops the container, so Firefox never exits cleanly. Always reopen its
# tabs on wake instead of offering about:sessionrestore after repeated stops or
# a long sleep. Without a URL argument, a new profile would otherwise open
# onboarding. Existing Computers pick this up at their next desktop start.
if [ -d /etc/firefox-esr ]; then
  printf '%s\n' 'pref("browser.sessionstore.max_resumed_crashes", -1);' \
    'pref("browser.startup.homepage", "about:blank");' \
    'pref("startup.homepage_welcome_url", "");' > /etc/firefox-esr/slugs.js
fi
`

// Ask the CLI for a token even on loopback. Discard its viewer link and keep
// the status response in the private child pipe, never in logs or a product URL.
const start = String.raw`
cd "$HOME"
node=${root}/node
relay() { "$node" ${root}/dist/cli/relay.mjs --name ${former} --json "$@"; }
if ! relay status 2>/dev/null | "$node" -e '
  const data = require("node:fs").readFileSync(0, "utf8")
  const s = data && JSON.parse(data).session
  process.exit(s.running && s.capabilities ? 0 : 1)
'; then
  port=$("$node" -e '
    const server = require("node:net").createServer()
    server.listen(0, "127.0.0.1", () => { console.log(server.address().port); server.close() })
  ')
  # Debian 12's libwebsockets 4.1 needs the mapped address to bind only to loopback.
  bind=127.0.0.1
  pkg-config --atleast-version=4.3.5 libwebsockets || bind=::ffff:127.0.0.1
  relay up -d --backend x11 --bind "$bind" --port "$port" \
    --allow-origin "http://127.0.0.1:$port" >/dev/null

  # The CLI confirms process startup. Wait for the browser window before the first frame.
  # No URL argument: a woken Computer shows its restored tabs, not a new blank one.
  pid=$(relay run -- firefox-esr | "$node" -p 'JSON.parse(require("fs").readFileSync(0)).app.pid')
  state=$HOME/.local/state/screen-relay/${former}
  export DISPLAY=$("$node" -p 'require(process.argv[1]).display' "$state/session.json")
  export XAUTHORITY=$state/Xauthority
  windows() {
    for id in $(xprop -root _NET_CLIENT_LIST | grep -o '0x[0-9a-f]*'); do
      xprop -id "$id" _NET_WM_PID 2>/dev/null || :
    done
  }
  until windows | grep -q " = $pid$"; do
    test -d "/proc/$pid" || exit 1
    sleep 0.1
  done
fi
relay status --show-token
`

// The lock lives in the Computer, so separate API and worker processes share setup.
async function session(id: string, signal?: AbortSignal) {
  const { stdout } = await run(
    'docker',
    [
      'exec',
      id,
      'flock',
      '--close',
      '/run/slugs-screen.lock',
      'sh',
      '-ec',
      `{ ${install} } >/dev/null
    exec setpriv --reuid=${user} --regid=${user} --init-groups --reset-env \\
      env LANG=C.UTF-8 ${marker} sh -ec "$1"`,
      'sh',
      start,
    ],
    { signal, env: dockerEnv() },
  )
  const { session: info } = JSON.parse(stdout)
  const { token, port } = info
  if (
    !info.running ||
    !info.capabilities ||
    (info.bind !== '127.0.0.1' && info.bind !== '::ffff:127.0.0.1') ||
    !validToken(token) ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535
  )
    throw new Error('Invalid Docker Screen Relay session.')
  return { token, port }
}

// The engine closes HTTP connections after each request. Keep one docker exec
// pipe alongside the video socat bridge and do those short HTTP hops in the
// guest. Unlike /control this leaves input available to the worker between calls.
// Credentials and input only travel on stdin, never in the process arguments.
const forward = String.raw`
const lines = require('node:readline').createInterface({input: process.stdin})
;(async () => {
  for await (const line of lines) {
    const {token, data} = JSON.parse(line)
    const headers = {Authorization: 'Bearer ' + token, 'Content-Type': 'application/octet-stream'}
    const response = await fetch('http://127.0.0.1:' + process.argv[1] + (data ? '/input' : '/capabilities'), {
      method: data ? 'POST' : 'GET', headers, redirect: 'error',
      body: data ? Buffer.from(data, 'base64') : undefined
    })
    console.log(JSON.stringify(response.ok ? await response.json() : null))
  }
})().catch(() => process.exit(1))
`

function inputBridge(id: string, token: string, port: number, host: string | null) {
  const child = spawn(
    'docker',
    [
      'exec',
      '--interactive',
      '--user',
      user,
      '--env',
      marker,
      id,
      root + '/node',
      '-e',
      forward,
      String(port),
    ],
    { env: dockerEnv(host), stdio: ['pipe', 'pipe', 'ignore'] },
  )
  const lines = createInterface({ input: child.stdout })
  const waiting: Array<ReturnType<typeof Promise.withResolvers<string>>> = []
  let closed = false
  function close() {
    if (closed) return
    closed = true
    child.stdin.end()
    child.kill()
    for (const pending of waiting.splice(0)) pending.reject(new Error('Screen input disconnected.'))
  }
  child.once('error', close)
  child.stdin.on('error', close)
  lines.once('error', close)
  lines.once('close', close)
  lines.on('line', (line) => waiting.shift()?.resolve(line))
  async function ask(body?: Uint8Array, signal?: AbortSignal) {
    signal?.throwIfAborted()
    if (closed || dockerHost() !== host) throw new Error('Screen input disconnected.')
    const pending = Promise.withResolvers<string>()
    waiting.push(pending)
    const abort = () => pending.reject(signal?.reason)
    signal?.addEventListener('abort', abort, { once: true })
    try {
      child.stdin.write(
        JSON.stringify({ token, data: body && Buffer.from(body).toString('base64') }) + '\n',
      )
      const result = JSON.parse(await pending.promise)
      if (!result) throw new Error('Screen Relay request failed.')
      return result
    } finally {
      signal?.removeEventListener('abort', abort)
    }
  }
  // Start the pipe alongside the first video handshake. A fresh read before
  // each gesture detects a restarted engine without replaying any input.
  let verified = false
  void ask().then(() => {
    verified = true
  }, close)
  return {
    close,
    connected: () => verified && !closed && dockerHost() === host,
    capabilities: (signal?: AbortSignal) => ask(undefined, signal),
    send: async (body: Uint8Array, signal?: AbortSignal) => (await ask(body, signal)).applied,
  }
}

// Each broker target owns its tunnel. Docker publishes no ports, including on
// older Computers. Only Screen Relay sees the requests and authenticates them.
export async function dockerRelay(id: string, signal?: AbortSignal): Promise<RelayTarget> {
  signal?.throwIfAborted()
  const host = dockerHost()
  const { token, port } = await session(id, signal).catch(() => {
    // Neither child output nor parse errors containing a token may escape.
    signal?.throwIfAborted()
    throw new Error('Could not start Screen Relay in the Docker Computer.')
  })

  const input = inputBridge(id, token, port, host)
  const clients = new Set<Socket>()
  const server = createServer((socket) => {
    clients.add(socket)
    const bridge = spawn(
      'docker',
      [
        'exec',
        '--interactive',
        '--user',
        user,
        '--env',
        marker,
        id,
        'socat',
        '-',
        `TCP4:127.0.0.1:${port}`,
      ],
      { env: dockerEnv(host), stdio: ['pipe', 'pipe', 'ignore'] },
    )
    const disconnect = () => socket.destroy()
    bridge.once('error', disconnect)
    bridge.stdin.on('error', disconnect)
    bridge.stdout.on('error', disconnect)
    socket.on('error', disconnect)
    socket.once('close', () => {
      clients.delete(socket)
      bridge.stdin.end()
      bridge.stdout.resume()
    })
    socket.pipe(bridge.stdin)
    bridge.stdout.pipe(socket)
  })
  const close = () => {
    signal?.removeEventListener('abort', close)
    input.close()
    server.close()
    for (const socket of clients) socket.destroy()
  }
  server.listen(0, '127.0.0.1').unref()
  try {
    await once(server, 'listening')
    signal?.throwIfAborted()
    signal?.addEventListener('abort', close, { once: true })
    const address = server.address() as AddressInfo
    return { origin: `http://127.0.0.1:${address.port}`, token, input, close }
  } catch (error) {
    close()
    throw error
  }
}

// Inspect as the desktop user. An unreadable environment, a detached job
// that cleared its environment, or any other user still counts as busy.
export const desktopProcesses = String.raw`
test -f ${root}/installed || exit 1
exec setpriv --reuid=${user} --regid=${user} --init-groups \
  find /proc -maxdepth 1 -regextype posix-extended -regex '/proc/[0-9]+' \
  ! \( -user ${user} -exec grep -qzx ${marker} '{}/environ' \; \) -print
`
