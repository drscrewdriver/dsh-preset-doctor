/**
 * R-STRUCT：预设声明行的结构合规检查（全部 report 级，不自动猜意图）。
 * 断言口径：缺 id / 缺 config / 缺 config.id / 缺 config.plugins / plugins 非列表
 * 各自必须报一条，合法行必须零 finding —— 把 checkStruct 回退成空数组即红。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { YAMLMap, YAMLSeq, Scalar } from 'yaml'
import { isPresetRow, isLegalTopEntry, checkStruct } from '../src/rules/struct.js'

function topEntry(keys) {
  const m = new YAMLMap()
  for (const k of keys) m.items.push({ key: new Scalar(k), value: new YAMLSeq() })
  return m
}

function row(overrides = {}) {
  return {
    file: 'cordis.patch.yml',
    line: 7,
    id: 'preset-a',
    presetId: 'a',
    configNode: {},
    pluginsNode: new YAMLSeq(),
    ...overrides,
  }
}

test('STRUCT/1 预设行名：dsh-agent-preset 带不带 scope 都算', () => {
  assert.equal(isPresetRow('@deepseek-ai/dsh-agent-preset'), true)
  assert.equal(isPresetRow('dsh-agent-preset'), true)
  assert.equal(isPresetRow('@deepseek-ai/dsh-persona'), false)
  assert.equal(isPresetRow(undefined), false)
})

test('STRUCT/2 顶层条目含已知操作键即合法，无任何已知键才报', () => {
  assert.equal(isLegalTopEntry(topEntry(['insert'])), true)
  assert.equal(isLegalTopEntry(topEntry(['id', 'name'])), true)
  assert.equal(isLegalTopEntry(topEntry(['bogus'])), false)
  assert.equal(isLegalTopEntry(null), false)
})

test('STRUCT/3 缺 id 且缺 config → 两条 report', () => {
  const findings = checkStruct(row({ id: '', presetId: '', configNode: null, pluginsNode: null }))
  assert.equal(findings.length, 2)
  assert.ok(findings.every((f) => f.rule === 'R-STRUCT' && f.level === 'report'))
  assert.match(findings[0].reason, /缺少 id/)
  assert.match(findings[1].reason, /缺少 config（/)
})

test('STRUCT/4 有 config 但缺 config.id 与 config.plugins → 两条', () => {
  const findings = checkStruct(row({ presetId: '', pluginsNode: null }))
  assert.equal(findings.length, 2)
  assert.match(findings[0].reason, /缺少 config.id/)
  assert.match(findings[1].reason, /缺少 config.plugins/)
})

test('STRUCT/5 config.plugins 不是列表 → 一条', () => {
  const findings = checkStruct(row({ pluginsNode: {} }))
  assert.equal(findings.length, 1)
  assert.match(findings[0].reason, /不是列表/)
})

test('STRUCT/6 合法预设行 → 零 finding', () => {
  assert.deepEqual(checkStruct(row()), [])
})
