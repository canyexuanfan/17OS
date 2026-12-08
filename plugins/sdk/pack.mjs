import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { validateManifest } from './schema.mjs'
import { canonicalJson, releaseStatement, sha256, signStatement } from './sign.mjs'
import { decodeTar, encodeTar } from './tar.mjs'

export const MAX_FILE_BYTES = 8 * 1024 * 1024

async function walk(root, dir = root, out = []) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isSymbolicLink()) throw new Error(`pack.symlink: ${full}`)
    if (entry.isDirectory()) await walk(root, full, out)
    else if (entry.isFile()) out.push(relative(root, full).split(sep).join('/'))
  }
  return out
}

export const archiveName = m => `${m.package.packageId.replace(/[/:]/g, '_')}-${m.package.version}.s17plugin`

// 由作者声明（不含 files）与负载目录生成完整清单和确定性包体。
export async function buildPackage({ declaration, payloadDir, outDir, privateKeyPem }) {
  const paths = (await walk(payloadDir)).sort()
  const entries = []
  const files = []
  for (const path of paths) {
    const data = await readFile(join(payloadDir, path))
    if (data.length > MAX_FILE_BYTES) throw new Error(`pack.file-too-large: ${path}`)
    entries.push({ path, data })
    files.push({ path, bytes: data.length, sha256: sha256(data) })
  }
  const manifest = validateManifest({ ...declaration, files })
  const manifestBytes = Buffer.from(canonicalJson(manifest) + '\n', 'utf8')
  const archive = encodeTar([{ path: 'manifest.json', data: manifestBytes }, ...entries])
  const archiveSha256 = sha256(archive)
  const name = archiveName(manifest)
  const signed = signStatement(releaseStatement({ manifest, archiveSha256, manifestSha256: sha256(manifestBytes) }), privateKeyPem)
  await mkdir(outDir, { recursive: true })
  const outputs = {
    archive: join(outDir, name), sidecar: join(outDir, `${name}.sha256`), signature: join(outDir, `${name}.sig.json`),
  }
  // 先写临时名再改名，中断时不留下看似完整的半成品。
  for (const [path, data] of [[outputs.archive, archive], [outputs.sidecar, `${archiveSha256.slice(7)}  ${name}\n`],
    [outputs.signature, JSON.stringify(signed, null, 2) + '\n']]) {
    await writeFile(`${path}.partial`, data)
    await rename(`${path}.partial`, path)
  }
  return { manifest, archiveSha256, name, outputs, signed }
}

// 只读校验：清单合法、条目集合与清单精确一致、逐文件摘要匹配。
export function verifyArchive(buffer) {
  let entries
  try { entries = decodeTar(buffer) } catch (error) { return { ok: false, code: 'archive.corrupt', detail: error.message } }
  if (entries[0]?.path !== 'manifest.json') return { ok: false, code: 'archive.not-plugin' }
  let manifest
  try { manifest = validateManifest(JSON.parse(entries[0].data.toString('utf8'))) } catch (error) {
    return { ok: false, code: 'archive.manifest-invalid', detail: error.message }
  }
  const payload = entries.slice(1)
  if (payload.length !== manifest.files.length) return { ok: false, code: 'archive.file-set' }
  for (let i = 0; i < payload.length; i += 1) {
    const f = manifest.files[i]
    if (payload[i].path !== f.path || payload[i].data.length !== f.bytes || sha256(payload[i].data) !== f.sha256) {
      return { ok: false, code: 'archive.file-hash', detail: f.path }
    }
  }
  return { ok: true, manifest, manifestSha256: sha256(entries[0].data), archiveSha256: sha256(buffer), entries: payload }
}
