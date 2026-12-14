/**
 * R-INJECT-*：预设「注入/*.md」目录的格式与接线校验（规则模块级单测）。
 * 断言口径：投递器沉默吞掉的每一种坏文件（BOM/无 frontmatter/坏 role/坏 order/
 * 坏 enabled/空正文/宿主不插值的变量）都必须具名报出，且目录级冲突（重名、同段位）
 * 与「目录存在但没接线」也必须报 —— 回退任一分支即红。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  INJECT_DIR_NAME,
  isInjectorRow,
  resolveInjectionDir,
  inspectInjectionFile,
  inspectInjectionDir,
  checkInjectorRows,
  collectPresetPromptDirs,
  checkUnwiredPromptDirs,
} from '../src/rules/prompt-injection.js'

function tmpDir(t, prefix = 'dshpm-inject-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

function writeMd(dir, name, text, { bom = false } = {}) {
  const file = path.join(dir, name)
  fs.writeFileSync(file, (bom ? '\uFEFF' : '') + text, 'utf8')
  return file
}

const GOOD = [
  '---',
  'name: 人设',
  'role: user',
  'order: 20',
  'enabled: true',
  '---',
  'You are a coding agent.',
  '',
].join('\n')

function codesOf(problems) {
  return problems.map((p) => p.code)
}

test('INJECT/1 目录名固定，投递器行名只认 dsh-preset-studio/inject', () => {
  assert.equal(INJECT_DIR_NAME, '注入')
  assert.equal(isInjectorRow('dsh-preset-studio/inject'), true)
  assert.equal(isInjectorRow('@acme/dsh-preset-studio/inject'), true)
  assert.equal(isInjectorRow('dsh-preset-studio'), false)
  assert.equal(isInjectorRow(undefined), false)
})

test('INJECT/2 resolveInjectionDir 复现投递器的 path.resolve 口径', () => {
  const abs = resolveInjectionDir(path.join(os.tmpdir(), 'prompts'))
  assert.deepEqual(abs.notes, [])
  const rel = resolveInjectionDir('sub/注入', '/base')
  assert.deepEqual(rel.notes, ['relative'])
  assert.equal(rel.resolved, path.resolve('/base', 'sub/注入'))
  assert.ok(resolveInjectionDir('~/prompts').notes.includes('tilde'))
  assert.ok(resolveInjectionDir('%USERPROFILE%/prompts').notes.includes('env'))
})

test('INJECT/3 合法文件：字段逐项读对，零 problem', (t) => {
  const dir = tmpDir(t)
  const { entry, problems } = inspectInjectionFile(writeMd(dir, '10-persona.md', GOOD))
  assert.deepEqual(problems, [])
  assert.equal(entry.name, '人设')
  assert.equal(entry.role, 'user')
  assert.equal(entry.order, 20)
  assert.equal(entry.enabled, true)
  assert.deepEqual(entry.vars, [])
  assert.ok(entry.chars > 0)
  assert.deepEqual(entry.issues, [])
})

test('INJECT/4 BOM 顶掉 ^--- → R-INJECT-BOM(auto),其余字段仍可读', (t) => {
  const dir = tmpDir(t)
  const { entry, problems } = inspectInjectionFile(writeMd(dir, 'bom.md', GOOD, { bom: true }))
  const bom = problems.find((p) => p.code === 'R-INJECT-BOM')
  assert.ok(bom, '必须报 BOM')
  assert.equal(bom.level, 'auto')
  assert.equal(entry.name, '人设')
})

test('INJECT/5 缺 frontmatter → R-INJECT-FORMAT，记进 issues', (t) => {
  const dir = tmpDir(t)
  const { entry, problems } = inspectInjectionFile(writeMd(dir, 'plain.md', 'just text'))
  assert.equal(problems.length, 1)
  assert.equal(problems[0].code, 'R-INJECT-FORMAT')
  assert.match(problems[0].reason, /缺少 frontmatter/)
  assert.deepEqual(entry.issues, ['R-INJECT-FORMAT'])
})

test('INJECT/6 未闭合 frontmatter 与「缺 frontmatter」分开报', (t) => {
  const dir = tmpDir(t)
  const { problems } = inspectInjectionFile(writeMd(dir, 'unclosed.md', '---\nname: x\n'))
  assert.equal(problems.length, 1)
  assert.match(problems[0].reason, /未闭合/)
})

test('INJECT/7 坏 role/order/enabled 各自报 R-INJECT-FIELD，并落到投递器默认值', (t) => {
  const dir = tmpDir(t)
  const badRole = inspectInjectionFile(writeMd(dir, 'role.md', GOOD.replace('role: user', 'role: systemX')))
  assert.ok(codesOf(badRole.problems).includes('R-INJECT-FIELD'))
  assert.equal(badRole.entry.role, 'system', '坏 role 静默降级为 system')

  const badOrder = inspectInjectionFile(writeMd(dir, 'order.md', GOOD.replace('order: 20', 'order: soon')))
  assert.ok(codesOf(badOrder.problems).includes('R-INJECT-FIELD'))
  assert.equal(badOrder.entry.order, 0, '非数字 order 归零')

  const badEnabled = inspectInjectionFile(writeMd(dir, 'enabled.md', GOOD.replace('enabled: true', 'enabled: maybe')))
  assert.ok(codesOf(badEnabled.problems).includes('R-INJECT-FIELD'))
  assert.equal(badEnabled.entry.enabled, true, '拼错的 enabled 按启用处理')
})

test('INJECT/8 空正文 → R-INJECT-EMPTY', (t) => {
  const dir = tmpDir(t)
  const { problems } = inspectInjectionFile(writeMd(dir, 'empty.md', ['---', 'name: 空', 'role: system', '---', ''].join('\n')))
  assert.deepEqual(codesOf(problems), ['R-INJECT-EMPTY'])
})

test('INJECT/9 正文里的 {{model}} 不会被插值 → R-INJECT-VAR', (t) => {
  const dir = tmpDir(t)
  const { entry, problems } = inspectInjectionFile(writeMd(dir, 'var.md', GOOD.replace('You are a coding agent.', 'shell is {{model}}')))
  assert.deepEqual(codesOf(problems), ['R-INJECT-VAR'])
  assert.deepEqual(entry.vars, ['model'])
})

test('INJECT/10 目录级冲突：重名与同段位各报一条（每条文件都要被点名）', (t) => {
  const dir = tmpDir(t)
  writeMd(dir, 'a.md', ['---', 'name: same', 'role: system', 'order: 10', '---', 'A'].join('\n'))
  writeMd(dir, 'b.md', ['---', 'name: same', 'role: system', 'order: 10', '---', 'B'].join('\n'))
  const { entries, problems } = inspectInjectionDir(dir)
  assert.equal(entries.length, 2)
  assert.equal(codesOf(problems).filter((c) => c === 'R-INJECT-DUP').length, 2)
  assert.equal(codesOf(problems).filter((c) => c === 'R-INJECT-ORDER').length, 2)
})

test('INJECT/11 投递器行缺 config.dir → R-INJECT-DIR（提示词全部不投递）', () => {
  const src = {
    file: 'cordis.patch.yml',
    rows: [{ id: 'studio-inject', name: 'dsh-preset-studio/inject', line: 4, configNode: { get: () => undefined } }],
    presetRows: [],
  }
  const { findings } = checkInjectorRows(src)
  assert.equal(findings.length, 1)
  assert.equal(findings[0].rule, 'R-INJECT-DIR')
  assert.match(findings[0].reason, /缺 config.dir/)
})

test('INJECT/12 投递器行指向真实注入目录 → 零 finding，清单可展示', (t) => {
  const dir = tmpDir(t)
  writeMd(dir, '10-agent.md', GOOD)
  const row = {
    id: 'studio-inject',
    name: 'dsh-preset-studio/inject',
    line: 4,
    configNode: { get: (k) => (k === 'dir' ? dir : undefined) },
  }
  const { findings, inventories } = checkInjectorRows({ file: 'cordis.patch.yml', rows: [row], presetRows: [] })
  assert.deepEqual(findings, [])
  assert.equal(inventories.length, 1)
  assert.equal(inventories[0].entries.length, 1)
  assert.equal(inventories[0].entries[0].role, 'user')
})

test('INJECT/13 预设目录里的注入没接线 → R-INJECT-UNWIRED；接线后消失', (t) => {
  const home = tmpDir(t, 'dshpm-inject-home-')
  const presetDir = path.join(home, 'presets', 'p1', INJECT_DIR_NAME)
  fs.mkdirSync(presetDir, { recursive: true })
  writeMd(presetDir, '10-a.md', GOOD)

  const found = collectPresetPromptDirs(home)
  assert.equal(found.length, 1)
  assert.equal(found[0].id, 'p1')
  assert.equal(found[0].dir, presetDir)

  const unwired = checkUnwiredPromptDirs(home, [])
  assert.equal(unwired.findings.length, 1)
  assert.equal(unwired.findings[0].rule, 'R-INJECT-UNWIRED')
  assert.match(unwired.findings[0].reason, /没有任何 dsh-preset-studio\/inject 行/)

  const wired = checkUnwiredPromptDirs(home, [presetDir])
  assert.deepEqual(wired.findings, [])
})
