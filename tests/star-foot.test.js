/**
 * star 底面标契约（S 档 v4 三动作描边胶囊）。
 *
 * 本仓 client 半边是手维护的 lib/client.js（无 build/无源码目录），v4 面板以
 * _tools/star-row/gens/inline.star-panel.js 的规范块内联进来（__StarPanel.mount），
 * 故这里锁**行为**而非生成副本：
 *  - 两行页脚：行1 = v<版本> · 短问句 · ⭐ star 胶囊 · [我已支持] 胶囊；行2 = 💬 issue 胶囊；
 *  - 三动作统一描边胶囊（.dsh-star-btn）：2 个 <a> + 1 个 <button>；
 *  - 10 语文案按 documentElement.lang 前缀自选；
 *  - 只有点「我已支持」→ 写 dsh.star.preset-doctor.v4.supported=1 并收敛成「仓库地址 + 💬 issue 胶囊」；
 *  - star / issue 只跳转不收敛；
 *  - 旧键（v3.supported / v2.dismissed / dismissed）加载即清、不迁值。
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
    this.attrs = {}
  }
  setAttribute(k, v) { this.attrs[k] = v }
  getAttribute(k) { return this.attrs[k] }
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
    createElementNS: (ns, tag) => new El(tag),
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

/** class 串按空格切分后匹配（v4 胶囊用 "dsh-star-btn dsh-star-support" 双类）。 */
function hasClass(el, cls) { return String(el.className || '').split(/\s+/).includes(cls) }
function byClass(root, cls, acc = []) {
  if (hasClass(root, cls)) acc.push(root)
  for (const c of root.children) byClass(c, cls, acc)
  return acc
}
function byTag(root, tag, acc = []) {
  if (root.tagName === tag) acc.push(root)
  for (const c of root.children) byTag(c, tag, acc)
  return acc
}
const V4_KEY = 'dsh.star.preset-doctor.v4.supported'
const OLD_KEYS = ['dsh.star.preset-doctor.v3.supported', 'dsh.star.preset-doctor.v2.dismissed', 'dsh.star.preset-doctor.dismissed']

test('S 档 v4 页脚：两行 + 三动作统一描边胶囊（2×a + 1×button）', () => {
  const { foot } = mountFoot()
  assert.ok(foot, '必须渲染出页脚元素')
  assert.equal(foot.className, 'dsh-star-foot')
  assert.equal(byClass(foot, 'dsh-star-foot-line').length, 2, 'v4 仍为两行页脚')
  const btns = byClass(foot, 'dsh-star-btn')
  assert.equal(btns.length, 3, '三动作应统一为描边胶囊 .dsh-star-btn')
  assert.equal(byTag({ children: btns }, 'a').length, 2, '其中两个是 <a>（star / issue）')
  const support = byClass(foot, 'dsh-star-support')
  assert.equal(support.length, 1, '应有一个「我已支持」胶囊')
  assert.equal(support[0].tagName, 'button', '「我已支持」是 <button>')
  assert.ok(hasClass(support[0], 'dsh-star-btn'), '「我已支持」也必须是描边胶囊')
  const text = allText(foot).join(' ')
  assert.match(text, /v\d+\.\d+\.\d+/, '行1 应带版本号')
  assert.match(text, /觉得好用/, '行1 应带短问句')
  const links = allLinks(foot)
  assert.ok(links.find((a) => a.href === 'https://github.com/drscrewdriver/dsh-preset-doctor'), '行1 应有 star 跳转')
  assert.ok(links.find((a) => /\/issues\/new$/.test(a.href)), '行2 应有 issue 跳转')
  for (const a of links) assert.equal(a.target, '_blank')
})

test('10 语：按 documentElement.lang 前缀选文案', () => {
  const cases = [
    ['en-US', 'Finding it useful?'],
    ['ja-JP', 'お役に立っていますか？'],
    ['fr-FR', 'Utile ?'],
    ['de-DE', 'Hilfreich?'],
    ['pt-BR', 'Achou útil?'],
    ['ru-RU', 'Полезно?'],
    ['xx-YY', 'Finding it useful?'],
  ]
  for (const [lang, ask] of cases) {
    const { foot } = mountFoot({ lang })
    assert.ok(allText(foot).includes(ask), lang + ' 文案应为 ' + ask)
  }
})

test('点 star / issue 胶囊 → 只跳转，不写键不收敛', () => {
  const store = new Map()
  const { foot, host } = mountFoot({ store })
  const links = allLinks(foot)
  links.find((a) => a.href === 'https://github.com/drscrewdriver/dsh-preset-doctor')
  for (const a of links) a.click()
  assert.equal(store.has(V4_KEY), false, '点链接不应写支持键')
  assert.equal(foot.className, 'dsh-star-foot', '点链接不应收敛')
  assert.equal(host.firstChild, foot)
})

test('点「我已支持」→ 写 v4.supported 并收敛为「仓库地址 + issue 胶囊」', () => {
  const store = new Map()
  const { foot, host } = mountFoot({ store })
  const support = byClass(foot, 'dsh-star-support')[0]
  assert.ok(support, '应存在「我已支持」按钮')
  support.click()
  assert.equal(store.get(V4_KEY), '1', '应收敛键写成 v4.supported')
  const collapsed = host.firstChild
  assert.equal(collapsed.className, 'dsh-star-foot-collapsed', '应收敛成 collapsed 盒')
  const neutral = byClass(collapsed, 'dsh-star-row')[0]
  assert.ok(neutral, '收敛态应保留中性仓库链接')
  assert.equal(neutral.href, 'https://github.com/drscrewdriver/dsh-preset-doctor')
  assert.equal(byClass(collapsed, 'dsh-star-btn').length, 1, '收敛态只留一个 issue 胶囊')
  assert.equal(byClass(collapsed, 'dsh-star-foot-line').length, 0, '收敛态不再有两行页脚')
})

test('加载即清 v3/v2/v1 旧键，不迁值（旧 v3.supported=1 不算已支持）', () => {
  const store = new Map(OLD_KEYS.map((k) => [k, '1']))
  const { foot } = mountFoot({ store })
  for (const k of OLD_KEYS) assert.equal(store.has(k), false, '旧键应被清掉: ' + k)
  assert.equal(store.has(V4_KEY), false, '加载不应替用户写 v4 键')
  assert.equal(foot.className, 'dsh-star-foot', '旧键不迁值 → 仍展开')
})

test('已支持态（v4.supported=1）直接给收敛态：仓库地址 + issue，无问句无确认钮', () => {
  const store = new Map([[V4_KEY, '1']])
  const { foot } = mountFoot({ store })
  assert.equal(foot.className, 'dsh-star-foot-collapsed')
  assert.equal(byClass(foot, 'dsh-star-support').length, 0, '收敛态不应有「我已支持」')
  assert.equal(byClass(foot, 'dsh-star-btn').length, 1, '收敛态只有一个 issue 胶囊')
  const links = allLinks(foot)
  assert.ok(links.find((a) => a.href === 'https://github.com/drscrewdriver/dsh-preset-doctor'))
  assert.ok(links.find((a) => /\/issues\/new$/.test(a.href)))
})
