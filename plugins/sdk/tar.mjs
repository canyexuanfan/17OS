// 最小确定性 ustar：只写普通文件，mtime/uid/gid 置零，路径排序，读取时拒绝其他条目类型。
const BLOCK = 512
export const MAX_ENTRIES = 512
export const MAX_ARCHIVE_BYTES = 64 * 1024 * 1024

function octal(value, width) {
  return value.toString(8).padStart(width - 1, '0') + '\0'
}

function header(path, size, mode) {
  const buf = Buffer.alloc(BLOCK)
  const name = Buffer.from(path, 'utf8')
  if (name.length > 100) throw new Error(`tar.path-too-long: ${path}`)
  name.copy(buf, 0)
  buf.write(octal(mode, 8), 100, 'ascii')
  buf.write(octal(0, 8), 108, 'ascii')
  buf.write(octal(0, 8), 116, 'ascii')
  buf.write(octal(size, 12), 124, 'ascii')
  buf.write(octal(0, 12), 136, 'ascii')
  buf.fill(0x20, 148, 156)
  buf.write('0', 156, 'ascii')
  buf.write('ustar\u000000', 257, 'ascii')
  let sum = 0
  for (const byte of buf) sum += byte
  buf.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 'ascii')
  return buf
}

export function encodeTar(entries) {
  // manifest.json 固定为首条目，读取方无需解压全部负载即可先校验清单。
  const rank = path => (path === 'manifest.json' ? 0 : 1)
  const sorted = [...entries].sort((a, b) => rank(a.path) - rank(b.path) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  if (sorted.length > MAX_ENTRIES) throw new Error('tar.too-many-entries')
  const parts = []
  let previous = null
  for (const entry of sorted) {
    if (entry.path === previous) throw new Error(`tar.duplicate: ${entry.path}`)
    previous = entry.path
    const data = Buffer.from(entry.data)
    parts.push(header(entry.path, data.length, entry.executable ? 0o755 : 0o644), data)
    const pad = (BLOCK - (data.length % BLOCK)) % BLOCK
    if (pad) parts.push(Buffer.alloc(pad))
  }
  parts.push(Buffer.alloc(BLOCK * 2))
  return Buffer.concat(parts)
}

export function decodeTar(buffer) {
  if (buffer.length > MAX_ARCHIVE_BYTES || buffer.length % BLOCK) throw new Error('tar.invalid-size')
  const entries = []
  let offset = 0
  while (offset + BLOCK <= buffer.length) {
    const block = buffer.subarray(offset, offset + BLOCK)
    if (block.every(byte => byte === 0)) return entries
    const stored = parseInt(block.toString('ascii', 148, 156).replace(/[\0 ]/g, ''), 8)
    const check = Buffer.from(block)
    check.fill(0x20, 148, 156)
    let sum = 0
    for (const byte of check) sum += byte
    if (sum !== stored) throw new Error('tar.checksum')
    if (block.toString('ascii', 257, 262) !== 'ustar') throw new Error('tar.not-ustar')
    const type = block[156]
    if (type !== 0x30 && type !== 0) throw new Error('tar.entry-type')
    if (block.toString('ascii', 345, 500).replace(/\0/g, '')) throw new Error('tar.prefix-unsupported')
    const path = block.toString('utf8', 0, 100).replace(/\0.*$/s, '')
    const size = parseInt(block.toString('ascii', 124, 136).replace(/[\0 ]/g, ''), 8)
    const mode = parseInt(block.toString('ascii', 100, 108).replace(/[\0 ]/g, ''), 8)
    offset += BLOCK
    if (!Number.isSafeInteger(size) || offset + size > buffer.length) throw new Error('tar.truncated')
    if (entries.length >= MAX_ENTRIES) throw new Error('tar.too-many-entries')
    entries.push({ path, data: Buffer.from(buffer.subarray(offset, offset + size)), executable: (mode & 0o111) !== 0 })
    offset += size + ((BLOCK - (size % BLOCK)) % BLOCK)
  }
  throw new Error('tar.missing-end')
}
