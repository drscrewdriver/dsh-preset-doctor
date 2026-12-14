/**
 * 旧格式预设迁移（.agent-presets/<id>/ → cordis.patch.yml 的 - insert: 条目）。
 * 断言口径：包/行 id 改名、本地路径 file://、缩进重排、insert 尾定位、
 * 预设条目组装（R1–R4 口径）以及迁移落盘与幂等 —— 回退任一实现即红。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  applyRenamesToComposition,
  reindentComposition,
  rewriteLocalPaths,
  applyL2ToComposition,
  buildPresetItem,
  findInsertListTail,
  migrateLegacyDirs,
} from '../src/fix/migrate-legacy.js'

function tmpHome(t, prefix = 'dshpm-migrate-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('MIGRATE/1 缩进重排：去掉文档头 ---，非空行统一 10 空格缩进，尾部空行丢弃', () => {
  const lines = reindentComposition(['---', '- id: persona', '  name: dsh-persona', '', ''].join('\n'))
  assert.deepEqual(lines, ['          - id: persona', '            name: dsh-persona'])
})

test('MIGRATE/2 包名/行 id 改名保形（单引号、双引号都不改写引号风格）', () => {
  const tables = { packageRenames: new Map([['@deepseek-ai/dsh-old', { to: '@deepseek-ai/dsh-new' }]]) }
  const single = ["      name: '@deepseek-ai/dsh-old'", '      id: old'].join('\n')
  assert.equal(
    applyRenamesToComposition(single, tables),
    ["      name: '@deepseek-ai/dsh-new'", '      id: new'].join('\n'),
  )
  const double = '      name: "@deepseek-ai/dsh-old"'
  assert.equal(applyRenamesToComposition(double, tables), '      name: "@deepseek-ai/dsh-new"')
  // 表为空 → 原文一字不动
  assert.equal(applyRenamesToComposition(single, {}), single)
})

test('MIGRATE/3 相对本地路径改写为绝对 file:// URL（相对预设目录解析）', () => {
  const expected = pathToFileURL(path.resolve('/base', './plugins/x.js')).href
  // 引号风格保真：原文没有引号就不加引号，原来用哪种引号都保持哪种
  assert.equal(rewriteLocalPaths('      name: ./plugins/x.js', '/base'), '      name: ' + expected)
  assert.equal(rewriteLocalPaths("      name: './plugins/x.js'", '/base'), "      name: '" + expected + "'")
  assert.equal(rewriteLocalPaths('      name: "./plugins/x.js"', '/base'), '      name: "' + expected + '"')
})

test('MIGRATE/4 findInsertListTail 只认第一个 - insert: 的最后一个内容行', () => {
  const text = ['- insert:', '    - id: preset-a', '      name: x', '- insert:', '    - id: preset-b'].join('\n')
  assert.equal(findInsertListTail(text), 2)
  assert.equal(findInsertListTail('name: nothing-here'), -1)
})

test('MIGRATE/5 applyL2ToComposition 一次施加键改名与本地路径改写', () => {
  const tables = { configKeyRenames: [{ package: 'dsh-persona', from: ['prompt'], to: ['prefix'] }] }
  const text = ['- id: persona', '  name: dsh-persona', '  config:', '    prompt: hi', '- id: local', '  name: ./plugins/p.js'].join('\n')
  const out = applyL2ToComposition(text, '/base', tables)
  assert.ok(!out.includes('prompt: hi'))
  assert.match(out, /prefix: hi/)
  assert.ok(!out.includes('./plugins/p.js'))
  assert.ok(out.includes('file://'))
})

test('MIGRATE/6 buildPresetItem 组装 R1–R3 口径的插入条目', () => {
  const lines = buildPresetItem({ id: 'work', dir: '/base' }, { name: 'Work', order: 2 }, '- id: persona\n  name: ./plugins/p.js')
  assert.equal(lines[0], '    - id: preset-work')
  assert.equal(lines[1], "      name: '@deepseek-ai/dsh-agent-preset'")
  assert.equal(lines[2], '      config:')
  assert.equal(lines[3], '        id: work')
  assert.ok(lines.includes('        name: Work'))
  assert.ok(lines.includes('        order: 2'))
  assert.ok(lines.includes('        plugins:'))
  assert.ok(!lines.some((l) => l.includes('description:')), 'preset.yml 未给 description 时不补空值')
  const plugins = lines.slice(lines.indexOf('        plugins:') + 1)
  assert.ok(plugins.every((l) => l.startsWith('          ')), '插件行 10 空格缩进')
  assert.ok(plugins.some((l) => l.includes('file://')), '本地路径在迁移时就改写为 file://')
})

test('MIGRATE/7 migrateLegacyDirs 落盘 - insert: 条目，并按同 id 幂等跳过', (t) => {
  const home = tmpHome(t)
  const compositionFile = path.join(home, 'agent.cordis.yml')
  fs.writeFileSync(compositionFile, '- id: persona\n  name: dsh-persona\n', 'utf8')
  const finding = {
    rule: 'R-LEGACY-CONFLICT',
    data: { legacy: { id: 'mine', dir: home, compositionFile }, metadata: { name: 'Mine', order: 3 } },
  }
  const results = migrateLegacyDirs([finding], { home })
  assert.deepEqual(results.map((r) => r.status), ['written'])
  const target = path.join(home, 'cordis.patch.yml')
  assert.ok(fs.existsSync(target))
  const text = fs.readFileSync(target, 'utf8')
  assert.match(text, /^- insert:$/m)
  assert.match(text, /^ {4}- id: preset-mine$/m)
  assert.match(text, /^ {6}name: '@deepseek-ai\/dsh-agent-preset'$/m)
  assert.match(text, /^ {8}id: mine$/m)
  assert.match(text, /^ {8}order: 3$/m)
  assert.match(text, /^ {10}- id: persona$/m)

  const again = migrateLegacyDirs([finding], { home })
  assert.deepEqual(again.map((r) => r.status), ['skipped'])
  assert.equal(fs.readFileSync(target, 'utf8'), text, '幂等：第二次不改一个字节')
})

test('MIGRATE/8 dryRun 只报 would-write，不写盘', (t) => {
  const home = tmpHome(t)
  const compositionFile = path.join(home, 'agent.cordis.yml')
  fs.writeFileSync(compositionFile, '- id: persona\n', 'utf8')
  const finding = { rule: 'R-LEGACY-CONFLICT', data: { legacy: { id: 'dry', dir: home, compositionFile }, metadata: {} } }
  const results = migrateLegacyDirs([finding], { home, dryRun: true })
  assert.deepEqual(results.map((r) => r.status), ['would-write'])
  assert.equal(fs.existsSync(path.join(home, 'cordis.patch.yml')), false)
})

test('MIGRATE/9 composition 为空 → error，不落盘', (t) => {
  const home = tmpHome(t)
  const compositionFile = path.join(home, 'agent.cordis.yml')
  fs.writeFileSync(compositionFile, '   \n', 'utf8')
  const finding = { rule: 'R-LEGACY-CONFLICT', data: { legacy: { id: 'empty', dir: home, compositionFile }, metadata: {} } }
  const results = migrateLegacyDirs([finding], { home })
  assert.deepEqual(results.map((r) => r.status), ['error'])
  assert.equal(fs.existsSync(path.join(home, 'cordis.patch.yml')), false)
})
