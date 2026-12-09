import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmod, cp, lstat, mkdir, mkdtemp, open, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { basename, dirname, resolve } from 'node:path'
import { promisify } from 'node:util'
import { desktopApplicationSources, desktopPackageVersion, hashPackageFile } from './package-files.mjs'

const execute = promisify(execFile)
const root = resolve(import.meta.dirname, '..')
const workspace = resolve(root, '.workspace')
const artifactsRoot = resolve(workspace, 'artifacts')
const cacheRoot = resolve(workspace, 'cache')
const tmpRoot = resolve(workspace, 'tmp')

const SUPPORTED_TARGETS = new Set(['darwin-arm64', 'darwin-x64', 'linux-x64', 'linux-arm64'])

async function run(file, args, cwd = root, timeout = 180000, extraEnv = {}) {
  return execute(file, args, {
    cwd,
    timeout,
    maxBuffer: 4 * 1024 * 1024,
    encoding: 'buffer',
    env: { ...process.env, ...extraEnv },
  })
}

async function runText(file, args, cwd = root, timeout = 30000, extraEnv = {}) {
  return (await run(file, args, cwd, timeout, extraEnv)).stdout.toString('utf8').trim()
}

async function downloadVerified(url, destFile, expectedSha256 = null, maxBytes = 300 * 1024 * 1024) {
  await mkdir(dirname(destFile), { recursive: true })
  const existing = await lstat(destFile).catch(() => null)
  if (existing?.isFile()) {
    const actual = await hashPackageFile(destFile, maxBytes)
    if (!expectedSha256 || actual.sha256 === expectedSha256) return actual
    await rm(destFile, { force: true })
  }
  const part = `${destFile}.${process.pid}.part`
  await rm(part, { force: true })
  const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(300000) })
  if (!res.ok || !res.body) throw new Error(`Failed to download ${url}: HTTP ${res.status}`)
  const hash = createHash('sha256')
  let bytes = 0
  const handle = await open(part, 'wx', 0o644)
  try {
    for await (const chunk of res.body) {
      bytes += chunk.byteLength
      if (bytes > maxBytes) throw new Error(`Download exceeded budget: ${url}`)
      hash.update(chunk)
      await handle.writeFile(chunk)
    }
    await handle.sync()
  } finally {
    await handle.close()
  }
  const sha256 = hash.digest('hex')
  if (expectedSha256 && sha256 !== expectedSha256) {
    await rm(part, { force: true })
    throw new Error(`SHA-256 mismatch for ${url}: expected ${expectedSha256}, got ${sha256}`)
  }
  await rename(part, destFile)
  return { bytes, sha256 }
}

async function exportCleanAppTree(git, appDir) {
  await mkdir(appDir, { recursive: true })
  const out = await run('git', ['ls-tree', '--full-tree', '-r', '--name-only', '-z', git, '--', 'host', 'plugins', 'package.json'])
  const tracked = desktopApplicationSources(out.stdout.toString('utf8').split('\0'))
  const required = [
    'package.json',
    'host/main.mjs',
    'host/preload.cjs',
    'host/posix-release-sources.json',
    'host/renderer/index.html',
    'host/assets/desktop-mark-256.png',
    'plugins/marketplace/source.json',
  ]
  if (tracked.length > 96 || required.some(p => !tracked.includes(p))) {
    throw new Error('Invalid application source inventory for POSIX packaging')
  }
  for (const relPath of tracked) {
    if (!/^(host\/|plugins\/|package\.json$)/.test(relPath) || relPath.split('/').includes('..')) {
      throw new Error(`Invalid app source entry: ${relPath}`)
    }
    const { stdout } = await run('git', ['show', `${git}:${relPath}`])
    const dest = resolve(appDir, relPath)
    await mkdir(dirname(dest), { recursive: true })
    await writeFile(dest, stdout, { flag: 'wx' })
  }
}

async function plistSet(plistPath, key, type, value) {
  try {
    await run('/usr/libexec/PlistBuddy', ['-c', `Set :${key} "${value}"`, plistPath])
  } catch {
    await run('/usr/libexec/PlistBuddy', ['-c', `Add :${key} ${type} "${value}"`, plistPath])
  }
}

async function buildMacIcon(stageDir, srcPng) {
  const iconset = resolve(stageDir, '17OS.iconset')
  await mkdir(iconset, { recursive: true })
  const pairs = [
    [16, 'icon_16x16.png'],
    [32, 'icon_16x16@2x.png'],
    [32, 'icon_32x32.png'],
    [64, 'icon_32x32@2x.png'],
    [128, 'icon_128x128.png'],
    [256, 'icon_128x128@2x.png'],
    [256, 'icon_256x256.png'],
  ]
  for (const [size, name] of pairs) {
    await run('sips', ['-z', String(size), String(size), srcPng, '--out', resolve(iconset, name)], stageDir)
  }
  const icns = resolve(stageDir, '17OS.icns')
  await run('iconutil', ['-c', 'icns', iconset, '-o', icns], stageDir)
  return icns
}

async function verifyProbeOutput(rawStdout, label) {
  const line = rawStdout
    .trim()
    .split(/\r?\n/)
    .map(s => s.trim())
    .find(s => s.startsWith('{') && s.endsWith('}') && s.includes('"slots"')) ?? ''
  const parsed = JSON.parse(line)
  if (!parsed || parsed.settings !== true || parsed.empty !== true || parsed.noNode !== true || !(parsed.slots >= 4)) {
    throw new Error(`Unexpected --probe output for ${label}: ${rawStdout}`)
  }
  return parsed
}

async function packageDarwin({ git, version, arch, electronZip, stageDir, targetDir }) {
  const unpackDir = resolve(stageDir, 'unpack')
  await mkdir(unpackDir, { recursive: true })
  await run('ditto', ['-x', '-k', electronZip, unpackDir], stageDir)
  const appBundle = resolve(unpackDir, '17OS.app')
  await rename(resolve(unpackDir, 'Electron.app'), appBundle)

  const resourcesDir = resolve(appBundle, 'Contents', 'Resources')
  await rm(resolve(resourcesDir, 'default_app.asar'), { force: true })
  await rm(resolve(resourcesDir, 'electron.icns'), { force: true })

  const appTree = resolve(resourcesDir, 'app')
  await exportCleanAppTree(git, appTree)

  const icns = await buildMacIcon(stageDir, resolve(appTree, 'host/assets/desktop-mark-256.png'))
  await cp(icns, resolve(resourcesDir, '17OS.icns'))

  const infoPlist = resolve(appBundle, 'Contents', 'Info.plist')
  await plistSet(infoPlist, 'CFBundleDisplayName', 'string', '十七°OS')
  await plistSet(infoPlist, 'CFBundleIdentifier', 'string', 'dev.17os.desktop')
  await plistSet(infoPlist, 'CFBundleShortVersionString', 'string', version)
  await plistSet(infoPlist, 'CFBundleVersion', 'string', version)
  await plistSet(infoPlist, 'CFBundleIconFile', 'string', '17OS.icns')

  await run('xattr', ['-cr', appBundle], stageDir)
  await run('codesign', ['--force', '--deep', '--sign', '-', appBundle], stageDir)
  await run('codesign', ['--verify', '--deep', '--strict', appBundle], stageDir)

  let probe = null
  if (process.arch === arch) {
    const probeHome = resolve(stageDir, 'probe-home')
    await mkdir(resolve(probeHome, 'Library', 'Application Support'), { recursive: true })
    const bin = resolve(appBundle, 'Contents', 'MacOS', 'Electron')
    const out = await runText(bin, ['--hidden', '--probe'], stageDir, 45000, {
      HOME: probeHome,
      TMPDIR: stageDir,
    })
    probe = await verifyProbeOutput(out, `darwin-${arch}`)
  }

  const dmgStage = resolve(stageDir, 'dmg-root')
  await mkdir(dmgStage, { recursive: true })
  await run('ditto', [appBundle, resolve(dmgStage, '17OS.app')], stageDir)
  await symlink('/Applications', resolve(dmgStage, 'Applications'))

  const dmgName = `17-OS-${version}-${arch === 'arm64' ? 'arm64' : 'x64'}.dmg`
  const dmgPath = resolve(targetDir, dmgName)
  await mkdir(targetDir, { recursive: true })
  await run('hdiutil', [
    'create',
    '-volname', `17OS-${version}`,
    '-srcfolder', dmgStage,
    '-ov',
    '-format', 'UDZO',
    dmgPath,
  ], stageDir, 240000)

  const digest = await hashPackageFile(dmgPath, 1024 ** 3)
  return {
    target: `darwin-${arch}`,
    version,
    git,
    probe,
    primary: { fileName: dmgName, file: dmgPath, ...digest },
    extras: [],
  }
}

async function packageLinux({ git, version, arch, electronZip, stageDir, targetDir }) {
  const runtimeSrc = resolve(stageDir, 'electron-linux')
  await mkdir(runtimeSrc, { recursive: true })
  await run('unzip', ['-q', electronZip, '-d', runtimeSrc], stageDir)
  await rm(resolve(runtimeSrc, 'resources', 'default_app.asar'), { force: true })
  await rename(resolve(runtimeSrc, 'electron'), resolve(runtimeSrc, '17os-bin'))
  await chmod(resolve(runtimeSrc, '17os-bin'), 0o755)

  const appTree = resolve(runtimeSrc, 'resources', 'app')
  await exportCleanAppTree(git, appTree)
  const iconPng = resolve(appTree, 'host/assets/desktop-mark-256.png')

  // 1. Build AppImage
  const appDir = resolve(stageDir, 'AppDir')
  const appLib = resolve(appDir, 'usr', 'lib', '17os')
  await mkdir(dirname(appLib), { recursive: true })
  await cp(runtimeSrc, appLib, { recursive: true, verbatimSymlinks: true })

  const appRun = `#!/bin/sh
set -e
HERE="$(dirname "$(readlink -f "$0")")"
BIN="$HERE/usr/lib/17os/17os-bin"
SANDBOX="$HERE/usr/lib/17os/chrome-sandbox"
if [ ! -u "$SANDBOX" ]; then
  exec "$BIN" --no-sandbox "$@"
fi
exec "$BIN" "$@"
`
  const desktopEntry = `[Desktop Entry]
Type=Application
Name=十七°OS
Comment=Minimal Modular Desktop OS Kernel for Specialized Agents
Exec=17os %U
Icon=17os
Terminal=false
Categories=Development;Utility;
StartupWMClass=17OS
`
  await writeFile(resolve(appDir, 'AppRun'), appRun, { mode: 0o755 })
  await chmod(resolve(appDir, 'AppRun'), 0o755)
  await writeFile(resolve(appDir, '17os.desktop'), desktopEntry)
  await cp(iconPng, resolve(appDir, '17os.png'))
  await cp(iconPng, resolve(appDir, '.DirIcon'))

  const squashfsPath = resolve(stageDir, 'payload.squashfs')
  await run('mksquashfs', [appDir, squashfsPath, '-root-owned', '-noappend', '-comp', 'gzip'], stageDir, 240000)

  const runtimeName = arch === 'arm64' ? 'runtime-aarch64' : 'runtime-x86_64'
  const runtimeCache = resolve(cacheRoot, 'appimage', runtimeName)
  await downloadVerified(
    `https://github.com/AppImage/type2-runtime/releases/download/continuous/${runtimeName}`,
    runtimeCache,
    null,
    8 * 1024 * 1024
  )
  const runtimeBytes = await readFile(runtimeCache)
  if (runtimeBytes.length < 16384 || runtimeBytes[0] !== 0x7f || runtimeBytes[1] !== 0x45 || runtimeBytes[2] !== 0x4c || runtimeBytes[3] !== 0x46) {
    throw new Error(`Invalid ELF AppImage runtime: ${runtimeName}`)
  }
  const squashBytes = await readFile(squashfsPath)

  const appImageArch = arch === 'arm64' ? 'arm64' : 'x86_64'
  const appImageName = `17-OS-${version}-${appImageArch}.AppImage`
  await mkdir(targetDir, { recursive: true })
  const appImagePath = resolve(targetDir, appImageName)
  await writeFile(appImagePath, Buffer.concat([runtimeBytes, squashBytes]), { mode: 0o755 })
  await chmod(appImagePath, 0o755)

  let probe = null
  if (process.arch === arch) {
    const probeHome = resolve(stageDir, 'probe-home')
    await mkdir(resolve(probeHome, '.config'), { recursive: true })
    const out = await runText('xvfb-run', ['-a', appImagePath, '--appimage-extract-and-run', '--hidden', '--probe'], stageDir, 60000, {
      HOME: probeHome,
      XDG_CONFIG_HOME: resolve(probeHome, '.config'),
      TMPDIR: stageDir,
    })
    probe = await verifyProbeOutput(out, `linux-${arch}`)
  }

  // 2. Build Debian (.deb) package
  const debArch = arch === 'arm64' ? 'arm64' : 'amd64'
  const debRoot = resolve(stageDir, 'deb-root')
  await mkdir(resolve(debRoot, 'DEBIAN'), { recursive: true })
  await mkdir(resolve(debRoot, 'opt'), { recursive: true })
  await mkdir(resolve(debRoot, 'usr', 'bin'), { recursive: true })
  await mkdir(resolve(debRoot, 'usr', 'share', 'applications'), { recursive: true })
  await mkdir(resolve(debRoot, 'usr', 'share', 'icons', 'hicolor', '256x256', 'apps'), { recursive: true })

  await cp(runtimeSrc, resolve(debRoot, 'opt', '17OS'), { recursive: true, verbatimSymlinks: true })
  const usrBinWrapper = `#!/bin/sh
set -e
if [ -u /opt/17OS/chrome-sandbox ]; then
  exec /opt/17OS/17os-bin "$@"
fi
exec /opt/17OS/17os-bin --no-sandbox "$@"
`
  await writeFile(resolve(debRoot, 'usr', 'bin', '17os'), usrBinWrapper, { mode: 0o755 })
  await chmod(resolve(debRoot, 'usr', 'bin', '17os'), 0o755)
  await writeFile(resolve(debRoot, 'usr', 'share', 'applications', '17os.desktop'), desktopEntry.replace('Exec=17os %U', 'Exec=/usr/bin/17os %U'))
  await cp(iconPng, resolve(debRoot, 'usr', 'share', 'icons', 'hicolor', '256x256', 'apps', '17os.png'))

  const controlText = [
    'Package: 17os',
    `Version: ${version}`,
    'Section: utils',
    'Priority: optional',
    `Architecture: ${debArch}`,
    'Maintainer: 17 OS <support@17os.dev>',
    'Depends: libgtk-3-0 | libgtk-3-0t64, libnotify4, libnss3, libxss1, libxtst6, xdg-utils, libatspi2.0-0 | libatspi2.0-0t64, libdrm2, libgbm1, libasound2t64 | libasound2',
    'Description: 17 OS Minimal Modular Desktop OS Kernel for Specialized Agents',
    '',
  ].join('\n')
  const postinstText = `#!/bin/sh
set -e
if [ -f /opt/17OS/chrome-sandbox ]; then
  chown root:root /opt/17OS/chrome-sandbox 2>/dev/null || true
  chmod 4755 /opt/17OS/chrome-sandbox 2>/dev/null || true
fi
exit 0
`
  await writeFile(resolve(debRoot, 'DEBIAN', 'control'), controlText)
  await writeFile(resolve(debRoot, 'DEBIAN', 'postinst'), postinstText, { mode: 0o755 })
  await chmod(resolve(debRoot, 'DEBIAN', 'postinst'), 0o755)

  const debName = `17-OS-${version}-${debArch}.deb`
  const debPath = resolve(targetDir, debName)
  await run('dpkg-deb', ['--build', '--root-owner-group', debRoot, debPath], stageDir, 180000)

  const primaryDigest = await hashPackageFile(appImagePath, 1024 ** 3)
  const debDigest = await hashPackageFile(debPath, 1024 ** 3)
  return {
    target: `linux-${arch}`,
    version,
    git,
    probe,
    primary: { fileName: appImageName, file: appImagePath, ...primaryDigest },
    extras: [{ fileName: debName, file: debPath, ...debDigest }],
  }
}

async function main(argv) {
  const requested = argv.length ? argv : [`${process.platform}-${process.arch}`]
  for (const t of requested) {
    if (!SUPPORTED_TARGETS.has(t)) {
      throw new Error(`Unsupported POSIX target: ${t} (expected one of ${[...SUPPORTED_TARGETS].join(', ')})`)
    }
    const [plat] = t.split('-')
    if (plat !== process.platform) {
      throw new Error(`Target ${t} must be built on ${plat} (current host: ${process.platform})`)
    }
  }

  const gitStatus = await runText('git', ['status', '--porcelain', '--untracked-files=no'])
  if (gitStatus) throw new Error('POSIX packaging requires a clean tracked Git tree')
  const git = await runText('git', ['rev-parse', 'HEAD'])
  const pkg = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8'))
  const version = desktopPackageVersion(pkg.version)
  const lock = JSON.parse(await readFile(resolve(root, 'package-lock.json'), 'utf8'))
  const electronVersion = lock.packages['node_modules/electron'].version
  const checksums = JSON.parse(await readFile(resolve(root, 'node_modules/electron/checksums.json'), 'utf8'))

  await mkdir(tmpRoot, { recursive: true })
  await mkdir(artifactsRoot, { recursive: true })

  const results = []
  for (const target of requested) {
    const [plat, arch] = target.split('-')
    const zipName = `electron-v${electronVersion}-${plat}-${arch}.zip`
    const expectedSha = checksums[zipName]
    if (!expectedSha) throw new Error(`Missing official Electron checksum for ${zipName}`)
    const electronZip = resolve(cacheRoot, 'electron-posix', zipName)
    await downloadVerified(
      `https://github.com/electron/electron/releases/download/v${electronVersion}/${zipName}`,
      electronZip,
      expectedSha
    )

    const targetDir = resolve(artifactsRoot, `${target}-${version}-${git.slice(0, 12)}`)
    await rm(targetDir, { recursive: true, force: true })
    const stageDir = await mkdtemp(resolve(tmpRoot, `posix-${target}-`))
    try {
      const receipt = plat === 'darwin'
        ? await packageDarwin({ git, version, arch, electronZip, stageDir, targetDir })
        : await packageLinux({ git, version, arch, electronZip, stageDir, targetDir })
      await writeFile(resolve(targetDir, 'build-receipt.json'), JSON.stringify(receipt, null, 2) + '\n')
      results.push(receipt)
    } finally {
      await rm(stageDir, { recursive: true, force: true })
    }
  }
  console.log(JSON.stringify(results, null, 2))
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  await main(process.argv.slice(2))
}
