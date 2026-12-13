import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstat, mkdir, mkdtemp, opendir, readFile, readdir, rename, rmdir, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, resolve, win32 } from 'node:path'
import { promisify } from 'node:util'

import { desktopPackageVersion, hashPackageFile, inside, readBounded, unredirectedDirectory, windowsInstallerName, windowsProgramDirectory } from './package-files.mjs'

import windowsRuntime from './windows-vc-runtime.json' with { type: 'json' }

const sourceProject = resolve(import.meta.dirname, '..')
const project = sourceProject
const temporaryRoot = resolve(project, '.workspace/tmp')
const installerSourceFiles = [
  'packaging/windows/desktop-setup.nsi',
  'packaging/windows/DesktopSetupTransaction.cs',
  'packaging/windows/DesktopSetupShortcuts.cs',
  'packaging/windows/DesktopWizardControls.c',
  'host/assets/desktop-mark.ico',
]
const installerSourceLimit = 256 * 1024
const approvedCompiler = '4ec390d0f96f9728507fbc2f4e91311dd90bfc6c8ddfe2159357b3651ae151c0'
const approvedToolFiles = 'b60a76bbb40316748fa5e8bab2183352c12569d5f79397d999ee8aa69f14ebaf'
const execute = promisify(execFile)
const immutableNames = /^(?:[A-Za-z0-9_-][A-Za-z0-9._-]*\/)*[A-Za-z0-9_-][A-Za-z0-9._-]*$/
const retainedNames = /^(?:\.workspace|plugins|resources\/app\/bin\/plugins|Dictionaries)(?:\/|$)/i
const deviceName = /^(?:CON|PRN|AUX|NUL|COM[0-9]|LPT[0-9])(?:\.|$)/i
export const installerLimit = 1024 ** 3
const installerReceiptLimit = 128 * 1024
const uninstallerReceiptBytes = 64 + Buffer.byteLength(`\t${4 * 1024 ** 2}\tUninstall.exe\r\n`)
const fileIdentity = path => hashPackageFile(path, installerLimit)

function commandString(path) {
  return '"' + path.replaceAll('$', '$$$$') + '"'
}

export function installerInputs(directory, version, files) {
  desktopPackageVersion(version)
  if (/["\x00-\x1f]/.test(directory)) throw new Error('Invalid Windows installer source path')
  const entries = Object.entries(files).sort(([left], [right]) => left.localeCompare(right, 'en'))
  const owned = new Set()
  let bytes = 0
  if (entries.length < 1 || entries.length > 511) throw new Error('Installer file count is out of bounds')
  for (const [path, entry] of entries) {
    const normalized = path.toLowerCase()
    if (path.length > 240 || !immutableNames.test(path) || retainedNames.test(path) ||
        path.split('/').some(part => part.endsWith('.') || deviceName.test(part)) ||
        normalized === 'desktop-install.tsv' || normalized === 'uninstall.exe' || owned.has(normalized) ||
        !Number.isSafeInteger(entry?.bytes) || entry.bytes < 0 || !/^[a-f0-9]{64}$/.test(entry.sha256)) {
      throw new Error(`Invalid installer file entry: ${path}`)
    }
    owned.add(normalized)
    bytes += entry.bytes
    if (bytes > installerLimit) throw new Error('Installer payload exceeds the byte limit')
  }
  for (const path of ['17os.exe', 'runtime/17osruntime.exe', 'runtime/resources/app/package.json',
    'runtime/resources/app/host/assets/desktop-mark.ico']) {
    if (!owned.has(path)) throw new Error(`Required installer program file is missing: ${path}`)
  }
  const receipt = ['shiqi-desktop-install-v1\t' + version,
    ...entries.map(([path, entry]) => `${entry.sha256}\t${entry.bytes}\t${path}`)].join('\r\n') + '\r\n'
  if (Buffer.byteLength(receipt) + uninstallerReceiptBytes > installerReceiptLimit) {
    throw new Error('Installer file list exceeds its byte limit including the uninstaller')
  }
  const commands = entries.flatMap(([path, entry]) => {
    const parent = win32.dirname(path).replaceAll('/', '\\')
    const location = `SetOutPath "$Stage${parent === '.' ? '' : '\\' + parent}"`
    const source = 'File ' + commandString(resolve(directory, path))
    return entry.bytes > 128 * 1024 * 1024
      ? [location, 'SetCompress off', source, 'SetCompress auto']
      : [location, source]
  }).join('\r\n') + '\r\n'
  return { entries, receipt, commands, bytes }
}

/** Checks the adjacent payload against the exact install receipt declared by the setup. */
export async function verifyWindowsInstallerPayload(manifestPath, manifest) {
  const directory = dirname(manifestPath)
  await unredirectedDirectory(directory)
  const raw = await readBounded(resolve(directory, 'desktop-payload-manifest.json'), 1024 * 1024, true)
  const payload = JSON.parse(raw)
  if (payload?.platform !== 'win32' || payload.arch !== 'x64' || payload.version !== manifest.version ||
      !payload.files || typeof payload.files !== 'object' || Array.isArray(payload.files)) {
    throw new Error('Installer candidate payload does not match its manifest')
  }
  const inventory = installerInputs(directory, manifest.version, payload.files)
  const receiptSha256 = createHash('sha256').update(inventory.receipt).digest('hex')
  if (manifest.payload?.receiptSha256 !== receiptSha256 || manifest.payload?.bytes !== inventory.bytes ||
      manifest.payload?.files !== inventory.entries.length) {
    throw new Error('Installer candidate payload does not match its manifest')
  }
  return createHash('sha256').update(raw).digest('hex')
}

export async function verifyWindowsInstallerToolchain(compiler) {
  if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('An x64 Windows toolchain is required')
  if (!inside(temporaryRoot, compiler) && !inside(resolve(project, '.workspace/tools'), compiler)) {
    throw new Error('The reviewed NSIS compiler must be in the managed workspace')
  }
  const home = dirname(compiler)
  await unredirectedDirectory(home)
  const identity = await hashPackageFile(compiler, 2560)
  if (basename(compiler) !== 'makensis.exe' || identity.sha256 !== approvedCompiler) {
    throw new Error('Unexpected NSIS compiler identity')
  }
  const files = new Map()
  let remaining = 1024
  let bytes = 0
  async function visit(prefix) {
    for await (const item of await opendir(resolve(home, prefix))) {
      if (--remaining < 0 || prefix.length > 160 || item.isSymbolicLink()) throw new Error('Invalid NSIS toolchain inventory')
      const path = prefix ? prefix + '/' + item.name : item.name
      if (item.isDirectory()) {
        await unredirectedDirectory(resolve(home, path))
        await visit(path)
      } else {
        const info = await lstat(resolve(home, path))
        bytes += info.size
        if (bytes > 12 * 1024 * 1024 || files.size >= 441) throw new Error('NSIS toolchain exceeds its inventory limits')
        files.set(path, await hashPackageFile(resolve(home, path), info.size))
      }
    }
  }
  await visit('')
  const digest = createHash('sha256')
  for (const path of [...files.keys()].sort()) {
    const file = files.get(path)
    digest.update(`${path}\t${file.bytes}\t${file.sha256}\n`)
  }
  if (files.size !== 441 || digest.digest('hex') !== approvedToolFiles) throw new Error('Unexpected NSIS toolchain files')
  return { compiler: identity, executable: files.get('Bin/makensis.exe'), files: files.size, bytes, toolchainSha256: approvedToolFiles }
}

async function visualCppInstallation(run) {
  const programFiles = process.env['ProgramFiles(x86)'] ?? process.env.ProgramFiles
  if (!programFiles) throw new Error('Windows Program Files is unavailable')
  const vswhere = resolve(programFiles, 'Microsoft Visual Studio/Installer/vswhere.exe')
  const { stdout } = await run(vswhere, ['-products', '*', '-latest', '-requires',
    'Microsoft.VisualStudio.Component.VC.Tools.x86.x64', '-property', 'installationPath'], 5000)
  const installation = stdout.trim()
  if (!win32.isAbsolute(installation)) throw new Error('Visual Studio C++ build tools are required')
  return { vc: resolve(installation, 'VC'), programFiles }

}

export const windowsRuntimePaths = ['vcruntime140.dll', 'runtime/vcruntime140.dll']

export async function readWindowsVCRuntime() {
  await unredirectedDirectory(temporaryRoot)
  const { vc } = await visualCppInstallation((file, args, timeout) => execute(file, args, {
    cwd: temporaryRoot, windowsHide: true, timeout, maxBuffer: 65536,
    env: { ...process.env, TMP: temporaryRoot, TEMP: temporaryRoot, TMPDIR: temporaryRoot },
  }))
  const file = resolve(vc, 'Redist/MSVC', windowsRuntime.toolsetDirectory, 'x64/Microsoft.VC143.CRT/vcruntime140.dll')
  await unredirectedDirectory(dirname(file))
  const bytes = await readBounded(file, windowsRuntime.bytes, true, windowsRuntime.bytes)
  if (createHash('sha256').update(bytes).digest('hex') !== windowsRuntime.sha256) {
    throw new Error('Visual Studio Redist vcruntime140.dll does not match the approved x64 runtime')
  }
  return bytes
}

export function assertWindowsVCRuntimeFiles(files) {
  for (const name of windowsRuntimePaths) {
    const file = files[name]
    if (file?.bytes !== windowsRuntime.bytes || file.sha256 !== windowsRuntime.sha256) {
      throw new Error(`Missing or mismatched Windows VC Runtime payload: ${name}`)
    }
  }
}

export async function stageInstallerSources(stage) {
  if (!inside(temporaryRoot, stage)) throw new Error('Installer sources require a managed temporary directory')
  await unredirectedDirectory(stage)
  const sources = {}
  for (const path of installerSourceFiles) {
    const source = resolve(sourceProject, path)
    await unredirectedDirectory(dirname(source))
    const bytes = await readBounded(source, installerSourceLimit, true)
    await writeFile(resolve(stage, basename(path)), bytes, { flag: 'wx' })
    sources[path] = { bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }
  }
  return sources
}

export async function verifyInstallerSources(stage, sources) {
  await unredirectedDirectory(stage)
  for (const path of installerSourceFiles) {
    const expected = sources[path]
    const actual = await hashPackageFile(resolve(stage, basename(path)), installerSourceLimit)
    if (actual.bytes !== expected.bytes || actual.sha256 !== expected.sha256) {
      throw new Error(`Installer source identity changed: ${path}`)
    }
  }
}

export async function buildWindowsProcessResource({ stage, iconBytes, version, filename }) {
  desktopPackageVersion(version)
  if (filename !== '17OS.exe' && filename !== '17OSRuntime.exe') throw new Error('Unexpected Windows process name')
  if (!inside(temporaryRoot, stage)) throw new Error('Windows process resources need a managed temporary directory')
  await unredirectedDirectory(stage)
  if (!Buffer.isBuffer(iconBytes) || iconBytes.length < 64 || iconBytes.length > installerSourceLimit) {
    throw new Error('Invalid Windows process icon bytes')
  }
  const run = (file, args, timeout) => execute(file, args, {
    cwd: stage, windowsHide: true, timeout, maxBuffer: 262144,
    env: { ...process.env, TMP: stage, TEMP: stage, TMPDIR: stage },
  })
  const { programFiles } = await visualCppInstallation(run)
  const sdk = resolve(programFiles, 'Windows Kits/10')
  const binRoot = resolve(sdk, 'bin')
  const versions = (await readdir(binRoot)).filter(entry => /^10\.0\.\d+\.\d+$/.test(entry))
    .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))
  let rcPath = null
  for (const candidate of [...versions.map(v => resolve(binRoot, v, 'x64/rc.exe')), resolve(binRoot, 'x64/rc.exe')]) {
    if (await lstat(candidate).then(item => item.isFile(), () => false)) {
      rcPath = candidate
      break
    }
  }
  if (!rcPath) throw new Error('Windows SDK x64 rc.exe is required for process resources')
  const [major, minor, patch] = version.split('.').map(Number)
  const stem = basename(filename, '.exe')
  const iconFile = resolve(stage, stem + '.ico')
  const rcFile = resolve(stage, stem + '.rc')
  const resFile = resolve(stage, stem + '.res')
  await writeFile(iconFile, iconBytes, { flag: 'wx' })
  const rcSource = '\uFEFF' + [
    '1 ICON "' + basename(iconFile) + '"',
    '1 VERSIONINFO',
    `FILEVERSION ${major},${minor},${patch},0`,
    `PRODUCTVERSION ${major},${minor},${patch},0`,
    'FILEFLAGSMASK 0x3fL',
    'FILEFLAGS 0x0L',
    'FILEOS 0x40004L',
    'FILETYPE 0x1L',
    'FILESUBTYPE 0x0L',
    'BEGIN',
    '  BLOCK "StringFileInfo"',
    '  BEGIN',
    '    BLOCK "080404b0"',
    '    BEGIN',
    '      VALUE "CompanyName", "十七°OS\\0"',
    '      VALUE "FileDescription", "十七°OS\\0"',
    `      VALUE "FileVersion", "${version}\\0"`,
    '      VALUE "InternalName", "' + filename + '\\0"',
    '      VALUE "OriginalFilename", "' + filename + '\\0"',
    '      VALUE "ProductName", "十七°OS\\0"',
    `      VALUE "ProductVersion", "${version}\\0"`,
    '    END',
    '  END',
    '  BLOCK "VarFileInfo"',
    '  BEGIN',
    '    VALUE "Translation", 0x0804, 1200',
    '  END',
    'END',
    '',
  ].join('\r\n')
  await writeFile(rcFile, Buffer.from(rcSource, 'utf16le'), { flag: 'wx' })
  await run(rcPath, ['/nologo', '/fo', resFile, rcFile], 20_000)
  const resIdentity = await fileIdentity(resFile)
  if (!resIdentity.bytes) throw new Error('rc.exe did not produce Windows process resources')
  return resFile
}

export async function brandWindowsRuntime({ stage, iconBytes, version }) {
  if (!inside(temporaryRoot, stage)) throw new Error('Runtime branding requires a managed temporary directory')
  await unredirectedDirectory(stage)
  const target = resolve(stage, 'payload/runtime/17OSRuntime.exe')
  await unredirectedDirectory(dirname(target))
  const upstream = await fileIdentity(target)
  const resources = await buildWindowsProcessResource({ stage, iconBytes, version, filename: '17OSRuntime.exe' })
  const source = resolve(project, 'packaging/windows/WindowsProcessBranding.cs')
  const framework = resolve(process.env.SystemRoot, 'Microsoft.NET/Framework64/v4.0.30319')
  const editor = resolve(stage, 'WindowsProcessBranding.exe')
  const run = (file, args, timeout) => execute(file, args, {
    cwd: stage, windowsHide: true, timeout, maxBuffer: 262144,
    env: { ...process.env, TMP: stage, TEMP: stage, TMPDIR: stage },
  })
  await run(resolve(framework, 'csc.exe'), ['/nologo', '/noconfig', '/warnaserror', '/platform:x64', '/optimize+',
    '/reference:' + resolve(framework, 'System.dll'), '/reference:' + resolve(framework, 'System.Core.dll'),
    '/win32res:' + resources, '/out:' + editor, source], 20_000)
  await run(editor, [target], 360_000)
  return upstream
}

async function buildWizardControls(stage, run, output) {
  const { vc, programFiles } = await visualCppInstallation(run)
  const toolsVersion = (await readFile(resolve(vc, 'Auxiliary/Build/Microsoft.VCToolsVersion.default.txt'), 'utf8')).trim()
  if (!/^\d+\.\d+\.\d+$/.test(toolsVersion)) throw new Error('Invalid Visual C++ tool version')
  const tools = resolve(vc, 'Tools/MSVC', toolsVersion)
  const bin = resolve(tools, 'bin/Hostx64/x86')
  const sdk = resolve(programFiles, 'Windows Kits/10')
  const versions = (await readdir(resolve(sdk, 'Include'))).filter(entry => /^10\.0\.\d+\.\d+$/.test(entry))
    .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))
  const headers = ['shared', 'um', 'ucrt']
  const libraries = ['um', 'ucrt']
  const probes = ['Include/{version}/um/Windows.h', 'Include/{version}/shared/basetsd.h',
    'Include/{version}/ucrt/corecrt.h', 'Lib/{version}/um/x86/comctl32.Lib',
    'Lib/{version}/um/x86/gdiplus.lib', 'Lib/{version}/ucrt/x86/libucrt.lib']
  let version
  for (const candidate of versions) {
    if ((await Promise.all(probes.map(probe => lstat(resolve(sdk, probe.replace('{version}', candidate)))
      .then(item => item.isFile(), () => false)))).every(Boolean)) {
      version = candidate
      break
    }
  }
  if (!version) throw new Error('A Windows SDK with x86 headers and libraries is required')
  await run(resolve(bin, 'cl.exe'), ['/nologo', '/LD', '/O1', '/MT', '/W4', '/WX', '/X', '/utf-8', '/DUNICODE',
    '/D_UNICODE', '/D_WIN32_WINNT=0x0A00', '/I' + resolve(tools, 'include'),
    ...headers.map(folder => '/I' + resolve(sdk, 'Include', version, folder)),
    '/Fo' + resolve(stage, 'DesktopWizardControls.obj'), '/Fe' + output,
    resolve(stage, 'DesktopWizardControls.c'), '/link', '/INCREMENTAL:NO', '/OPT:REF', '/OPT:ICF',
    '/IMPLIB:' + resolve(stage, 'DesktopWizardControls.lib'), '/LIBPATH:' + resolve(tools, 'lib/x86'),
    ...libraries.map(folder => '/LIBPATH:' + resolve(sdk, 'Lib', version, folder, 'x86')),
    'kernel32.lib', 'user32.lib', 'gdi32.lib', 'comctl32.lib', 'gdiplus.lib'], 30_000,
  { PATH: bin + ';' + process.env.PATH, CL: '', _CL_: '', LINK: '', _LINK_: '' })
  const identity = await fileIdentity(output)
  if (!identity.bytes || identity.bytes > 192 * 1024) throw new Error('Installer controls DLL exceeds its size budget')
  return identity
}

export async function buildWindowsInstaller({ compiler, directory, version, files, target }) {
  if (!inside(project, directory) || !inside(project, target)) throw new Error('Installer paths must remain in the workspace')
  await unredirectedDirectory(directory)
  await unredirectedDirectory(dirname(target))
  await unredirectedDirectory(temporaryRoot)
  await verifyWindowsInstallerToolchain(compiler)
  assertWindowsVCRuntimeFiles(files)
  const input = installerInputs(directory, version, files)
  const verifyPayload = async () => {
    for (const [name, expected] of input.entries) {
      const path = resolve(directory, name)
      await unredirectedDirectory(dirname(path))
      const actual = await fileIdentity(path)
      if (actual.bytes !== expected.bytes || actual.sha256 !== expected.sha256) throw new Error(`Installer payload identity changed: ${name}`)
    }
  }
  await verifyPayload()

  const stage = await mkdtemp(resolve(temporaryRoot, 'p6-nsis-'))
  const name = windowsInstallerName(version)
  const outputs = ['desktop-install.tsv', 'payload-files.nsh', 'DesktopSetupTransaction.exe', name,
    'DesktopWizardControls.dll', 'DesktopWizardControls.obj', 'DesktopWizardControls.lib', 'DesktopWizardControls.exp']
  const run = (file, args, timeout, environment) => execute(file, args, {
    cwd: stage, windowsHide: true, timeout, maxBuffer: 1024 * 1024,
    env: { ...process.env, ...environment, NSISDIR: dirname(compiler), TMP: stage, TEMP: stage, TMPDIR: stage },
  })
  let manifest
  try {
    const [receipt, commands, transaction, setup, controls] = outputs.map(leaf => resolve(stage, leaf))
    const sourceFiles = await stageInstallerSources(stage)
    await writeFile(receipt, input.receipt, { flag: 'wx' })
    await writeFile(commands, input.commands, { flag: 'wx' })
    const framework = resolve(process.env.SystemRoot, 'Microsoft.NET/Framework64/v4.0.30319')
    await run(resolve(framework, 'csc.exe'), ['/nologo', '/noconfig', '/warnaserror', '/platform:x64', '/optimize+',
      '/reference:' + resolve(framework, 'System.dll'), '/reference:' + resolve(framework, 'System.Core.dll'),
      '/out:' + transaction, resolve(stage, 'DesktopSetupTransaction.cs'),
      resolve(stage, 'DesktopSetupShortcuts.cs')], 20_000)
    const wizardControls = await buildWizardControls(stage, run, controls)
    await run(resolve(dirname(compiler), 'Bin/makensis.exe'), ['/INPUTCHARSET', 'UTF8', '/V2', '/NOCD', '/NOCONFIG', '/DVERSION=' + version, '/DS17_PROGRAM_DIRECTORY=' + windowsProgramDirectory,
      '/DS17_INSTALLER_FILENAME=' + name, resolve(stage, 'desktop-setup.nsi')], 180_000)
    await verifyInstallerSources(stage, sourceFiles)
    await verifyPayload()
    await verifyWindowsInstallerToolchain(compiler)
    const output = await fileIdentity(setup)
    if (output.bytes === 0) throw new Error('NSIS did not produce a setup executable')
    manifest = { version, arch: 'x64', format: 'nsis', name, installer: output,
      payload: { bytes: input.bytes, files: input.entries.length,
        receiptSha256: createHash('sha256').update(input.receipt).digest('hex') },
      transaction: await fileIdentity(transaction), wizardControls, sourceFiles,
      compilerSha256: approvedCompiler, toolchainSha256: approvedToolFiles }
    await mkdir(target)
    await rename(setup, resolve(target, name))
    await writeFile(resolve(target, 'installer-manifest.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' })
  } catch (error) {
    console.error('NSIS compiler stage retained for inspection:', stage)
    throw error
  }
  // Only paths created by this invocation are eligible for removal.
  await unredirectedDirectory(stage)
  for (const leaf of [...installerSourceFiles.map(path => basename(path)), ...outputs]) {
    await unlink(resolve(stage, leaf)).catch(error => { if (error.code !== 'ENOENT') throw error })
  }
  await rmdir(stage)
  return manifest
}
