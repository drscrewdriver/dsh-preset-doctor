/**
 * dsh-preset-doctor — 包引用检查（R-PKG-RENAMED / R-PKG-MISSING / R-PKG-REMOVED /
 * R-SUBPATH-REMOVED / R-PKG-SUBPATH-MISSING / R-LOCAL-PATH）。
 *
 * 门禁是**相对运行实例**的（这是「任意历史起点收敛到当前安装」的关键）：
 * - 旧名在当前安装**已死** 且 迁移表链式收敛后的新名**存在** → R-PKG-RENAMED（自动修）
 * - 旧名已死、新名也不存在 → R-PKG-MISSING（L3 报告，提示有改名候选但继任者缺失）
 * - 旧名在当前安装**仍活着** → 不产生任何 finding（老安装上不误伤）
 * - 包被移除（package-removed）且在当前安装不可解析、版本门控通过 → R-PKG-REMOVED（自动删行；
 *   组行转 report）
 * - 包体在但行引用了已移除的子路径导出（resolve().subpathMissing）：
 *   迁移表 subpath-removed 命中 → R-SUBPATH-REMOVED（自动删行）；未命中 → R-PKG-SUBPATH-MISSING（报告）
 * 因此同一条追加式变更对任何用户都安全：规则只在「真的坏了」时触发。
 */
import { isLocalPath, resolvePkg, pkgPart, subPathOf } from '../pkg-resolve.js'
import { semverSatisfies } from '../tables/load.js'

/** cordis: 前缀是内建虚拟行（cordis:group 等），不是 npm 包。 */
function isVirtualName(name) {
  return /^cordis:/.test(name)
}

/** 组行：cordis:group / group: true / config 为子行列表（不在 scan 里判类型，按字段特征）。 */
export function isGroupRow(row) {
  if (!row) return false
  if (row.group === true || row.name === 'cordis:group') return true
  const g = typeof row.node?.get === 'function' ? row.node.get('group') : undefined
  if (g === true || g?.value === true) return true
  return row.configNode != null && typeof row.configNode.get !== 'function' && Array.isArray(row.configNode.items)
}

/** 版本门控：迁移表已按分支终点截断；有当前版本时再要求 currentVersion >= brokenIn。 */
function brokenYet(entry, currentVersion) {
  if (!entry?.brokenIn) return true
  if (!currentVersion) return true
  return semverSatisfies(currentVersion, `>=${entry.brokenIn}`)
}

/**
 * @param {object} row 行描述（file/line/id/name/nameNode/range…）
 * @param {object} tables 生效迁移表（packageRenames/packageRemovals/subpathRemovals 等）
 * @param {object} deps { resolvePkg?, localPathsLegal?, currentVersion? } 可注入以便测试；
 *   localPathsLegal：目录分支（≤0.1.5）下相对路径相对预设目录解析，是当时的
 *   合法语义 → 不产生 R-LOCAL-PATH（file:// 要求自 0.1.7 声明式机制始）。
 */
export function checkPackage(row, tables, deps = {}) {
  const resolve = deps.resolvePkg ?? resolvePkg
  const findings = []
  const name = row.name
  if (typeof name !== 'string' || name === '') return findings
  const at = `${row.file}:${row.nameLine}`

  if (isVirtualName(name)) return findings

  if (isLocalPath(name)) {
    if (deps.localPathsLegal) return findings
    findings.push({
      rule: 'R-LOCAL-PATH',
      level: 'auto',
      file: row.file,
      line: row.nameLine,
      rowId: row.id,
      reason: `本地插件用了相对路径 ${name}（${at}）。旧机制相对预设目录解析；0.1.7+ 需要绝对 file:// URL`,
      suggestion: '自动改写为绝对 file:// URL（原文件不移动）。注意：本地插件的 API 是否仍兼容当前版本无法静态验证',
      data: { name, baseDir: row.baseDir, rowRange: row.range },
    })
    return findings
  }

  // 子路径行：包本体的改名/移除不直接覆盖子路径语义，先判子路径导出。
  const res = resolve(name)
  if (res && !res.ok && res.subpathMissing) {
    const body = pkgPart(name)
    const sub = subPathOf(name)
    const entry = (tables.subpathRemovals ?? []).find(
      (e) => e.package === body && String(e.subpath ?? '').replace(/^\.\//, '') === sub
    )
    if (entry && brokenYet(entry, deps.currentVersion)) {
      findings.push({
        rule: 'R-SUBPATH-REMOVED',
        level: 'auto',
        file: row.file,
        line: row.nameLine,
        rowId: row.id,
        reason: `包 ${body} 的子路径导出 /${sub} 已在 ${entry.brokenIn} 被移除（${at}）。包本体存在，但该子路径导出在该版本不存在，整条预设「never started」`,
        suggestion: '自动删除该行（叶子行；组行只报告不自动删）',
        data: { name, package: body, subpath: sub, rowRange: row.range, rowId: row.id, brokenIn: entry.brokenIn },
      })
      return findings
    }
    findings.push({
      rule: 'R-PKG-SUBPATH-MISSING',
      level: 'report',
      file: row.file,
      line: row.nameLine,
      rowId: row.id,
      reason: `包 ${body} 存在，但行引用的子路径导出 /${sub} 在当前安装不存在，且迁移表没有登记该子路径移除（${at}）`,
      suggestion:
        'a) 对照宿主升级指南确认该子路径是否已移除/改名（可在 tables.user.json 追加 subpath-removed 条目后重扫）；b) 若已废弃，手工删除或改指包本体行',
      data: { name, package: body, subpath: sub },
    })
    return findings
  }

  // 包改名（链式收敛）：name 可能是任意历史时代的旧名（A→B、B→C ⇒ A 解析为 C）
  const entry = tables.packageRenames instanceof Map ? tables.packageRenames.get(name) : undefined
  if (entry) {
    const oldAlive = resolve(name).ok
    const newAlive = resolve(entry.to).ok
    if (oldAlive && !newAlive) return findings
    if (!oldAlive && newAlive) {
      const fromRowId = pkgPart(name).split('/').pop().replace(/^dsh-/, '')
      const toRowId = pkgPart(entry.to).split('/').pop().replace(/^dsh-/, '')
      const renameRowId = entry.renameRowId && (row.id === fromRowId || row.id === `dsh-${fromRowId}`)
      findings.push({
        rule: 'R-PKG-RENAMED',
        level: 'auto',
        file: row.file,
        line: row.nameLine,
        rowId: row.id,
        reason: `包已改名：${name} → ${entry.to}（${at}）。旧包在当前安装不存在，会导致整条预设「加载失败：never started」`,
        suggestion: `自动替换包名${renameRowId ? ` 并同步行 id（${row.id} → ${toRowId}）` : ''}`,
        data: { from: name, to: entry.to, renameRowId, fromRowId, toRowId, rowRange: row.range, rowId: row.id, brokenIn: entry.brokenIn },
      })
      return findings
    }
    if (!oldAlive && !newAlive) {
      findings.push({
        rule: 'R-PKG-MISSING',
        level: 'report',
        file: row.file,
        line: row.nameLine,
        rowId: row.id,
        reason: `包 ${name} 在当前安装不可解析；迁移表中有改名记录（→ ${entry.to}），但继任包同样不可解析（${at}）。一行失效即整条预设加载失败`,
        suggestion: 'a) 确认继任包名是否再次变更（可在 tables.user.json 追加条目）；b) 若已废弃，手工删除该行；c) 检查 DSH 安装是否完整',
        data: { name, renameCandidate: entry.to },
      })
      return findings
    }
    return findings
  }

  // 包被移除（无继任）
  const removed = tables.packageRemovals
  const removal = (removed instanceof Map ? removed.get(name) : (tables.packageRemovals ?? []).find?.((e) => e.from === name)) ?? undefined
  if (removal && !res.ok) {
    if (brokenYet(removal, deps.currentVersion)) {
      const group = isGroupRow(row)
      findings.push({
        rule: 'R-PKG-REMOVED',
        level: group ? 'report' : 'auto',
        file: row.file,
        line: row.nameLine,
        rowId: row.id,
        reason: `包 ${name} 已在 ${removal.brokenIn} 被移除（${at}）。当前安装不存在该包，一行失效即整条预设加载失败`,
        suggestion: group ? '组行不自动删除：请人工确认后移除该组或其子行' : '自动删除该行',
        data: { name, rowRange: row.range, rowId: row.id, brokenIn: removal.brokenIn, group },
      })
      return findings
    }
    return findings
  }

  if (!res.ok) {
    findings.push({
      rule: 'R-PKG-MISSING',
      level: 'report',
      file: row.file,
      line: row.nameLine,
      rowId: row.id,
      reason: `包 ${name} 在当前安装与 profile node_modules 中均不可解析（${at}）。一行失效即整条预设加载失败`,
      suggestion:
        'a) 若已知继任包，手工替换 name（或在 tables.user.json 追加改名条目后重扫）；b) 若该包已废弃，手工删除该行；c) 若为第三方包，确认其是否支持当前 DSH 版本',
      data: { name },
    })
  }
  return findings
}
