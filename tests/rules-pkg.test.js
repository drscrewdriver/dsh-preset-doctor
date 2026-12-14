/**
 * R-PKG-RENAMED / R-PKG-MISSING / R-LOCAL-PATH：包引用检查（门禁相对运行实例）。
 * 断言口径：旧名死+新名活 → auto 修；双名死 → 报告；旧名活 → 不误伤；
 * cordis: 虚拟行、本地路径（目录分支合法时）不产生 finding。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkPackage } from '../src/rules/pkg.js'
import { makeDshResolve } from './_stub-resolve.js'

const OLD = '@deepseek-ai/dsh-old-tool'
const NEW = '@deepseek-ai/dsh-new-tool'

const TABLES = {
  packageRenames: new Map([[OLD, { to: NEW, renameRowId: true, brokenIn: '0.2.0' }]]),
}

function row(name, overrides = {}) {
  return { file: 'cordis.patch.yml', line: 9, nameLine: 10, id: 'old-tool', name, ...overrides }
}

test('PKG/1 旧名已死、新名存在 → R-PKG-RENAMED（auto，带行 id 同步标记）', () => {
  const deps = { resolvePkg: makeDshResolve({ dead: [OLD] }) }
  const findings = checkPackage(row(OLD), TABLES, deps)
  assert.equal(findings.length, 1)
  assert.equal(findings[0].rule, 'R-PKG-RENAMED')
  assert.equal(findings[0].level, 'auto')
  assert.equal(findings[0].line, 10)
  assert.equal(findings[0].data.to, NEW)
  assert.equal(findings[0].data.renameRowId, true)
  assert.equal(findings[0].data.fromRowId, 'old-tool')
  assert.equal(findings[0].data.toRowId, 'new-tool')
})

test('PKG/2 旧名与新名都不可解析 → R-PKG-MISSING 报告（不猜）', () => {
  const deps = { resolvePkg: makeDshResolve({ dead: [OLD, NEW] }) }
  const findings = checkPackage(row(OLD), TABLES, deps)
  assert.equal(findings.length, 1)
  assert.equal(findings[0].rule, 'R-PKG-MISSING')
  assert.equal(findings[0].level, 'report')
  assert.equal(findings[0].data.renameCandidate, NEW)
})

test('PKG/3 旧名在当前安装仍活着 → 零 finding（老安装不误伤）', () => {
  const deps = { resolvePkg: makeDshResolve({ dead: [NEW] }) }
  assert.deepEqual(checkPackage(row(OLD), TABLES, deps), [])
})

test('PKG/4 过渡期双名共存 → 零 finding', () => {
  const deps = { resolvePkg: makeDshResolve({}) }
  assert.deepEqual(checkPackage(row(OLD), TABLES, deps), [])
})

test('PKG/5 无迁移条目的不可解析包 → R-PKG-MISSING', () => {
  const deps = { resolvePkg: makeDshResolve({ dead: ['@someone/dsh-gone'] }) }
  const findings = checkPackage(row('@someone/dsh-gone'), TABLES, deps)
  assert.equal(findings.length, 1)
  assert.equal(findings[0].rule, 'R-PKG-MISSING')
  assert.match(findings[0].reason, /均不可解析/)
})

test('PKG/6 cordis: 虚拟行与空 name 一律不报', () => {
  const deps = { resolvePkg: makeDshResolve({ dead: ['cordis:group'] }) }
  assert.deepEqual(checkPackage(row('cordis:group'), TABLES, deps), [])
  assert.deepEqual(checkPackage(row(''), TABLES, deps), [])
})

test('PKG/7 相对本地路径 → R-LOCAL-PATH；目录分支（localPathsLegal）不报', () => {
  const deps = { resolvePkg: makeDshResolve({}), localPathsLegal: false }
  const findings = checkPackage(row('./plugins/local.js'), TABLES, deps)
  assert.equal(findings.length, 1)
  assert.equal(findings[0].rule, 'R-LOCAL-PATH')
  assert.equal(findings[0].level, 'auto')
  assert.deepEqual(checkPackage(row('./plugins/local.js'), TABLES, { resolvePkg: makeDshResolve({}), localPathsLegal: true }), [])
})
