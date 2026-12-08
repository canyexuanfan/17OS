import { validRange } from './semver.mjs'

// 作者清单候选 schema。package 字段顺序与 crates/plugin-runtime 的 serde 声明一致，
// 便于宿主侧用同一字节计算 manifest_content_hash。接入基线保留 0-candidate 线格式，破坏性改动需要新版本。
export const SCHEMA = 's17.plugin/0-candidate'
export const HOST_CONTRACT = 1
export const COMPONENT_KINDS = ['skill', 'tool', 'hook', 'workflow', 'mcp_server', 'connector', 'app']
export const TRANSPORTS = ['none', 'in_process', 'stdio', 'http', 'remote']
export const VIEW_SLOTS = ['sidebar', 'page', 'artifact-viewer', 'session-tool', 'settings']
export const PLATFORMS = ['win32-x64', 'win32-arm64', 'darwin-x64', 'darwin-arm64', 'linux-x64', 'linux-arm64', 'any']
const BUDGET_KEYS = ['maxCpuMillis', 'maxWallTimeMillis', 'maxMemoryBytes', 'maxDiskBytes', 'maxNetworkBytes',
  'maxProcesses', 'maxOpenFiles', 'maxOutputBytes', 'maxConcurrency']
const IDENT = /^[A-Za-z0-9._:/-]{1,160}$/
const VERSION = /^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/
const PATH = /^(?!\/)(?!.*(?:^|\/)\.\.?(?:\/|$))[A-Za-z0-9._/-]{1,200}$/
export const SHA = /^sha256:[0-9a-f]{64}$/
export const CONTRIBUTION_KINDS = ['tools', 'views', 'templates']

export class ManifestError extends Error {
  constructor(code, message) { super(`${code}: ${message}`); this.code = code }
}
const fail = (code, message) => { throw new ManifestError(code, message) }
const exactKeys = (value, keys, where) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('manifest.type', `${where} must be an object`)
  const extra = Object.keys(value).filter(key => !keys.includes(key))
  if (extra.length) fail('manifest.unknown-field', `${where}: ${extra.join(', ')}`)
  for (const key of keys) if (!(key in value)) fail('manifest.missing-field', `${where}.${key}`)
}
const ident = (value, where) => { if (typeof value !== 'string' || !IDENT.test(value)) fail('manifest.identifier', where) }
const strings = (value, where) => {
  if (!Array.isArray(value) || value.some(item => typeof item !== 'string' || !item.trim())) fail('manifest.list', where)
  const sorted = [...new Set(value)].sort()
  if (sorted.length !== value.length || sorted.some((item, i) => item !== value[i])) fail('manifest.list-order', `${where} must be sorted and unique`)
}

export function budget(values = {}) {
  const out = {}
  for (const key of BUDGET_KEYS) {
    const value = values[key] ?? 0
    if (!Number.isSafeInteger(value) || value < 0) fail('manifest.budget', key)
    out[key] = value
  }
  return out
}

// 按 Rust 声明顺序重建对象，作者传入任意顺序都能得到确定字节。
export function component(c) {
  return { componentId: c.componentId, kind: c.kind, transport: c.transport ?? 'none',
    requestedPermissions: [...new Set(c.requestedPermissions ?? [])].sort(), requestedBudget: budget(c.requestedBudget),
    requiresConnection: c.requiresConnection ?? false, requiresAuthentication: c.requiresAuthentication ?? false,
    requiredAuthScopes: [...new Set(c.requiredAuthScopes ?? [])].sort() }
}

export function packageManifest(p) {
  return { packageId: p.packageId, version: p.version, components: (p.components ?? []).map(component),
    requestedPermissions: [...new Set(p.requestedPermissions ?? [])].sort(), requestedBudget: budget(p.requestedBudget),
    dependencies: (p.dependencies ?? []).map(d => ({ packageId: d.packageId, exactVersion: d.exactVersion ?? null })) }
}

export function validatePackage(p) {
  exactKeys(p, ['packageId', 'version', 'components', 'requestedPermissions', 'requestedBudget', 'dependencies'], 'package')
  ident(p.packageId, 'package.packageId')
  if (typeof p.version !== 'string' || !VERSION.test(p.version)) fail('manifest.version', 'package.version must be semver')
  if (!Array.isArray(p.components) || !p.components.length) fail('manifest.components', 'at least one component')
  const ids = new Set()
  for (const c of p.components) {
    exactKeys(c, ['componentId', 'kind', 'transport', 'requestedPermissions', 'requestedBudget', 'requiresConnection',
      'requiresAuthentication', 'requiredAuthScopes'], `component ${c?.componentId}`)
    ident(c.componentId, 'componentId')
    if (ids.has(c.componentId)) fail('manifest.duplicate-component', c.componentId)
    ids.add(c.componentId)
    if (!COMPONENT_KINDS.includes(c.kind)) fail('manifest.kind', c.kind)
    if (!TRANSPORTS.includes(c.transport)) fail('manifest.transport', c.transport)
    if (c.requiresAuthentication && !c.requiresConnection) fail('manifest.auth', 'authentication requires a connection-bound component')
    if (c.requiresConnection && ['none', 'in_process'].includes(c.transport)) fail('manifest.transport', 'connection requires external transport')
    strings(c.requestedPermissions, `${c.componentId}.requestedPermissions`)
    strings(c.requiredAuthScopes, `${c.componentId}.requiredAuthScopes`)
    budget(c.requestedBudget)
  }
  strings(p.requestedPermissions, 'package.requestedPermissions')
  // 与宿主 runtime.rs 一致：授权集合 = 包级权限 ∪ 所选组件权限，此处不额外要求子集。
  budget(p.requestedBudget)
  const deps = new Set()
  for (const d of p.dependencies) {
    exactKeys(d, ['packageId', 'exactVersion'], 'dependency')
    ident(d.packageId, 'dependency.packageId')
    if (d.packageId === p.packageId) fail('manifest.self-dependency', d.packageId)
    const key = `${d.packageId}@${d.exactVersion}`
    if (deps.has(key)) fail('manifest.duplicate-dependency', key)
    deps.add(key)
  }
  return p
}

// 宿主授权提示所见的权限集合（包级 ∪ 选中组件）。
export function effectivePermissions(p, componentIds = p.components.map(c => c.componentId)) {
  const set = new Set(p.requestedPermissions)
  for (const c of p.components) if (componentIds.includes(c.componentId)) c.requestedPermissions.forEach(x => set.add(x))
  return [...set].sort()
}

// 可选键：缺省时不出现在清单里，旧包字节与摘要保持不变。
const optionalKeys = (value, required, optional, where) => {
  exactKeys(value, required.concat(optional.filter(k => k in (value ?? {}))), where)
}
const EXT_POINT = /^[a-z][a-z0-9-]{0,40}(?:\.[a-z][a-z0-9-]{0,40}){1,4}$/

// 候选扩展点：主包 provides，子包 extends。只声明结构，不授予任何权限。
export function validateExtensions(m) {
  if (!('extensions' in m)) return
  optionalKeys(m.extensions, [], ['provides', 'extends'], 'extensions')
  const provided = new Set()
  for (const p of m.extensions.provides ?? []) {
    exactKeys(p, ['id', 'version', 'title', 'contributionKinds'], 'extensions.provides')
    if (!EXT_POINT.test(p.id) || provided.has(p.id)) fail('manifest.extension-point', `provides ${p.id}`)
    if (typeof p.version !== 'string' || !VERSION.test(p.version)) fail('manifest.extension-version', p.id)
    if (typeof p.title !== 'string' || !p.title.trim()) fail('manifest.extension-point', `${p.id}.title`)
    strings(p.contributionKinds, `${p.id}.contributionKinds`)
    if (!p.contributionKinds.length || p.contributionKinds.some(k => !CONTRIBUTION_KINDS.includes(k))) fail('manifest.extension-kinds', p.id)
    provided.add(p.id)
  }
  const targets = new Set()
  for (const e of m.extensions.extends ?? []) {
    exactKeys(e, ['packageId', 'extensionPoint', 'versionRange'], 'extensions.extends')
    ident(e.packageId, 'extensions.extends.packageId')
    if (e.packageId === m.package.packageId) fail('manifest.self-extension', e.packageId)
    if (!EXT_POINT.test(e.extensionPoint)) fail('manifest.extension-point', e.extensionPoint)
    if (!validRange(e.versionRange)) fail('manifest.extension-range', e.versionRange)
    const key = `${e.packageId}#${e.extensionPoint}`
    if (targets.has(key)) fail('manifest.duplicate-extension', key)
    targets.add(key)
  }
}

export function validateManifest(m) {
  optionalKeys(m, ['schema', 'publisher', 'package', 'compatibility', 'contributions', 'files'], ['extensions'], 'manifest')
  if (m.schema !== SCHEMA) fail('manifest.schema', `expected ${SCHEMA}`)
  exactKeys(m.publisher, ['id', 'name', 'signingKey'], 'publisher')
  ident(m.publisher.id, 'publisher.id')
  if (!/^ed25519:[A-Za-z0-9+/=]{40,80}$/.test(m.publisher.signingKey)) fail('manifest.publisher-key', 'publisher.signingKey')
  validatePackage(m.package)
  exactKeys(m.compatibility, ['hostContract', 'platforms'], 'compatibility')
  const { min, max } = m.compatibility.hostContract ?? {}
  if (!Number.isSafeInteger(min) || !Number.isSafeInteger(max) || min < 1 || max < min) fail('manifest.host-contract', 'hostContract range')
  strings(m.compatibility.platforms, 'compatibility.platforms')
  if (!m.compatibility.platforms.length || m.compatibility.platforms.some(p => !PLATFORMS.includes(p))) fail('manifest.platform', 'platforms')
  optionalKeys(m.contributions, ['tools', 'views'], ['templates'], 'contributions')
  const kinds = new Map(m.package.components.map(c => [c.componentId, c.kind]))
  const templateIds = new Set()
  for (const t of m.contributions.templates ?? []) {
    exactKeys(t, ['componentId', 'id', 'title', 'description', 'entry'], 'template')
    // 声明式模板只是数据：所属组件必须是无传输、无权限的 skill，杜绝借模板执行代码。
    const owner = m.package.components.find(c => c.componentId === t.componentId)
    if (!owner || owner.kind !== 'skill' || owner.transport !== 'none' || owner.requestedPermissions.length) {
      fail('manifest.template-owner', t.id)
    }
    if (!/^[a-z][a-z0-9-]{0,63}$/.test(t.id) || templateIds.has(t.id)) fail('manifest.template', t.id)
    if (typeof t.title !== 'string' || !t.title.trim() || typeof t.description !== 'string') fail('manifest.template', t.id)
    if (!/\.json$/.test(t.entry) || !m.files.some(f => f.path === t.entry)) fail('manifest.template-entry', t.entry)
    templateIds.add(t.id)
  }
  validateExtensions(m)
  for (const t of m.contributions.tools) {
    exactKeys(t, ['componentId', 'name', 'description', 'readOnly', 'inputSchema', 'entry'], 'tool')
    if (!['tool', 'mcp_server'].includes(kinds.get(t.componentId))) fail('manifest.contribution-owner', `tool ${t.name}`)
    if (!/^[a-z][a-z0-9_]{0,63}$/.test(t.name) || typeof t.readOnly !== 'boolean') fail('manifest.tool', t.name)
    if (!m.files.some(f => f.path === t.entry)) fail('manifest.tool-entry', t.entry)
  }
  for (const v of m.contributions.views) {
    exactKeys(v, ['componentId', 'slot', 'title', 'entry'], 'view')
    if (kinds.get(v.componentId) !== 'app') fail('manifest.contribution-owner', `view ${v.title}`)
    if (!VIEW_SLOTS.includes(v.slot)) fail('manifest.view-slot', v.slot)
    if (!m.files.some(f => f.path === v.entry)) fail('manifest.view-entry', v.entry)
  }
  let last = ''
  for (const f of m.files) {
    exactKeys(f, ['path', 'bytes', 'sha256'], 'file')
    if (!PATH.test(f.path) || f.path === 'manifest.json' || f.path <= last) fail('manifest.files', `invalid or unsorted ${f.path}`)
    if (!Number.isSafeInteger(f.bytes) || f.bytes < 0 || !SHA.test(f.sha256)) fail('manifest.files', f.path)
    last = f.path
  }
  return m
}
