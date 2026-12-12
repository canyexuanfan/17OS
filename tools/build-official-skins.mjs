import { createPrivateKey, sign } from 'node:crypto'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { buildMarketplacePackage } from '../plugins/marketplace/build.mjs'
import { admitCatalog, admitMarketplace } from '../plugins/marketplace/catalog.mjs'
import { admitSkinRelease } from '../plugins/marketplace/skin-release.mjs'
import { buildPackage } from '../plugins/sdk/pack.mjs'
import { HOST_CONTRACT, SCHEMA, packageManifest } from '../plugins/sdk/schema.mjs'
import { sha256 } from '../plugins/sdk/sign.mjs'
import { SKIN_ASSET_FILE, encodeSkinAsset } from '../plugins/sdk/skin-contract.mjs'

export const OFFICIAL_SKINS_SPEC = Object.freeze([
  {
    packageId: 'shiqi.skin.warm',
    id: 'warm',
    version: '0.1.2',
    name: '宣纸暖白',
    light: { paper: '#f6f4ee', raised: '#fdfcf9', soft: '#ece8df', ink: '#172624', muted: '#4e5c59', accent: '#0f766a', accentText: '#ffffff' },
    dark:  { paper: '#131b1a', raised: '#1b2524', soft: '#0d1312', ink: '#edf3f1', muted: '#9cb0ac', accent: '#45cbb9', accentText: '#081d1a' },
  },
  {
    packageId: 'shiqi.skin.night',
    id: 'night',
    version: '0.2.1',
    name: '玄墨夜青',
    light: { paper: '#161f1e', raised: '#1f2a29', soft: '#101716', ink: '#ecf3f1', muted: '#9eb2ae', accent: '#42ccb9', accentText: '#071e1a' },
    dark:  { paper: '#131a1a', raised: '#1b2424', soft: '#0c1111', ink: '#ebf2f0', muted: '#98aca8', accent: '#3fd0be', accentText: '#06201c' },
  },
  {
    packageId: 'shiqi.skin.ocean',
    id: 'ocean',
    version: '0.1.0',
    name: '深海极光',
    light: { paper: '#141e30', raised: '#1c2940', soft: '#0d1522', ink: '#eaf0fb', muted: '#9bb0d3', accent: '#66b0ff', accentText: '#06182e' },
    dark:  { paper: '#101827', raised: '#172236', soft: '#0a0f1a', ink: '#e8eef9', muted: '#96aacb', accent: '#58a6ff', accentText: '#05162b' },
  },
  {
    packageId: 'shiqi.skin.obsidian',
    id: 'obsidian',
    version: '0.1.0',
    name: '曜石霓虹',
    light: { paper: '#161422', raised: '#201d30', soft: '#0f0e18', ink: '#f0eef9', muted: '#aaa4c8', accent: '#b78eff', accentText: '#16092e' },
    dark:  { paper: '#12111b', raised: '#1a1827', soft: '#0b0a11', ink: '#efeef8', muted: '#a59fc3', accent: '#b084ff', accentText: '#14082b' },
  },
  {
    packageId: 'shiqi.skin.nordic',
    id: 'nordic',
    version: '0.1.0',
    name: '北欧雾蓝',
    light: { paper: '#f3f7fb', raised: '#ffffff', soft: '#e6edf5', ink: '#122033', muted: '#465a73', accent: '#1b5bbf', accentText: '#ffffff' },
    dark:  { paper: '#121a26', raised: '#1a2535', soft: '#0c121b', ink: '#e8eff8', muted: '#96a9c3', accent: '#5ca3ff', accentText: '#07182e' },
  },
  {
    packageId: 'shiqi.skin.sakura',
    id: 'sakura',
    version: '0.1.0',
    name: '樱粉微光',
    light: { paper: '#fbf5f7', raised: '#ffffff', soft: '#f2e6eb', ink: '#2b1520', muted: '#6b4757', accent: '#b32d63', accentText: '#ffffff' },
    dark:  { paper: '#1c1318', raised: '#261a21', soft: '#130c10', ink: '#f6e9ef', muted: '#c2a3b1', accent: '#f47ca9', accentText: '#280816' },
  },
  {
    packageId: 'shiqi.skin.forest',
    id: 'forest',
    version: '0.1.0',
    name: '松林苔影',
    light: { paper: '#f3f7f2', raised: '#ffffff', soft: '#e5eee4', ink: '#142417', muted: '#465c4a', accent: '#216936', accentText: '#ffffff' },
    dark:  { paper: '#111b14', raised: '#18261c', soft: '#0b120d', ink: '#e7f2e9', muted: '#97b29c', accent: '#56c977', accentText: '#07210f' },
  },
  {
    packageId: 'shiqi.skin.amber',
    id: 'amber',
    version: '0.1.0',
    name: '琥珀拿铁',
    light: { paper: '#faf4ec', raised: '#ffffff', soft: '#efe5d8', ink: '#291b10', muted: '#664f3d', accent: '#a34711', accentText: '#ffffff' },
    dark:  { paper: '#1c1610', raised: '#261e17', soft: '#130e0a', ink: '#f5ece2', muted: '#bfa995', accent: '#f0944d', accentText: '#261103' },
  },
])

function signCatalogEnvelope({ sequence, releases, keyId, catalogPrivateKeyPem, now = Date.now() }) {
  const payloadObj = {
    schema: 2,
    sequence,
    issuedAt: new Date(now).toISOString(),
    expiresAt: new Date(now + 365 * 24 * 60 * 60 * 1000).toISOString(),
    releases,
  }
  const message = Buffer.from(JSON.stringify(payloadObj), 'utf8')
  const signer = createPrivateKey(catalogPrivateKeyPem)
  const envelope = {
    schema: 2,
    keyId,
    payload: message.toString('base64url'),
    signature: sign(null, message, signer).toString('base64url'),
  }
  return Buffer.from(JSON.stringify(envelope) + '\n', 'utf8')
}

async function main() {
  const root = resolve(import.meta.dirname, '..')
  const outDir = resolve(root, '.workspace', 'artifacts', 'market-release-0.2.4')
  const stageRoot = resolve(root, '.workspace', 'tmp', 'skin-build-stage')
  await rm(outDir, { recursive: true, force: true })
  await rm(stageRoot, { recursive: true, force: true })
  await mkdir(outDir, { recursive: true })
  await mkdir(stageRoot, { recursive: true })

  const keys = JSON.parse(await readFile(resolve(root, '.workspace/keys/17os-official-keys.json'), 'utf8'))
  const sourceConfig = JSON.parse(await readFile(resolve(root, 'plugins/marketplace/source.json'), 'utf8'))
  const skinSourceConfig = JSON.parse(await readFile(resolve(root, 'plugins/marketplace/skin-source.json'), 'utf8'))
  const assetSourceBase = 'https://github.com/canyexuanfan/17OS/releases/download/market-packages/'

  // Fetch existing catalogs so we keep prior rollback releases intact
  const prevPluginEnv = await (await fetch('https://github.com/canyexuanfan/17OS/releases/download/market-catalog/catalog.json')).json()
  const prevPluginPayload = JSON.parse(Buffer.from(prevPluginEnv.payload, 'base64url').toString('utf8'))
  const prevSkinEnv = await (await fetch('https://github.com/canyexuanfan/17OS/releases/download/market-catalog/skin-catalog.json')).json()
  const prevSkinPayload = JSON.parse(Buffer.from(prevSkinEnv.payload, 'base64url').toString('utf8'))

  // 1. Build shiqi.marketplace@0.2.4
  const marketBuilt = await buildMarketplacePackage({
    version: '0.2.4',
    signer: keys.author,
    outDir,
  })
  const marketReleaseEntry = {
    kind: 'author',
    publisher: 'canyexuanfan/17OS',
    authorPublisher: 'shiqi',
    packageId: marketBuilt.packageId,
    version: marketBuilt.version,
    signingKey: marketBuilt.signingKey,
    source: assetSourceBase,
    archiveBytes: marketBuilt.archive.length,
    packageSha256: marketBuilt.archiveSha256,
    signatureBytes: marketBuilt.signatureBytes.length,
    signatureSha256: marketBuilt.signatureSha256,
  }
  admitMarketplace(marketReleaseEntry, marketBuilt.archive, marketBuilt.signatureBytes)

  // 2. Build only new official skin package versions (never overwrite an already-published version!)
  const prevSkinByVer = new Map(prevSkinPayload.releases.map(r => [`${r.packageId}@${r.version}`, r]))
  const builtSkinReleases = []
  const newlyBuiltFiles = [
    `shiqi.marketplace-${marketBuilt.version}.s17plugin`,
    `shiqi.marketplace-${marketBuilt.version}.s17plugin.sig.json`,
  ]
  for (const spec of OFFICIAL_SKINS_SPEC) {
    const existingEntry = prevSkinByVer.get(`${spec.packageId}@${spec.version}`)
    if (existingEntry) {
      builtSkinReleases.push(existingEntry)
      continue
    }
    const payloadDir = join(stageRoot, spec.id)
    await mkdir(payloadDir, { recursive: true })
    const skinBytes = encodeSkinAsset(spec)
    await writeFile(join(payloadDir, SKIN_ASSET_FILE), skinBytes)

    const declaration = {
      schema: SCHEMA,
      publisher: { id: 'shiqi', name: '十七°', signingKey: keys.author.keyId },
      package: packageManifest({
        packageId: spec.packageId,
        version: spec.version,
        components: [{ componentId: 'skin.palette', kind: 'app', transport: 'none', requestedPermissions: [] }],
      }),
      compatibility: { hostContract: { min: HOST_CONTRACT, max: HOST_CONTRACT }, platforms: ['any'] },
      contributions: { tools: [], views: [] },
    }
    const built = await buildPackage({
      declaration,
      payloadDir,
      outDir,
      privateKeyPem: keys.author.privateKeyPem,
    })
    await rm(built.outputs.sidecar, { force: true })
    const archiveBytesBuf = await readFile(built.outputs.archive)
    const sigBytesBuf = await readFile(built.outputs.signature)
    const entry = {
      kind: 'author',
      publisher: 'canyexuanfan/17OS',
      authorPublisher: 'shiqi',
      packageId: spec.packageId,
      version: spec.version,
      signingKey: keys.author.keyId,
      source: assetSourceBase,
      archiveBytes: archiveBytesBuf.length,
      packageSha256: sha256(archiveBytesBuf),
      signatureBytes: sigBytesBuf.length,
      signatureSha256: sha256(sigBytesBuf),
    }
    admitSkinRelease(entry, archiveBytesBuf, sigBytesBuf)
    builtSkinReleases.push(entry)
    newlyBuiltFiles.push(
      `${spec.packageId}-${spec.version}.s17plugin`,
      `${spec.packageId}-${spec.version}.s17plugin.sig.json`,
    )
  }
  await rm(stageRoot, { recursive: true, force: true })

  // 3. Sign skin-catalog.json (next sequence, keeping prior rollback entries bounded <= 16)
  const newSkinByPkg = new Map(builtSkinReleases.map(r => [r.packageId, r]))
  const priorSkinPerPkg = new Map()
  for (const r of [...prevSkinPayload.releases].reverse()) {
    const fresh = newSkinByPkg.get(r.packageId)
    if (fresh && r.version !== fresh.version && !priorSkinPerPkg.has(r.packageId)) {
      priorSkinPerPkg.set(r.packageId, r)
    }
  }
  const maxPriorSkins = Math.max(0, 16 - builtSkinReleases.length)
  const retainedPriorSkins = [...priorSkinPerPkg.values()].slice(0, maxPriorSkins)
  const mergedSkinReleases = [
    ...retainedPriorSkins,
    ...builtSkinReleases,
  ]
  const nextSkinSeq = prevSkinPayload.sequence + 1
  const skinCatalogBytes = signCatalogEnvelope({
    sequence: nextSkinSeq,
    releases: mergedSkinReleases,
    keyId: keys.keyId,
    catalogPrivateKeyPem: keys.catalogPrivateKeyPem,
  })
  const verifiedSkinCat = admitCatalog(skinCatalogBytes, skinSourceConfig)
  await writeFile(join(outDir, 'skin-catalog.json'), skinCatalogBytes)

  // 4. Sign catalog.json (next sequence, keeping prior marketplace releases + 0.2.4 bounded <= 16)
  const priorPlugins = prevPluginPayload.releases.filter(
    r => `${r.packageId}@${r.version}` !== `${marketReleaseEntry.packageId}@${marketReleaseEntry.version}`
  )
  const mergedPluginReleases = [
    ...priorPlugins.slice(-15),
    marketReleaseEntry,
  ]
  const nextPluginSeq = prevPluginPayload.sequence + 1
  const pluginCatalogBytes = signCatalogEnvelope({
    sequence: nextPluginSeq,
    releases: mergedPluginReleases,
    keyId: keys.keyId,
    catalogPrivateKeyPem: keys.catalogPrivateKeyPem,
  })
  const verifiedPluginCat = admitCatalog(pluginCatalogBytes, sourceConfig)
  await writeFile(join(outDir, 'catalog.json'), pluginCatalogBytes)

  console.log(JSON.stringify({
    outDir,
    newlyBuiltFiles,
    marketplace: {
      version: marketBuilt.version,
      bytes: marketBuilt.archive.length,
      sha256: marketBuilt.archiveSha256,
      catalogSequence: verifiedPluginCat.sequence,
      catalogEntries: verifiedPluginCat.entries.size,
    },
    skinCatalog: {
      sequence: verifiedSkinCat.sequence,
      entries: verifiedSkinCat.entries.size,
      skins: builtSkinReleases.map(r => ({ id: `${r.packageId}@${r.version}`, bytes: r.archiveBytes, sha256: r.packageSha256 })),
    },
  }, null, 2))
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  await main()
}
