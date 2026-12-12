import { AUTHOR_SKIN_ENTRY, SKIN_ARCHIVE_LIMIT, authorArchiveAssetName, isAuthorSkin } from './author-market-release.mjs'
import { admitCatalog, admitCatalogArchive, downloadFromMirrors, resolveReleaseAssetUrls, sourceApprovedHosts } from './catalog.mjs'
import { decodeSkinAsset } from '../sdk/skin-contract.mjs'

export function verifyCommunitySkinAsset(assetBytes, expectedVersion) {
  return decodeSkinAsset(assetBytes, expectedVersion, { requireCanonical: true })
}

export function hasPureSkinManifest(manifest) {
  const {package:pkg,contributions}=manifest
  const [part]=pkg.components
  return pkg.components.length===1&&part?.componentId==='skin.palette'&&part.kind==='app'&&
    part.transport==='none'&&!part.requiresAuthentication&&!part.requiresConnection&&
    !part.requiredAuthScopes.length&&!part.requestedPermissions.length&&!pkg.requestedPermissions.length&&
    !Object.values(part.requestedBudget).some(Boolean)&&!Object.values(pkg.requestedBudget).some(Boolean)&&
    !pkg.dependencies.length&&!manifest.extensions&&!contributions.tools.length&&!contributions.views.length&&
    !contributions.templates?.length
}

export function admitSkinRelease(release, archive, signature) {
  if (!isAuthorSkin(release.packageId) || archive.length > SKIN_ARCHIVE_LIMIT)
    throw Error('unsupported skin release')
  const { manifest, entries } = admitCatalogArchive(release, archive, signature)
  const { compatibility } = manifest
  const [asset] = entries
  if (manifest.publisher.id !== 'shiqi' || compatibility.hostContract.min !== 1 ||
    compatibility.hostContract.max !== 1 ||
    !compatibility.platforms.some(platform => platform === 'any' || platform === 'win32-x64') ||
    !hasPureSkinManifest(manifest) || entries.length !== 1 || asset?.path !== AUTHOR_SKIN_ENTRY)
    throw Error('unsupported skin package')
  const id = release.packageId.slice('shiqi.skin.'.length)
  return decodeSkinAsset(asset.data, release.version, { expectedId: id, requireCanonical: true })
}

export async function acquireSkinRelease(release, signal, fetcher, source=null, onProgress=null) {
  const name = authorArchiveAssetName(release.packageId, release.version)
  if (!isAuthorSkin(release.packageId) || !name || release.archiveBytes > SKIN_ARCHIVE_LIMIT)
    throw Error('unsupported skin release')
  const hosts = sourceApprovedHosts(source)
  const archive = await downloadFromMirrors(resolveReleaseAssetUrls(release, name, source), release.archiveBytes, signal, fetcher, hosts, undefined, onProgress)
  const signature = await downloadFromMirrors(resolveReleaseAssetUrls(release, name + '.sig.json', source), release.signatureBytes, signal, fetcher, hosts)
  onProgress?.({ phase: 'verifying', downloadedBytes: release.archiveBytes, totalBytes: release.archiveBytes })
  admitSkinRelease(release, archive, signature)
  return { archive, signature }
}

export function readInstalledSkin(record, source, now) {
  if (!Number.isSafeInteger(record.installedAt) || record.installedAt > now)
    throw Error('invalid skin installation witness')
  const catalog = admitCatalog(Buffer.from(record.catalog, 'base64'), source, record.installedAt)
  const release = catalog.entries.get(record.releaseId)
  if (!release || release.packageId !== record.packageId) throw Error('skin release was not signed')
  const skin = admitSkinRelease(release, Buffer.from(record.archive, 'base64'), Buffer.from(record.signature, 'base64'))
  return { release, skin }
}
