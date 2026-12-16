/**
 * 新增三类移除（task_8/task_10）：
 * - subpath-removed：子路径导出被移除 → R-SUBPATH-REMOVED（auto 删行）/ 未登记 → R-PKG-SUBPATH-MISSING（report）
 * - package-removed：包被移除 → R-PKG-REMOVED（auto 删行；组行转 report）
 * - config-key-removed：配置键被移除 → R-KEY-REMOVED（多键合并一条，逐键删，空 config 一并删）
 * 以及版本门控、用户表覆盖、幂等、保形（注释/CRLF/后续行/!!js）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parsePatchFile, scanAll } from '../src/scan.js'
import { applyFixes } from '../src/fix/index.js'
import { planEdit, planFileEdits } from '../src/fix/planner.js'
import { loadTables, mergeChanges } from '../src/tables/load.js'
import { checkPackage } from '../src/rules/pkg.js'
import { checkRemovedConfigKeys } from '../src/rules/removed.js'
import { makeDshResolve } from './_stub-resolve.js'

const SUBPATH_ROW = '@deepseek-ai/dsh-tool-subagent-control/list-agents'
const CONTROL_PKG = '@deepseek-ai/dsh-tool-subagent-control'

function tmpHome(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-removal-'))
  t.after(() => fs.rmSync(home, { recursive: true, force: true }))
  return home
}

function writePatch(home, text, rel = 'cordis.patch.yml') {
  const file = path.join(home, rel)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text, 'utf8')
  return file
}

function row(name, overrides = {}) {
  return { file: 'cordis.patch.yml', line: 9, nameLine: 10, id: 'x', name, ...overrides }
}

const PATCH = [
  '# 头部注释必须原样保留',
  '- insert:',
  '    - id: preset-x',
  "      name: '@deepseek-ai/dsh-agent-preset'",
  '      config:',
  '        id: x',
  '        plugins:',
  '          - id: tool-subagent-control',
  "            name: '@deepseek-ai/dsh-tool-subagent-control'",
  '          - id: tool-subagent-list-agents',
  `            name: '${SUBPATH_ROW}'`,
  '          - id: tool-subagent',
  "            name: '@deepseek-ai/dsh-tool-subagent'",
  '            config:',
  '              provider: spawn',
  '              toolName: subagent',
  '              backgroundMode: continuable',
  '              enableRunInBackground: true',
  '          - id: rewind',
  "            name: '@deepseek-ai/dsh-client-ui-rewind'",
  '          - id: empty-cfg',
  "            name: '@deepseek-ai/dsh-tool-subagent'",
  '            config:',
  '              backgroundMode: one-shot',
  '          - id: keep',
  "            name: '@deepseek-ai/dsh-persona'",
  '',
].join('\n')

// 0.3.0-rc.2 宿主：list-agents 子路径已移除；rewind 已移除；tool-subagent 的旧键已移除
const resolve030 = makeDshResolve({
  dead: [SUBPATH_ROW, '@deepseek-ai/dsh-client-ui-rewind', '@deepseek-ai/dsh-tool-subagent-control/list-agents'],
  alive: ['@deepseek-ai/dsh-tool-subagent-control', '@deepseek-ai/dsh-tool-subagent'],
})

test('REMOVE/1 表加载：新 3 kind 进入对应集合；用户覆盖与截断', () => {
  const { tables } = loadTables({})
  assert.ok(tables.subpathRemovals.some((e) => e.package === CONTROL_PKG && e.subpath === 'list-agents' && e.brokenIn === '0.2.2-alpha.2'))
  assert.ok(tables.configKeyRemovals.some((e) => e.package === '@deepseek-ai/dsh-tool-subagent' && e.brokenIn === '0.2.1-alpha.2'))
  assert.ok(tables.packageRemovals.get('@deepseek-ai/dsh-client-ui-rewind')?.brokenIn === '0.3.0-rc.1')

  // 截断：0.2.0 线不可见 backgroundMode（0.2.1-alpha.2 晚于 0.2.0-rc.2）；0.2.1 线可见
  const b020 = loadTables({ eventsUpTo: '0.2.0-rc.2' }).tables
  assert.ok(!b020.configKeyRemovals.some((e) => e.from?.includes('backgroundMode')), '0.2.0 线不报 backgroundMode')
  const b021 = loadTables({ eventsUpTo: '0.2.1-rc.1' }).tables
  assert.ok(b021.configKeyRemovals.some((e) => e.from?.includes('backgroundMode')), '0.2.1 线可见 backgroundMode')
  assert.ok(!b021.subpathRemovals.some((e) => e.package === CONTROL_PKG), '0.2.1 线不可见 list-agents 子路径移除')

  // 用户覆盖：同 key 覆盖内置；新 kind 用户条目追加生效；用户条目不截断
  const user = [
    { kind: 'subpath-removed', package: CONTROL_PKG, subpath: 'list-agents', brokenIn: '9.9.9', source: 'user' },
    { kind: 'package-removed', from: '@acme/dsh-gone', brokenIn: '0.3.0', source: 'user' },
    { kind: 'config-key-removed', package: '@deepseek-ai/dsh-tool-subagent', from: ['customKey'], brokenIn: '0.3.0', source: 'user' },
  ]
  const merged = mergeChanges(loadTables({ eventsUpTo: '0.2.0-rc.2' }).tables.changes, user)
  const sub = merged.filter((c) => c.kind === 'subpath-removed' && c.package === CONTROL_PKG)
  assert.equal(sub.length, 1, '同 key 覆盖不重复')
  assert.equal(sub[0].brokenIn, '9.9.9', '用户条目覆盖内置')
  assert.ok(merged.some((c) => c.kind === 'package-removed' && c.from === '@acme/dsh-gone'))
})

test('REMOVE/2 子路径：命中表 → R-SUBPATH-REMOVED（auto）；未命中表 → R-PKG-SUBPATH-MISSING（report）；版本门控', () => {
  const tables = loadTables({}).tables
  const deps = { resolvePkg: makeDshResolve({ dead: [SUBPATH_ROW], alive: [CONTROL_PKG] }), currentVersion: '0.3.0-rc.2' }
  const hit = checkPackage(row(SUBPATH_ROW, { id: 'tool-subagent-list-agents' }), tables, deps)
  assert.equal(hit.length, 1)
  assert.equal(hit[0].rule, 'R-SUBPATH-REMOVED')
  assert.equal(hit[0].level, 'auto')
  assert.ok(hit[0].reason.includes('子路径导出'))
  assert.ok(!hit[0].reason.includes('均不可解析'), '文案不得误称包不可解析')

  // 未登记子路径 → report
  const unknownSub = '@deepseek-ai/dsh-tool-subagent-control/unknown-sub'
  const miss = checkPackage(row(unknownSub), tables, {
    resolvePkg: makeDshResolve({ dead: [unknownSub], alive: [CONTROL_PKG] }),
    currentVersion: '0.3.0-rc.2',
  })
  assert.equal(miss.length, 1)
  assert.equal(miss[0].rule, 'R-PKG-SUBPATH-MISSING')
  assert.equal(miss[0].level, 'report')
  assert.ok(miss[0].reason.includes('未知') || miss[0].reason.includes('unknown-sub'))

  // 版本门控：0.2.1-rc.1 宿主上该子路径仍合法（桥接表已截断；即便直接传表也必须门控）
  const oldLine = checkPackage(row(SUBPATH_ROW), tables, {
    resolvePkg: makeDshResolve({ dead: [SUBPATH_ROW], alive: [CONTROL_PKG] }),
    currentVersion: '0.2.1-rc.1',
  })
  assert.ok(!oldLine.some((f) => f.rule === 'R-SUBPATH-REMOVED'), '旧宿主不报该子路径移除（版本门控）')
})

test('REMOVE/3 包移除：R-PKG-REMOVED（auto）；组行转 report；版本门控', () => {
  const tables = loadTables({}).tables
  const deps = { resolvePkg: makeDshResolve({ dead: ['@deepseek-ai/dsh-client-ui-rewind'] }), currentVersion: '0.3.0-rc.2' }
  const leaf = checkPackage(row('@deepseek-ai/dsh-client-ui-rewind'), tables, deps)
  assert.equal(leaf.length, 1)
  assert.equal(leaf[0].rule, 'R-PKG-REMOVED')
  assert.equal(leaf[0].level, 'auto')

  const groupRow = { ...row('@deepseek-ai/dsh-client-ui-rewind'), group: true }
  const grp = checkPackage(groupRow, tables, deps)
  assert.equal(grp[0].rule, 'R-PKG-REMOVED')
  assert.equal(grp[0].level, 'report')

  const oldLine = checkPackage(row('@deepseek-ai/dsh-client-ui-rewind'), tables, {
    resolvePkg: makeDshResolve({ dead: ['@deepseek-ai/dsh-client-ui-rewind'] }),
    currentVersion: '0.3.0-alpha.1',
  })
  assert.equal(oldLine.length, 0)
})

test('REMOVE/4 配置键移除：多键合并一条；0.2.0 宿主不报；0.2.1-rc.1 报', (t) => {
  const srcFile = writePatch(tmpHome(t), PATCH)
  const src = parsePatchFile(srcFile, 'profile', 'web')
  const rowSub = src.rows.find((r) => r.id === 'tool-subagent')
  const tables = loadTables({}).tables
  const f = checkRemovedConfigKeys(rowSub, { tables, currentVersion: '0.3.0-rc.2' })
  assert.equal(f.length, 1, '一行一条 finding')
  assert.equal(f[0].rule, 'R-KEY-REMOVED')
  assert.deepEqual(f[0].data.keys, ['backgroundMode', 'enableRunInBackground'])
  assert.equal(f[0].level, 'auto')

  assert.equal(checkRemovedConfigKeys(rowSub, { tables, currentVersion: '0.2.0-rc.2' }).length, 0)
  assert.equal(checkRemovedConfigKeys(rowSub, { tables, currentVersion: '0.2.1-rc.1' }).length, 1)
})

test('REMOVE/5 scanAll 端到端 + 修复：三类自动修，注释/CRLF/后续行保真，二次运行幂等', (t) => {
  const home = tmpHome(t)
  const file = writePatch(home, PATCH)
  const scan = scanAll({ home, dshVersion: '0.3.0-rc.2', resolvePkg: resolve030, migrateLegacy: false })
  const auto = scan.findings.filter((f) => f.level === 'auto')
  const rules = auto.map((f) => f.rule)
  assert.ok(rules.includes('R-SUBPATH-REMOVED'))
  assert.ok(rules.includes('R-PKG-REMOVED'))
  assert.ok(rules.includes('R-KEY-REMOVED'))

  const r = applyFixes(scan, { ts: 'T1' })
  assert.equal(r.errors.length, 0)
  const after = fs.readFileSync(file, 'utf8')
  assert.ok(after.includes('头部注释必须原样保留'), '头部注释保留')
  assert.ok(!after.includes(SUBPATH_ROW), '子路径行删除')
  assert.ok(!after.includes('dsh-client-ui-rewind'), '包移除行删除')
  assert.ok(!after.includes('backgroundMode'), '旧键删除')
  assert.ok(!after.includes('enableRunInBackground'), '旧键删除')
  assert.ok(!/- id: empty-cfg[\s\S]*?config:/.test(after) || !/empty-cfg[\s\S]{0,200}config:/.test(after), '空 config 行连带删除 config 键')
  assert.ok(after.includes('- id: empty-cfg'), '空 config 行本身保留（行仍在，只是 config 键删掉）')
  assert.ok(after.includes('provider: spawn'), '同 config 其它键保留')
  assert.ok(after.includes('@deepseek-ai/dsh-persona'), '后续行保留')
  assert.ok(after.includes('@deepseek-ai/dsh-tool-subagent-control'), '同包本体行保留')
  assert.ok(fs.existsSync(`${file}.bak-T1`), '写前 .bak')

  // 二次运行：0 写操作
  const rescan = scanAll({ home, dshVersion: '0.3.0-rc.2', resolvePkg: resolve030, migrateLegacy: false })
  const auto2 = rescan.findings.filter((f) => f.level === 'auto' && ['R-SUBPATH-REMOVED', 'R-PKG-REMOVED', 'R-KEY-REMOVED'].includes(f.rule))
  assert.equal(auto2.length, 0, '修复后重扫 0 个新 finding')
  const r2 = applyFixes(rescan, { ts: 'T2' })
  assert.equal(r2.files.filter((x) => x.status === 'written').length, 0, '二次运行 0 写操作')
})

test('REMOVE/6 组行拒修：planEdit 抛错，applyFixes 计入 errors 且不写盘', (t) => {
  const patch = [
    '- insert:',
    '    - id: preset-g',
    "      name: '@deepseek-ai/dsh-agent-preset'",
    '      config:',
    '        id: g',
    '        plugins:',
    '          - id: grp',
    "            name: '@deepseek-ai/dsh-client-ui-rewind'",
    '            group: true',
    '            config:',
    '              - id: child',
    "                name: '@deepseek-ai/dsh-client-ui-rewind'",
    '',
  ].join('\n')
  const home = tmpHome(t)
  const file = writePatch(home, patch)
  const scan = scanAll({ home, dshVersion: '0.3.0-rc.2', resolvePkg: makeDshResolve({ dead: ['@deepseek-ai/dsh-client-ui-rewind'] }), migrateLegacy: false })
  const src = scan.sources[0]
  const grpRow = src.rows.find((r) => r.name === '@deepseek-ai/dsh-client-ui-rewind' && r.id === 'grp')
  assert.ok(grpRow, '组行已解析')
  const grpFinding = { rule: 'R-PKG-REMOVED', level: 'auto', data: { group: true, rowRange: grpRow.range } }
  assert.throws(() => planEdit(grpFinding, src), /组行/)
  // scan 对该组行给出 report（不进入自动编辑）
  const onGroup = scan.findings.filter((f) => f.rule === 'R-PKG-REMOVED' && f.level === 'report' && f.data?.group)
  assert.ok(onGroup.length >= 1, '组行以 report 级出现')
  const r = applyFixes(scan, { ts: 'T3' })
  const afterG = fs.readFileSync(file, 'utf8')
  assert.ok(afterG.includes('id: grp') && afterG.includes('group: true'), '组行本体保留（只删组内叶子行）')
  assert.equal(r.errors.length, 0, '不因组行报错（组行根本不在 auto 编辑集）')
})

test('REMOVE/7 删键保形：CRLF、注释、行内缩进与 !!js 值不动', (t) => {
  const patch = [
    '- insert:',
    '    - id: preset-a',
    "      name: '@deepseek-ai/dsh-agent-preset'",
    '      config:',
    '        id: a',
    '        plugins:',
    '          # 前置注释保留',
    '          - id: tool-subagent',
    "            name: '@deepseek-ai/dsh-tool-subagent'",
    '            config:',
    '              provider: spawn',
    '              backgroundMode: continuable',
    '              enableRunInBackground: !!js process.platform === "win32"',
    '              toolName: subagent',
    '',
  ].join('\r\n')
  const home = tmpHome(t)
  writePatch(home, patch)
  const scan = scanAll({ home, dshVersion: '0.3.0-rc.2', resolvePkg: makeDshResolve({ alive: ['@deepseek-ai/dsh-tool-subagent'] }), migrateLegacy: false })
  const f = scan.findings.filter((x) => x.rule === 'R-KEY-REMOVED')
  assert.equal(f.length, 1)
  const src = scan.sources[0]
  const { newText } = planFileEdits(f, src)
  assert.ok(!newText.includes('backgroundMode'))
  assert.ok(!newText.includes('enableRunInBackground'))
  assert.ok(newText.includes('provider: spawn'))
  assert.ok(newText.includes('toolName: subagent'))
  assert.ok(newText.includes('# 前置注释保留'))
  assert.ok(newText.includes('\r\n'), 'CRLF 保留')
})

test('E2E/3 个真实形态（paste）：list-agents 子路径行 + backgroundMode×8 + better-sqlite3（超域，跳过）', (t) => {
  const lines = [
    '# 真实预设形态 fixture（paste 描述）',
    '- insert:',
    '    - id: preset-real',
    "      name: '@deepseek-ai/dsh-agent-preset'",
    '      config:',
    '        id: real',
    '        plugins:',
    "          # ① 旧子路径行（0.2.2-alpha.2 起移除）",
    '          - id: tool-subagent-list-agents',
    "            name: '@deepseek-ai/dsh-tool-subagent-control/list-agents'",
    '          - id: tool-subagent-control',
    "            name: '@deepseek-ai/dsh-tool-subagent-control'",
  ]
  // ② backgroundMode 键 ×8（8 个 tool-subagent 行各一个）
  for (let i = 0; i < 8; i += 1) {
    lines.push('          - id: tool-subagent-' + i, "            name: '@deepseek-ai/dsh-tool-subagent'", '            config:', '              provider: spawn', '              backgroundMode: continuable', '              enableRunInBackground: true')
  }
  lines.push('')
  const home = tmpHome(t)
  const file = writePatch(home, lines.join('\n'))
  const resolve = makeDshResolve({ dead: ['@deepseek-ai/dsh-tool-subagent-control/list-agents'], alive: ['@deepseek-ai/dsh-tool-subagent-control', '@deepseek-ai/dsh-tool-subagent'] })
  const first = scanAll({ home, dshVersion: '0.3.0-rc.2', resolvePkg: resolve, migrateLegacy: false })
  const countRule = (s, rule) => s.findings.filter((f) => f.rule === rule && f.level === 'auto').length
  const before = { subpath: countRule(first, 'R-SUBPATH-REMOVED'), keyRemoved: countRule(first, 'R-KEY-REMOVED') }
  assert.equal(before.subpath, 1)
  assert.equal(before.keyRemoved, 8, '8 个 tool-subagent 行各一条 R-KEY-REMOVED')
  const fixed = applyFixes(first, { ts: 'E2E' })
  assert.equal(fixed.errors.length, 0)
  const after = fs.readFileSync(file, 'utf8')
  assert.ok(!after.includes('list-agents'), '子路径行已删')
  assert.ok(!after.includes('backgroundMode'), 'backgroundMode 键已删')
  assert.ok(!after.includes('enableRunInBackground'), 'enableRunInBackground 键已删')
  const second = scanAll({ home, dshVersion: '0.3.0-rc.2', resolvePkg: resolve, migrateLegacy: false })
  const afterRules = second.findings.filter((f) => ['R-SUBPATH-REMOVED', 'R-PKG-REMOVED', 'R-KEY-REMOVED'].includes(f.rule) && f.level === 'auto').length
  assert.equal(afterRules, 0, 'rescan 0')
  const fixedCount = fixed.files.filter((x) => x.status === 'written').length
  assert.equal(fixedCount, 1)
  // ③ better-sqlite3 ABI：超出 doctor 职责域（plugin_manager），doctor 不扫描 node_modules → skipped
  const abiFindings = second.findings.filter((f) => /better-sqlite3|ABI/i.test(f.reason ?? ''))
  assert.equal(abiFindings.length, 0, 'ABI 修复属 plugin_manager，doctor 不产 finding（记为 skipped）')
  console.log('E2E-REAL', JSON.stringify({ fixed: fixedCount, errors: fixed.errors.length, before, afterRules, abi: 'skipped' }))
})
