/**
 * 修复规划器：finding → span 编辑。铁律是「编辑区间限于该行自身，区间外字节
 * 100% 不动」——本套件对此下断言（去掉对应 planX 分支即红）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { parsePatchDoc } from '../src/yaml-doc.js'
import { planEdit, planFileEdits } from '../src/fix/planner.js'

const HEAD = '# 注释在前，必须原样保留'
const TAIL = '      # 注释在后，必须原样保留'

function localRow(text) {
  const start = text.indexOf('      name:')
  const end = start + "      name: './plugins/a.js'".length
  return { start, end }
}

test('PLAN/1 R-LOCAL-PATH 只改 name span，行外注释与字节不动', () => {
  const text = [HEAD, '- insert:', '    - id: local-row', "      name: './plugins/a.js'", TAIL].join('\n')
  const { start, end } = localRow(text)
  const baseDir = '/base'
  const finding = { rule: 'R-LOCAL-PATH', data: { name: './plugins/a.js', baseDir, rowRange: [start, end] } }
  const edits = planEdit(finding, { text, rows: [] })
  assert.equal(edits.length, 1)
  const expected = pathToFileURL(path.resolve(baseDir, './plugins/a.js')).href
  assert.equal(edits[0].text, "      name: '" + expected + "'")

  const { newText } = planFileEdits([finding], { text, rows: [] })
  assert.ok(newText.includes(HEAD))
  assert.ok(newText.includes(TAIL))
  assert.ok(newText.includes(expected))
  assert.ok(!newText.includes("./plugins/a.js"))
})

test('PLAN/2 R-PKG-RENAMED 同时同步 name 与行 id（renameRowId）', () => {
  const text = ['- insert:', '    - id: old-tool', "      name: '@deepseek-ai/dsh-old-tool'"].join('\n')
  const start = text.indexOf('id: old-tool')
  const finding = {
    rule: 'R-PKG-RENAMED',
    data: {
      from: '@deepseek-ai/dsh-old-tool',
      to: '@deepseek-ai/dsh-new-tool',
      renameRowId: true,
      fromRowId: 'old-tool',
      toRowId: 'new-tool',
      rowId: 'old-tool',
      rowRange: [start, text.length],
    },
  }
  const edits = planEdit(finding, { text, rows: [] })
  assert.equal(edits[0].text, ['id: new-tool', "      name: '@deepseek-ai/dsh-new-tool'"].join('\n'))
})

test('PLAN/3 R-KEY-RENAMED 在行 span 内改键（config.prompt → config.prefix）', (t) => {
  const text = ['- id: persona', '  name: dsh-persona', '  config:', '    prompt: hi'].join('\n')
  const { doc, lineCounter } = parsePatchDoc(text)
  assert.equal(doc.errors.length, 0)
  const node = doc.contents.items[0]
  const row = {
    file: 'cordis.patch.yml',
    line: 1,
    id: 'persona',
    name: 'dsh-persona',
    range: node.range,
    node,
    configNode: node.get('config', true),
  }
  const src = { text, rows: [row], lineCounter }
  const finding = { rule: 'R-KEY-RENAMED', data: { rowRange: node.range, fromKey: 'prompt', to: ['prefix'] } }
  const { edits, newText } = planFileEdits([finding], src)
  assert.equal(edits.length, 1)
  assert.ok(!newText.includes('prompt: hi'))
  assert.match(newText, /prefix: hi/)
  assert.ok(!text.includes('prefix'))
  t.diagnostic('renamed: ' + newText.replace(/\n/g, ' | '))
})

test('PLAN/4 不支持的规则必须抛错转报告，绝不猜', () => {
  assert.throws(() => planEdit({ rule: 'R-STRUCT', data: {} }, { text: '', rows: [] }), /不支持自动修复/)
})
