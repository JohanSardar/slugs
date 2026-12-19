import { validToken } from 'screen-relay/protocol'
import type { RelayTarget } from './relay.ts'

const port = 18734

// Both providers supply Linux with Python. Build the published X11 engine directly:
// the E2B base image has Node 20, and we don't need a second viewer or a Node upgrade.
const start = String.raw`
import fcntl, hashlib, json, os, re, secrets, shutil, subprocess, sys, tempfile, time
from pathlib import Path

origin, port, provider = sys.argv[1:]
root = Path.home() / '.local/share/rinkie/screen-relay-0.2.0'
root.mkdir(mode=0o700, parents=True, exist_ok=True)
os.chdir(root)
lock = open('start.lock', 'w')
fcntl.flock(lock, fcntl.LOCK_EX)
engine = root / 'relay-engine'
token_file = root / 'token'
pid_file = root / 'engine.pid'

def running():
    try:
        pid = int(pid_file.read_text())
        return Path('/proc', str(pid), 'exe').samefile(engine)
    except (OSError, ValueError):
        return False

def run(*cmd):
    return subprocess.check_output(cmd, stderr=subprocess.DEVNULL)

def spawn(*cmd, stdout=subprocess.DEVNULL):
    return subprocess.Popen(cmd, start_new_session=True, stdin=subprocess.DEVNULL,
                            stdout=stdout, stderr=subprocess.DEVNULL)

def wait_for(child, check):
    deadline = time.monotonic() + 30
    while child.poll() is None and time.monotonic() < deadline:
        if check():
            return
        time.sleep(.1)
    sys.exit(1)

def extract(url, digest, directory):
    tar = run('curl', '-fsS', url)
    if hashlib.sha256(tar).hexdigest() != digest:
        sys.exit(1)
    subprocess.run(['tar', 'xz', '--strip-components=1', '-C', directory], input=tar, check=True)

def install():
    packages = [] if engine.exists() else ['g++', 'make', 'pkg-config', 'libx264-dev', 'libwebsockets-dev', 'zlib1g-dev',
                'libx11-dev', 'libxext-dev', 'libxdamage-dev', 'libxfixes-dev', 'libxtst-dev',
                'x11-utils', 'xvfb']
    if not existing:
        packages += ['fonts-noto-core', 'fonts-noto-cjk', 'fonts-noto-color-emoji']
        if provider == 'e2b':
            packages += ['epiphany-browser', 'at-spi2-core', 'dbus-daemon', 'wmctrl']
        elif not shutil.which('firefox-esr'):
            packages += ['firefox-esr']
    if not existing and not (manager or shutil.which('openbox')):
        packages += ['openbox', 'xterm', 'fonts-dejavu-core']
    if not packages:
        return
    apt = ['sudo', '-n', 'env', 'LC_ALL=C', 'DEBIAN_FRONTEND=noninteractive', 'apt-get']
    run(*apt, 'update')
    # E2B's Ubuntu 22 desktop ships libwebsockets 4.0, which lacks lws_sul_cancel.
    legacy = 'VERSION_CODENAME=jammy' in Path('/etc/os-release').read_text()
    if legacy:
        packages += ['cmake']
    install = ['--no-upgrade', '--no-remove', '--no-install-recommends', 'install', *packages]
    plan = run(*apt, '-s', *install)
    # Ubuntu's desktop image can need the matching headers for its installed libXi.
    xi = re.search(rb'^Inst libxi6 \[([^\]]+)\]', plan, re.M)
    if xi:
        install.append('libxi-dev=' + xi[1].decode())
        plan = run(*apt, '-s', *install)
    if re.search(rb'^Inst \S+ \[', plan, re.M):
        sys.exit(1)
    run(*apt, '-y', *install)
    if engine.exists():
        return
    if legacy:
        with tempfile.TemporaryDirectory(dir=root) as src:
            extract('https://deb.debian.org/debian/pool/main/libw/libwebsockets/libwebsockets_4.3.5.orig.tar.gz',
                    '87f99ad32803ed325fceac5327aae1f5c1b417d54ee61ad36cffc8df5f5ab276', src)
            run('cmake', '-S', src, '-B', src + '/out', '-DCMAKE_INSTALL_PREFIX=' + str(root),
                '-DLWS_WITH_STATIC=OFF', '-DLWS_WITHOUT_TESTAPPS=ON')
            run('cmake', '--build', src + '/out', '--target', 'install')
            os.environ['PKG_CONFIG_PATH'] = str(root / 'lib/pkgconfig')
            os.environ['LD_RUN_PATH'] = str(root / 'lib')
    with tempfile.TemporaryDirectory(dir=root) as build:
        extract('https://registry.npmjs.org/screen-relay/-/screen-relay-0.2.0.tgz',
                '787c0d65a21982b2cdd94926c4cd8ba168807973d960ce70ca2b99d7d69144c3', build)
        run('make', '-C', build, 'BACKENDS=x11', 'RELAY_AUDIO=0', 'HWENC=0')
        (Path(build) / 'relay-engine').replace(engine)

def display():
    candidates = [os.getenv('DISPLAY', ''), ':0']
    candidates += [':' + p.name[1:] for p in Path('/tmp/.X11-unix').glob('X*')]
    for name in candidates:
        if re.fullmatch(r':[0-9]+(?:\.0)?', name) and subprocess.call(
                ['xdpyinfo', '-display', name], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL) == 0:
            return name
    return None

def desktop():
    if existing:
        os.environ['DISPLAY'] = existing
        return
    x = spawn('Xvfb', '-displayfd', '1', '-nolisten', 'tcp', '-screen', '0', '1280x720x24',
              stdout=subprocess.PIPE)
    try:
        os.environ['DISPLAY'] = ':' + str(int(x.stdout.readline()))
        wm = spawn('xfwm4', '--compositor=off') if manager else spawn('openbox')
        wait_for(wm, lambda: b'0x' in run('xprop', '-root', '_NET_SUPPORTING_WM_CHECK'))
        if provider == 'e2b':
            # A stock Firefox process can exhaust the standard 512 MiB VM.
            # WebKitGTK needs its own session bus and accessibility service.
            runtime = root / 'run'
            runtime.mkdir(mode=0o700, exist_ok=True)
            os.environ['XDG_RUNTIME_DIR'] = str(runtime)
            app = spawn('dbus-run-session', '--', 'epiphany', 'about:blank')
        else:
            profile = root / 'browser'
            if not profile.exists():
                profile.mkdir(mode=0o700)
                (profile / 'prefs.js').write_text(
                    'user_pref("datareporting.policy.firstRunURL", "");\n'
                    'user_pref("browser.newtab.preload", false);\n'
                    'user_pref("dom.ipc.processPrelaunch.enabled", false);\n')
            app = spawn('firefox-esr', '--profile', profile, '--new-window', 'about:blank')
        # Wait for the actual app to take focus, not an invisible startup window.
        wait_for(app, lambda: re.search(rb'0x[1-9a-f]', run('xprop', '-root', '_NET_ACTIVE_WINDOW')))
        if provider == 'e2b':
            run('wmctrl', '-r', ':ACTIVE:', '-b', 'add,maximized_vert,maximized_horz')
    except BaseException:
        x.terminate()
        raise

if not running():
    existing = display() if shutil.which('xdpyinfo') else None
    manager = shutil.which('xfwm4')
    install()
    existing = existing or display()
    desktop()
    os.umask(0o077)
    token_file.write_text(secrets.token_hex(32))
    # The engine checks for both asset files at startup. Rinkie serves its own UI.
    with tempfile.TemporaryDirectory(dir=root) as empty:
        for name in ['index.html', 'viewer.js']:
            (Path(empty) / name).touch()
        proc = spawn(engine, '--backend', 'x11', '--bind', '0.0.0.0', '--port', port,
                     '--behind-tls-proxy', '--public-origin', origin, '--viewer-dir', empty,
                     '--token-file', token_file, stdout=subprocess.PIPE)
        if json.loads(proc.stdout.readline()) != {'ready': True, 'pid': proc.pid, 'port': int(port)}:
            sys.exit(1)
        pid_file.write_text(str(proc.pid))
print(token_file)
`

// Serialize in the guest across API and worker processes. The command returns only
// a file name. Neither credential is passed through argv, logs, or a viewer URL.
export async function cloudRelay(
  provider: 'e2b' | 'daytona',
  id: string,
  preview: (port: number) => Promise<Omit<RelayTarget, 'token'>>,
  run: (command: string) => Promise<string>,
  read: (path: string) => Promise<string>,
  signal?: AbortSignal,
): Promise<RelayTarget> {
  try {
    signal?.throwIfAborted()
    const { origin, headers } = await preview(port)
    const url = new URL(origin)
    if (
      url.protocol !== 'https:' ||
      !url.hostname.startsWith(`${port}-${id}.`) ||
      !/^https:\/\/[a-z0-9.-]+\/?$/.test(origin)
    )
      throw new Error()
    signal?.throwIfAborted()
    const path = await run(`python3 -I - ${url.origin} ${port} ${provider} <<'PY'\n${start}\nPY`)
    signal?.throwIfAborted()
    if (!path.trim().endsWith('/.local/share/rinkie/screen-relay-0.2.0/token')) throw new Error()
    const token = (await read(path.trim())).trim()
    signal?.throwIfAborted()
    if (!validToken(token)) throw new Error()
    return { origin: url.origin, token, headers }
  } catch {
    signal?.throwIfAborted()
    throw new Error('Could not start screen-relay on this Computer.')
  }
}
