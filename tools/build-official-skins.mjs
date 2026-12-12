import { createPrivateKey, sign } from 'node:crypto'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { admitCatalog } from '../plugins/marketplace/catalog.mjs'
import { admitSkinRelease } from '../plugins/marketplace/skin-release.mjs'
import { buildPackage } from '../plugins/sdk/pack.mjs'
import { HOST_CONTRACT, SCHEMA, packageManifest } from '../plugins/sdk/schema.mjs'
import { sha256 } from '../plugins/sdk/sign.mjs'
import { SKIN_ASSET_FILE, encodeSkinAsset } from '../plugins/sdk/skin-contract.mjs'

const AURORA_SVG = [
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1440 900" preserveAspectRatio="xMidYMid slice">',
  '<defs>',
  '<radialGradient id="g1" cx="18%" cy="14%" r="62%"><stop offset="0%" stop-color="#38bdf8" stop-opacity="0.52"/><stop offset="55%" stop-color="#2563eb" stop-opacity="0.18"/><stop offset="100%" stop-color="#0a0f1a" stop-opacity="0"/></radialGradient>',
  '<radialGradient id="g2" cx="84%" cy="82%" r="58%"><stop offset="0%" stop-color="#2dd4bf" stop-opacity="0.44"/><stop offset="58%" stop-color="#1d4ed8" stop-opacity="0.14"/><stop offset="100%" stop-color="#0a0f1a" stop-opacity="0"/></radialGradient>',
  '<linearGradient id="wave" x1="0%" y1="20%" x2="100%" y2="80%"><stop offset="0%" stop-color="#60a5fa" stop-opacity="0.34"/><stop offset="50%" stop-color="#34d399" stop-opacity="0.22"/><stop offset="100%" stop-color="#818cf8" stop-opacity="0.3"/></linearGradient>',
  '</defs>',
  '<rect width="1440" height="900" fill="#0b1322"/>',
  '<rect width="1440" height="900" fill="url(#g1)"/>',
  '<rect width="1440" height="900" fill="url(#g2)"/>',
  '<path d="M-80 280 C 260 120, 620 420, 980 230 C 1210 110, 1360 220, 1520 170 L 1520 520 C 1220 430, 880 610, 520 440 C 240 310, 60 450, -80 410 Z" fill="url(#wave)"/>',
  '<path d="M-60 610 C 310 470, 690 740, 1080 560 C 1260 475, 1390 540, 1500 505 L 1500 900 L -60 900 Z" fill="url(#wave)" opacity="0.55"/>',
  '</svg>',
].join('')

const SAKURA_LIGHT_SVG = [
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1440 900" preserveAspectRatio="xMidYMid slice">',
  '<defs>',
  '<radialGradient id="sl1" cx="14%" cy="12%" r="55%"><stop offset="0%" stop-color="#f9a8d4" stop-opacity="0.48"/><stop offset="100%" stop-color="#fbf5f7" stop-opacity="0"/></radialGradient>',
  '<radialGradient id="sl2" cx="88%" cy="84%" r="54%"><stop offset="0%" stop-color="#fbcfe8" stop-opacity="0.55"/><stop offset="100%" stop-color="#fbf5f7" stop-opacity="0"/></radialGradient>',
  '</defs>',
  '<rect width="1440" height="900" fill="#fbf5f7"/>',
  '<rect width="1440" height="900" fill="url(#sl1)"/>',
  '<rect width="1440" height="900" fill="url(#sl2)"/>',
  '<g fill="#f472b6" opacity="0.22">',
  '<ellipse cx="210" cy="155" rx="26" ry="13" transform="rotate(-24 210 155)"/>',
  '<ellipse cx="1190" cy="190" rx="22" ry="11" transform="rotate(32 1190 190)"/>',
  '<ellipse cx="980" cy="690" rx="28" ry="13" transform="rotate(-18 980 690)"/>',
  '<ellipse cx="320" cy="720" rx="20" ry="10" transform="rotate(28 320 720)"/>',
  '<ellipse cx="760" cy="135" rx="18" ry="9" transform="rotate(15 760 135)"/>',
  '</g>',
  '</svg>',
].join('')

const SAKURA_DARK_SVG = [
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1440 900" preserveAspectRatio="xMidYMid slice">',
  '<defs>',
  '<radialGradient id="sd1" cx="16%" cy="14%" r="58%"><stop offset="0%" stop-color="#be185d" stop-opacity="0.42"/><stop offset="100%" stop-color="#130c10" stop-opacity="0"/></radialGradient>',
  '<radialGradient id="sd2" cx="86%" cy="84%" r="55%"><stop offset="0%" stop-color="#9d174d" stop-opacity="0.36"/><stop offset="100%" stop-color="#130c10" stop-opacity="0"/></radialGradient>',
  '</defs>',
  '<rect width="1440" height="900" fill="#130c10"/>',
  '<rect width="1440" height="900" fill="url(#sd1)"/>',
  '<rect width="1440" height="900" fill="url(#sd2)"/>',
  '<g fill="#f47ca9" opacity="0.2">',
  '<ellipse cx="230" cy="175" rx="26" ry="13" transform="rotate(-24 230 175)"/>',
  '<ellipse cx="1170" cy="210" rx="22" ry="11" transform="rotate(32 1170 210)"/>',
  '<ellipse cx="960" cy="680" rx="28" ry="13" transform="rotate(-18 960 680)"/>',
  '<ellipse cx="340" cy="710" rx="20" ry="10" transform="rotate(28 340 710)"/>',
  '</g>',
  '</svg>',
].join('')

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
    version: '0.2.0',
    name: '深海极光',
    light: { paper: '#141e30', raised: '#1c2940', soft: '#0d1522', ink: '#eaf0fb', muted: '#9bb0d3', accent: '#66b0ff', accentText: '#06182e' },
    dark:  { paper: '#101827', raised: '#172236', soft: '#0a0f1a', ink: '#e8eef9', muted: '#96aacb', accent: '#58a6ff', accentText: '#05162b' },
    style: {
      background: { preset: 'aurora-mesh', primaryGlow: '#38bdf8', secondaryGlow: '#2dd4bf', glowOpacity: 0.3, angle: 135 },
      wallpapers: {
        light: { asset: 'wallpapers/aurora.svg', target: 'both', fit: 'cover', position: 'center', opacity: 0.34, blur: 0, scrim: 0.78 },
        dark:  { asset: 'wallpapers/aurora.svg', target: 'both', fit: 'cover', position: 'center', opacity: 0.38, blur: 0, scrim: 0.76 },
      },
      surfaces: { islandOpacity: 0.84, cardOpacity: 0.88, backdropBlur: 16, borderStyle: 'glow' },
      motion: { ambient: 'aurora-drift', speed: 'normal', intensity: 0.72, interaction: 'magnetic' },
      chrome: { controlShape: 'pill', windowControls: 'pill-cluster', islandStyle: 'padded-card', railStyle: 'floating-dock', radiusScale: 1.1 },
    },
    wallpaperFiles: {
      'wallpapers/aurora.svg': AURORA_SVG,
    },
  },
  {
    packageId: 'shiqi.skin.obsidian',
    id: 'obsidian',
    version: '0.2.0',
    name: '曜石霓虹',
    light: { paper: '#161422', raised: '#201d30', soft: '#0f0e18', ink: '#f0eef9', muted: '#aaa4c8', accent: '#b78eff', accentText: '#16092e' },
    dark:  { paper: '#12111b', raised: '#1a1827', soft: '#0b0a11', ink: '#efeef8', muted: '#a59fc3', accent: '#b084ff', accentText: '#14082b' },
    style: {
      background: { preset: 'cyber-grid', primaryGlow: '#a855f7', secondaryGlow: '#ec4899', glowOpacity: 0.28, patternOpacity: 0.12, angle: 120 },
      surfaces: { islandOpacity: 0.9, cardOpacity: 0.92, backdropBlur: 12, borderStyle: 'glow' },
      motion: { ambient: 'cyber-pulse', speed: 'vivid', intensity: 0.76, interaction: 'crisp' },
      chrome: { controlShape: 'cyber-cut', windowControls: 'cyber-frame', islandStyle: 'neon-frame', railStyle: 'minimal', radiusScale: 0.85 },
    },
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
    version: '0.2.0',
    name: '樱粉微光',
    light: { paper: '#fbf5f7', raised: '#ffffff', soft: '#f2e6eb', ink: '#2b1520', muted: '#6b4757', accent: '#b32d63', accentText: '#ffffff' },
    dark:  { paper: '#1c1318', raised: '#261a21', soft: '#130c10', ink: '#f6e9ef', muted: '#c2a3b1', accent: '#f47ca9', accentText: '#280816' },
    style: {
      background: {
        light: { preset: 'silk-diagonal', primaryGlow: '#f472b6', secondaryGlow: '#fb7185', glowOpacity: 0.22, angle: 140 },
        dark:  { preset: 'silk-diagonal', primaryGlow: '#db2777', secondaryGlow: '#f472b6', glowOpacity: 0.28, angle: 140 },
      },
      wallpapers: {
        light: { asset: 'wallpapers/sakura-light.svg', target: 'both', fit: 'cover', position: 'center', opacity: 0.42, blur: 0, scrim: 0.8 },
        dark:  { asset: 'wallpapers/sakura-dark.svg', target: 'both', fit: 'cover', position: 'center', opacity: 0.38, blur: 0, scrim: 0.78 },
      },
      surfaces: { islandOpacity: 0.86, cardOpacity: 0.9, backdropBlur: 14, borderStyle: 'double-ring' },
      motion: { ambient: 'silk-wave', speed: 'calm', intensity: 0.65, interaction: 'bouncy' },
      chrome: { controlShape: 'circle', windowControls: 'orb-dots', islandStyle: 'padded-card', railStyle: 'orb-rail', radiusScale: 1.2 },
    },
    wallpaperFiles: {
      'wallpapers/sakura-light.svg': SAKURA_LIGHT_SVG,
      'wallpapers/sakura-dark.svg': SAKURA_DARK_SVG,
    },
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

export function signCatalogEnvelope({ sequence, releases, keyId, catalogPrivateKeyPem, now = Date.now() }) {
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

export async function buildOfficialSkinReleases({
  root = resolve(import.meta.dirname, '..'),
  outDir = resolve(root, '.workspace', 'artifacts', 'skin-releases-v0.1.27'),
  prevSkinPayload,
  keys,
  skinSourceConfig,
  assetSourceBase = 'https://github.com/canyexuanfan/17OS/releases/download/market-packages/',
}) {
  const stageRoot = resolve(root, '.workspace', 'tmp', 'skin-build-stage')
  await rm(stageRoot, { recursive: true, force: true })
  await mkdir(outDir, { recursive: true })
  await mkdir(stageRoot, { recursive: true })

  const prevSkinByVer = new Map((prevSkinPayload?.releases ?? []).map(r => [`${r.packageId}@${r.version}`, r]))
  const builtSkinReleases = []
  const newlyBuiltFiles = []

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
    if (spec.wallpaperFiles) {
      for (const [relPath, content] of Object.entries(spec.wallpaperFiles)) {
        const dst = join(payloadDir, relPath)
        await mkdir(dirname(dst), { recursive: true })
        await writeFile(dst, Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8'))
      }
    }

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

  const newSkinByPkg = new Map(builtSkinReleases.map(r => [r.packageId, r]))
  const priorSkinPerPkg = new Map()
  for (const r of [...(prevSkinPayload?.releases ?? [])].reverse()) {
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
  const nextSkinSeq = (prevSkinPayload?.sequence ?? 0) + 1
  const skinCatalogBytes = signCatalogEnvelope({
    sequence: nextSkinSeq,
    releases: mergedSkinReleases,
    keyId: keys.keyId,
    catalogPrivateKeyPem: keys.catalogPrivateKeyPem,
  })
  const verifiedSkinCat = admitCatalog(skinCatalogBytes, skinSourceConfig)
  await writeFile(join(outDir, 'skin-catalog.json'), skinCatalogBytes)

  return {
    outDir,
    newlyBuiltFiles,
    builtSkinReleases,
    skinCatalogBytes,
    verifiedSkinCat,
  }
}

async function main() {
  const root = resolve(import.meta.dirname, '..')
  const outDir = resolve(root, '.workspace', 'artifacts', 'skin-releases-v0.1.27')
  await rm(outDir, { recursive: true, force: true })
  const keys = JSON.parse(await readFile(resolve(root, '.workspace/keys/17os-official-keys.json'), 'utf8'))
  const skinSourceConfig = JSON.parse(await readFile(resolve(root, 'plugins/marketplace/skin-source.json'), 'utf8'))
  const prevSkinEnv = await (await fetch('https://github.com/canyexuanfan/17OS/releases/download/market-catalog/skin-catalog.json')).json()
  const prevSkinPayload = JSON.parse(Buffer.from(prevSkinEnv.payload, 'base64url').toString('utf8'))

  const res = await buildOfficialSkinReleases({
    root,
    outDir,
    prevSkinPayload,
    keys,
    skinSourceConfig,
  })
  console.log(JSON.stringify({
    outDir: res.outDir,
    newlyBuiltFiles: res.newlyBuiltFiles,
    skinCatalog: {
      sequence: res.verifiedSkinCat.sequence,
      entries: res.verifiedSkinCat.entries.size,
      skins: res.builtSkinReleases.map(r => ({ id: `${r.packageId}@${r.version}`, bytes: r.archiveBytes, sha256: r.packageSha256 })),
    },
  }, null, 2))
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  await main()
}
