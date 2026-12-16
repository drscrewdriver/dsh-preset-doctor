/**
 * dsh-preset-doctor — R-KEY-REMOVED：被宿主移除且无继任的配置键。
 *
 * 规则来自迁移表 configKeyRemovals（内置 + 用户覆盖，按分支终点截断）：
 * 如 tool-subagent 的 backgroundMode / enableRunInBackground 自 0.2.1-alpha.2 起移除。
 * 按 pkgPart(row.name) 匹配（行 name 可能带子路径）；逐键命中合并为一条 finding。
 * 版本门控：currentVersion >= brokenIn（旧宿主上该键仍合法，不得报）。
 */
import { pkgPart } from '../pkg-resolve.js'
import { semverSatisfies } from '../tables/load.js'

/**
 * @param {object} row 行描述（含 name/configNode/file/line/id/range）
 * @param {{ tables: object, currentVersion?: string }} opts
 * @returns findings（level=auto，planner 消费做逐键删除）
 */
export function checkRemovedConfigKeys(row, { tables, currentVersion } = {}) {
  const entries = tables?.configKeyRemovals ?? []
  if (!entries.length || !currentVersion || typeof row.name !== 'string' || !row.name) return []
  const configNode = row.configNode
  if (!configNode?.get) return []
  const pkg = pkgPart(row.name)
  const findings = []
  for (const entry of entries) {
    if (entry.package !== pkg) continue
    if (!entry.brokenIn) continue
    if (!semverSatisfies(currentVersion, `>=${entry.brokenIn}`)) continue
    const hitKeys = []
    for (const key of entry.from ?? []) {
      const node = configNode.get(key, true)
      if (node !== undefined && node !== null) hitKeys.push(key)
    }
    if (!hitKeys.length) continue
    findings.push({
      rule: 'R-KEY-REMOVED',
      level: 'auto',
      file: row.file,
      line: row.line,
      rowId: row.id,
      reason: `${entry.package} 的 config.${hitKeys.join('、')} 已在 ${entry.brokenIn} 被移除（${row.file}:${row.line}），升级指南要求删除；残留键在新版宿主上被静默忽略`,
      suggestion: `机械修复删除 config 中的 ${hitKeys.join('、')}（config 为空时一并删除 config 键）`,
      data: { rowRange: row.range, pkg: entry.package, keys: hitKeys, brokenIn: entry.brokenIn },
    })
  }
  return findings
}
