/**
 * R-DUP-ID：重复声明检测（同一 patch 内行 id 重复 / home × profile 跨层 preset id 重复）。
 * 口径：两类重复都必须报、干净输入必须零 finding —— 把 checkDupIds 回退成空数组，本套件立刻红。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkDupIds } from '../src/rules/dup-id.js'

function presetRow(line, id, presetId, layer = 'home', file = 'cordis.patch.yml') {
  return { file, line, id, presetId, layer, isPresetRow: true }
}

test('DUP-ID/1 同一 patch 内行 id 重复 → 一条 report，挂在第二处', () => {
  const rows = [presetRow(3, 'preset-dup', 'a'), presetRow(9, 'preset-dup', 'b')]
  const findings = checkDupIds([{ file: 'cordis.patch.yml', rows }])
  assert.equal(findings.length, 1)
  assert.equal(findings[0].rule, 'R-DUP-ID')
  assert.equal(findings[0].level, 'report')
  assert.equal(findings[0].line, 9)
  assert.match(findings[0].reason, /出现 2 次/)
  assert.deepEqual(findings[0].data.locations, ['cordis.patch.yml:3', 'cordis.patch.yml:9'])
})

test('DUP-ID/2 行 id 各不相同、非预设行不计 → 零 finding', () => {
  const rows = [
    presetRow(3, 'preset-a', 'a'),
    presetRow(9, 'preset-b', 'b'),
    { file: 'cordis.patch.yml', line: 12, id: 'preset-a', presetId: '', layer: 'home' },
  ]
  assert.deepEqual(checkDupIds([{ file: 'cordis.patch.yml', rows }]), [])
})

test('DUP-ID/3 同一 preset id 在 home 与 profile 同时声明 → 一条跨层 report', () => {
  const home = { file: 'cordis.patch.yml', profile: '', rows: [presetRow(3, 'preset-x', 'x', 'home')] }
  const profile = {
    file: 'profiles/p1/cordis.patch.yml',
    profile: 'p1',
    rows: [presetRow(5, 'preset-x', 'x', 'profile', 'profiles/p1/cordis.patch.yml')],
  }
  const findings = checkDupIds([home, profile])
  assert.equal(findings.length, 1)
  assert.equal(findings[0].file, 'profiles/p1/cordis.patch.yml')
  assert.equal(findings[0].line, 5)
  assert.match(findings[0].reason, /在多个层级同时声明/)
})

test('DUP-ID/4 缺 presetId 的行不参与跨层比对', () => {
  const a = { file: 'cordis.patch.yml', rows: [presetRow(3, 'preset-a', '')] }
  const b = {
    file: 'profiles/p1/cordis.patch.yml',
    rows: [presetRow(3, 'preset-b', '', 'profile', 'profiles/p1/cordis.patch.yml')],
  }
  assert.deepEqual(checkDupIds([a, b]), [])
})
