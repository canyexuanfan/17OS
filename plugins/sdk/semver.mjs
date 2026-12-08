// 最小 semver：只支持扩展点兼容范围需要的形式，未知写法失败关闭。
// 支持：精确 1.2.3、^1.2.3、~1.2.3、>=1.2.3、<2.0.0，以及空格分隔的组合（逻辑与）。
const CORE = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/

export function parseVersion(v) {
  const m = typeof v === 'string' && CORE.exec(v)
  if (!m) throw new Error(`semver.version: ${v}`)
  return { major: +m[1], minor: +m[2], patch: +m[3], pre: m[4] ?? null }
}

export function compareVersions(a, b) {
  const x = parseVersion(a), y = parseVersion(b)
  for (const k of ['major', 'minor', 'patch']) if (x[k] !== y[k]) return x[k] < y[k] ? -1 : 1
  if (x.pre === y.pre) return 0
  if (x.pre === null) return 1
  if (y.pre === null) return -1
  return x.pre < y.pre ? -1 : 1
}

const fmt = v => `${v.major}.${v.minor}.${v.patch}`

function comparators(range) {
  if (typeof range !== 'string' || !range.trim() || range.length > 64) throw new Error(`semver.range: ${range}`)
  const out = []
  for (const part of range.trim().split(/\s+/)) {
    const m = /^(\^|~|>=|<=|>|<|=)?(.+)$/.exec(part)
    const v = parseVersion(m[2])
    switch (m[1] ?? '=') {
      case '^': {
        const upper = v.major > 0 ? { major: v.major + 1, minor: 0, patch: 0 }
          : v.minor > 0 ? { major: 0, minor: v.minor + 1, patch: 0 } : { major: 0, minor: 0, patch: v.patch + 1 }
        out.push(['>=', m[2]], ['<', fmt(upper)])
        break
      }
      case '~': out.push(['>=', m[2]], ['<', fmt({ major: v.major, minor: v.minor + 1, patch: 0 })]); break
      default: out.push([m[1] ?? '=', m[2]])
    }
  }
  return out
}

export function validRange(range) { try { comparators(range); return true } catch { return false } }

export function satisfies(version, range) {
  const c = comparators(range)
  // 预发布版本只在范围显式写出同一预发布基线时才匹配，避免候选包误入稳定范围。
  const pv = parseVersion(version)
  if (pv.pre && !c.some(([, r]) => { const rv = parseVersion(r); return rv.pre && fmt(rv) === fmt(pv) })) return false
  return c.every(([op, r]) => {
    const d = compareVersions(version, r)
    return op === '=' ? d === 0 : op === '>=' ? d >= 0 : op === '>' ? d > 0 : op === '<=' ? d <= 0 : d < 0
  })
}
