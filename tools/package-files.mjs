import { createHash } from 'node:crypto'
import { lstat, open, realpath } from 'node:fs/promises'
import { dirname, isAbsolute, relative, sep } from 'node:path'

export const windowsProgramDirectory = '17 OS'
export const windowsInstallerName = version => '17-OS-' + desktopPackageVersion(version) + '-x64-setup.exe'

export function desktopApplicationSources(paths) {
  return paths.filter(path => path && (
    path === 'package.json' ||
    (path.startsWith('host/') && path !== 'host/renderer/market-view.mjs' && path !== 'host/renderer/market.css') ||
    path.startsWith('plugins/sdk/') ||
    (path.startsWith('plugins/marketplace/') && path !== 'plugins/marketplace/build.mjs' && !path.startsWith('plugins/marketplace/ui/'))
  ))
}

export function desktopPackageVersion(value) {
  if (typeof value !== 'string' || value.trim() !== value ||
      !/^(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})$/.test(value) ||
      value.split('.').some(part => Number(part) > 65535)) {
    throw new Error('Desktop package requires a numeric major.minor.patch version (0–65535 per field)')
  }
  return value
}

export function inside(parent, target) {
  const suffix = relative(parent, target)
  return !!suffix && !isAbsolute(suffix) && suffix !== '..' && !suffix.startsWith('..' + sep)
}

function samePath(left, right) {
  return process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right
}

export async function unredirectedDirectory(directory) {
  for (let current = directory; ; current = dirname(current)) {
    const entry = await lstat(current)
    if (!entry.isDirectory() || entry.isSymbolicLink() || !samePath(await realpath(current), current)) {
      throw new Error('Package ancestors must be unredirected directories')
    }
    if (dirname(current) === current) break
  }
}

const sameFile = (left, right) => ['dev', 'ino', 'nlink', 'size', 'mtimeMs', 'ctimeMs'].every(key => left[key] === right[key])

export async function hashPackageFile(file, limit) {
  const expected = await lstat(file)
  if (!expected.isFile() || expected.isSymbolicLink() || expected.nlink !== 1 || expected.size > limit) {
    throw new Error(`Package input must be a bounded regular file: ${file}`)
  }
  const handle = await open(file, 'r')
  try {
    if (!sameFile(expected, await handle.stat())) throw new Error('Package source changed before hashing')
    const hash = createHash('sha256')
    let bytes = 0
    for await (const block of handle.createReadStream({ start: 0, autoClose: false, highWaterMark: 64 * 1024 })) {
      bytes += block.length
      if (bytes > expected.size) throw new Error('Package file grew during hashing')
      hash.update(block)
    }
    if (bytes !== expected.size || !sameFile(expected, await handle.stat()) || !sameFile(expected, await lstat(file))) {
      throw new Error('Package source changed during hashing')
    }
    return { bytes, sha256: hash.digest('hex') }
  } finally {
    await handle.close()
  }
}

export async function readBounded(file, limit, unique = false, minimum = 1) {
  const expected = await lstat(file)
  if (!expected.isFile() || expected.isSymbolicLink() || expected.size < minimum || expected.size > limit ||
      (unique && expected.nlink !== 1) || !samePath(await realpath(file), file)) {
    throw new Error(`Invalid package file ${file}`)
  }
  const handle = await open(file, 'r')
  try {
    if (!sameFile(expected, await handle.stat())) throw new Error('Package source changed before reading')
    const buffer = Buffer.allocUnsafe(expected.size)
    let offset = 0
    while (offset < buffer.length) {
      const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset)
      if (!bytesRead) throw new Error('Package source was truncated')
      offset += bytesRead
    }
    if (!sameFile(expected, await handle.stat()) || !sameFile(expected, await lstat(file))) {
      throw new Error('Package source changed during reading')
    }
    return buffer
  } finally {
    await handle.close()
  }
}
