/**
 * star 底面标契约（S 档 v3 页脚，参考 dsh-prime-memory 的 star-row-copy）。
 *
 * 本仓 client 半边是手维护的 lib/client.js（无 build/无源码目录），star 逻辑内联
 * 在该文件内，故这里锁**行为**而非生成副本：
 *  - 两行页脚：行1 = v<版本> · 短问句 · star · [我已支持]；行2 = issue；
 *  - 10 语文案按 documentElement.lang 前缀自选；
 *  - 只有点「我已支持」→ 写 dsh.star.preset-doctor.v3.supported=1 并收敛成中性链接；
 *  - star / issue 只跳转不收敛；
 *  - 旧键（v2.dismissed / dismissed）读到即清、不迁值。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'

const SOURCE = readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8')
const require_ = createRequire(import.meta.url)

/** 极简 DOM 桩：覆盖 star 逻辑用到的接口。 */
class El {
  constructor(tag) {
    this.tagName = tag
    this.children = []
    this.dataset = {}
    this.className = ''
    this.href = ''
    this.target = ''
    this.rel = ''
    this._text = ''
    this.listeners = {}
    this.parentNode = null
    this._id = ''
  }
  appendChild(n) { this.children.push(n); n.parentNode = this; return n }
  replaceChild(next, prev) {
    const i = this.children.indexOf(prev)
    if (i >= 0) this.children[i] = next
    next.parentNode = this
    prev.parentNode = null
    return prev
  }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn) }
  click() { for (const fn of this.listeners.click || []) fn() }
  set textContent(v) { this._text = String(v) }
  get textContent() { return this._text }
  set id(v) { this._id = v }
  get id() { return this._id }
  get firstChild() { return this.children[0] || null }
}

/** 深度收集满足断言的元素（两行结构下链接散落在 line1/line2）。 */
function allText(el, acc = []) {
  if (el._text) acc.push(el._text)
  for (const c of el.children) allText(c, acc)
  return acc
}
function findByClass(el, cls, acc = []) {
  if (el.className === cls) acc.push(el)
  for (const c of el.children) findByClass(c, cls, acc)
  return acc
}
function allLinks(el, acc = []) {
  if (el.tagName === 'a') acc.push(el)
  for (const c of el.children) allLinks(c, acc)
  return acc
}

/** 用指定 lang 与 localStorage 内容装载 client，调出设置卡组件并触发 star ref。 */
function mountFoot({ lang = 'zh-CN', store = new Map() } = {}) {
  const head = new El('head')
  const doc = {
    documentElement: { lang },
    head,
    createElement: (tag) => new El(tag),
    getElementById: (id) => head.children.find((n) => n.id === id) || null,
  }
  const localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, v),
    removeItem: (k) => store.delete(k),
  }
  const refs = []
  let useStateCalls = 0
  const react = {
    createElement: (type, props, ...children) => {
      if (props && typeof props.ref === 'function') refs.push(props.ref)
      return { type, props: props || {}, children }
    },
    useState: (init) => {
      const n = useStateCalls++
      // 首个 useState = state：给 ready 让卡片走完整渲染分支（否则 loading 提前 return）。
      let value = typeof init === 'function' ? init() : init
      if (n === 0) value = { status: 'ready', writable: true }
      if (n === 1) value = { scanProfiles: true, migrateLegacy: true, homeOverride: '' }
      return [value, () => {}]
    },
    useEffect: () => undefined,
    useCallback: (fn) => fn,
    useMemo: (fn) => fn(),
    useRef: (v) => ({ current: v }),
    Fragment: Symbol('Fragment'),
  }
  // 捕获 dsh-family.tab 注册的设置卡组件（= PresetManagerCard）。
  let card = null
  const slots = {
    register: (opts, component) => {
      // bundle 详情页稳定注册 () => react.createElement(PresetManagerCard)，
      // 调用它拿到的元素树里就含卡根与 star ref。
      if (opts.name === 'plugins.bundle.config') card = component
      return () => {}
    },
    inject: (slot, factory) => { factory(); return () => {} },
    entries: () => [],
    subscribe: () => () => {},
    getVersion: () => 0,
  }
  const ctx = { slots, inject: () => {}, effect: () => {}, get: () => undefined }
  let mod
  const win = { __ModuleLoader__: { load: ({ factory }) => { mod = factory(stubRequire) } } }
  const stubRequire = (s) => (s === 'react' ? react : require_(s))
  new Function('require', 'window', 'document', 'navigator', 'localStorage', SOURCE)(
    stubRequire, win, doc, { language: lang, languages: [lang] }, localStorage,
  )
  mod.apply(ctx)
  assert.ok(typeof card === 'function', '应捕获到卡片包装组件')
  const wrapper = card({}) // () => react.createElement(PresetManagerCard)
  assert.ok(wrapper && typeof wrapper.type === 'function', '包装组件应返回卡片元素')
  wrapper.type() // 真正执行 PresetManagerCard → 造树 → 收集 ref
  // 触发所有带 ref 的 span：只有 star 底面标那一个 span 带 ref。
  let foot = null
  let host = null
  for (const ref of refs) {
    const span = new El('span')
    ref(span)
    if (span.firstChild) { foot = span.firstChild; host = span }
  }
  return { foot, host, doc, store, head }
}

test('S 档 v3 页脚：两行含 版本/问句/star/我已支持 + issue 行', () => {
  const { foot } = mountFoot()
  assert.ok(foot, '必须渲染出页脚元素')
  assert.equal(foot.className, 'dsh-star-foot')
  const lines = findByClass(foot, 'dsh-star-foot-line')
  assert.equal(lines.length, 2, 'v3 应为两行页脚')
  const text = allText(foot).join(' ')
  assert.match(text, /v0\.9\.8/)
  assert.match(text, /觉得好用/)
  // 行1：版本 · 问句 · star · [我已支持]；行2：issue
  const support = findByClass(foot, 'dsh-star-support')
  assert.equal(support.length, 1, '应有一个「我已支持」文字按钮')
  const links = allLinks(foot)
  const star = links.find((a) => /GitHub|Star|star/i.test(a.href) && !/issues/.test(a.href))
  const issue = links.find((a) => /\/issues\/new$/.test(a.href))
  assert.ok(star, '行1 应有 star 跳转链接')
  assert.ok(issue, '行2 应有 issue 跳转链接')
  assert.equal(star.target, '_blank')
})

test('10 语：按 documentElement.lang 前缀选文案', () => {
  const cases = [
    ['en-US', 'Finding it useful?'],
    ['ja-JP', 'お役に立っていますか？'],
    ['fr-FR', 'Utile ?'],
    ['de-DE', 'Hilfreich?'],
    ['pt-BR', 'Achou útil?'],
    ['ru-RU', 'Полезно?'],
    ['xx-YY', 'Finding it useful?'], // 未命中回退 en
  ]
  for (const [lang, ask] of cases) {
    const { foot } = mountFoot({ lang })
    assert.ok(allText(foot).includes(ask), lang + ' 文案应为 ' + ask)
  }
})

test('点 star / issue 链接 → 只跳转，不写键不收敛', () => {
  const store = new Map()
  const { foot, host } = mountFoot({ store })
  const links = allLinks(foot)
  const star = links.find((a) => !/issues/.test(a.href))
  const issue = links.find((a) => /\/issues\/new$/.test(a.href))
  star.click()
  issue.click()
  assert.equal(store.has('dsh.star.preset-doctor.v3.supported'), false, '点链接不应写支持键')
  assert.equal(foot.className, 'dsh-star-foot', '点链接不应收敛')
  assert.equal(host.firstChild, foot)
})

test('点「我已支持」→ 写 v3.supported 键并收敛为中性链接', () => {
  const store = new Map()
  const { foot, host } = mountFoot({ store })
  const support = findByClass(foot, 'dsh-star-support')[0]
  assert.ok(support, '应存在「我已支持」按钮')
  support.click()
  assert.equal(store.get('dsh.star.preset-doctor.v3.supported'), '1')
  assert.equal(host.firstChild.className, 'dsh-star-foot-collapsed', '应收敛成 collapsed 盒')
  const neutral = findByClass(host.firstChild, 'dsh-star-row')[0]
  assert.ok(neutral, '收敛态应保留中性仓库链接')
  assert.equal(neutral.href, 'https://github.com/drscrewdriver/dsh-preset-doctor')
})

test('已支持 → 直接渲染 collapsed 盒，不再出现页脚话术', () => {
  const store = new Map([['dsh.star.preset-doctor.v3.supported', '1']])
  const { foot } = mountFoot({ store })
  assert.equal(foot.className, 'dsh-star-foot-collapsed')
  assert.equal(findByClass(foot, 'dsh-star-support').length, 0, '收敛态不再有支持按钮')
  const neutral = findByClass(foot, 'dsh-star-row')[0]
  assert.equal(neutral.textContent, 'drscrewdriver/dsh-preset-doctor')
})

test('旧 v2 / v1 键读到即清、不迁值', () => {
  const store = new Map([
    ['dsh.star.preset-doctor.v2.dismissed', '1'],
    ['dsh.star.preset-doctor.dismissed', '1'],
  ])
  const { foot } = mountFoot({ store })
  assert.equal(store.has('dsh.star.preset-doctor.v2.dismissed'), false, 'v2 旧键应被清除')
  assert.equal(store.has('dsh.star.preset-doctor.dismissed'), false, 'v1 旧键应被清除')
  assert.equal(store.has('dsh.star.preset-doctor.v3.supported'), false, '不迁值到 v3 键')
  assert.equal(foot.className, 'dsh-star-foot', '旧键是脏数据，不应据此收敛')
})
