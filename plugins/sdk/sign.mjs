import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from 'node:crypto'

// 规范 JSON：对象键递归排序、无空白；签名与摘要均基于这一字节序列。
export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`
  }
  if (typeof value === 'number' && !Number.isSafeInteger(value)) throw new Error('canonical.number')
  return JSON.stringify(value)
}

export const sha256 = data => `sha256:${createHash('sha256').update(data).digest('hex')}`

const SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex')

export function publicKeyId(publicKey) {
  const key = publicKey?.type === 'public' ? publicKey : createPublicKey(publicKey)
  const der = key.export({ type: 'spki', format: 'der' })
  return `ed25519:${der.subarray(SPKI_PREFIX.length).toString('base64')}`
}

export function publicKeyFromId(id) {
  if (!/^ed25519:/.test(id)) throw new Error('sign.key-format')
  const raw = Buffer.from(id.slice(8), 'base64')
  if (raw.length !== 32) throw new Error('sign.key-length')
  return createPublicKey({ key: Buffer.concat([SPKI_PREFIX, raw]), format: 'der', type: 'spki' })
}

// 测试/示例用；真实作者私钥由作者在自身环境保管，绝不进入包、仓库或日志。
export function generateAuthorKey() {
  const { privateKey } = generateKeyPairSync('ed25519')
  return { privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }), keyId: publicKeyId(privateKey) }
}

// 仅测试夹具：由固定 32 字节种子派生确定性密钥，便于复现包字节；禁止用于真实发行。
export function testKeyFromSeed(seed) {
  if (!Buffer.isBuffer(seed) || seed.length !== 32) throw new Error('sign.seed-length')
  const der = Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed])
  const key = createPrivateKey({ key: der, format: 'der', type: 'pkcs8' })
  return { privateKeyPem: key.export({ type: 'pkcs8', format: 'pem' }), keyId: publicKeyId(key) }
}

// 发行声明：把包身份、版本、包体摘要与清单摘要绑在同一签名下。
export function releaseStatement({ manifest, archiveSha256, manifestSha256 }) {
  return { schema: 's17.release-statement/0-candidate', publisher: manifest.publisher.id,
    keyId: manifest.publisher.signingKey, packageId: manifest.package.packageId,
    version: manifest.package.version, archiveSha256, manifestSha256 }
}

export function signStatement(statement, privateKeyPem) {
  const key = createPrivateKey(privateKeyPem)
  if (publicKeyId(key) !== statement.keyId) throw new Error('sign.key-mismatch')
  return { statement, signature: sign(null, Buffer.from(canonicalJson(statement), 'utf8'), key).toString('base64') }
}

export function verifySignedStatement(envelope, trustedKeyId) {
  const { statement, signature } = envelope ?? {}
  if (!statement || typeof signature !== 'string') return { ok: false, code: 'signature.malformed' }
  if (statement.keyId !== trustedKeyId) return { ok: false, code: 'publisher.untrusted' }
  const ok = verify(null, Buffer.from(canonicalJson(statement), 'utf8'), publicKeyFromId(trustedKeyId), Buffer.from(signature, 'base64'))
  return ok ? { ok: true } : { ok: false, code: 'signature.invalid' }
}
