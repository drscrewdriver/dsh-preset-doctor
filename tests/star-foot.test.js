/**
 * star 底面标契约（S 档 v2 页脚，参考 dsh-prime-memory 的 star-row-copy）。
 *
 * 本仓 client 半边是手维护的 lib/client.js（无 build/无源码目录），star 逻辑内联
 * 在该文件内，故这里锁**行为**而非生成副本：
 *  - 一行页脚 = v<版本> · 短问句 · ⭐ star · 💬 issue（两个纯文字 <a>）；
 *  - 10 语文案按 documentElement.lang 前缀自选；
 *  - 点过任一链接 → 写 dsh.star.preset-doctor.v2.dismissed=1 并收敛成中性链接；
 *  - 旧键（dsh.star.preset-doctor.dismissed）读到即清、不迁值。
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
  for (const ref of refs) {
    const span = new El('span')
    ref(span)
    if (span.firstChild) foot = span.firstChild
  }
  return { foot, doc, store, head }
}

test('S 档页脚：一行含 版本/问句/⭐star/💬issue，两个纯文字链接', () => {
  const { foot } = mountFoot()
  assert.ok(foot, '必须渲染出页脚元素')
  assert.equal(foot.className, 'dsh-star-foot')
  const text = foot.children.map((n) => n.textContent).join(' ')
  assert.match(text, /v0\.9\.7/)
  assert.match(text, /觉得好用/)
  const links = foot.children.filter((n) => n.tagName === 'a')
  assert.equal(links.length, 2, '只有 star 与 issue 两个链接')
  assert.match(links[0].textContent, /⭐/)
  assert.match(links[1].textContent, /💬/)
  assert.equal(links[0].href, 'https://github.com/drscrewdriver/dsh-preset-doctor')
  assert.match(links[1].href, /\/issues\/new$/)
  assert.equal(links[0].target, '_blank')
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
    assert.ok(foot.children.some((n) => n.textContent === ask), lang + ' 文案应为 ' + ask)
  }
})

test('点过任一链接 → 写 dismissed 键并收敛为中性链接', () => {
  const store = new Map()
  const { foot } = mountFoot({ store })
  const star = foot.children.find((n) => n.tagName === 'a')
  const host = new El('div')
  host.appendChild(foot)
  star.click()
  assert.equal(store.get('dsh.star.preset-doctor.v2.dismissed'), '1')
  assert.equal(host.firstChild.className, 'dsh-star-row', '应收敛成中性链接行')
  assert.equal(host.firstChild.href, 'https://github.com/drscrewdriver/dsh-preset-doctor')
})

test('已点过 → 直接渲染中性链接，不再出现页脚话术', () => {
  const store = new Map([['dsh.star.preset-doctor.v2.dismissed', '1']])
  const { foot } = mountFoot({ store })
  assert.equal(foot.className, 'dsh-star-row')
  assert.equal(foot.textContent, 'drscrewdriver/dsh-preset-doctor')
})

test('旧 v1 键读到即清、不迁值', () => {
  const store = new Map([['dsh.star.preset-doctor.dismissed', '1']])
  const { foot } = mountFoot({ store })
  assert.equal(store.has('dsh.star.preset-doctor.dismissed'), false, '旧键应被清除')
  assert.equal(store.has('dsh.star.preset-doctor.v2.dismissed'), false, '不迁值到新键')
  assert.equal(foot.className, 'dsh-star-foot', '旧键是脏数据，不应据此收敛')
})
