/**
 * 测试顺手留证据：设了环境变量 GSD_EVIDENCE_DIR 时，把逐条结果写成 JSON 放进那个目录（观测性约定）。
 * 平时跑 npm test 不设它，什么也不写。scripts/timetable-evidence.mjs 会设好再跑。
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export function writeEvidence(file: string, data: unknown): void {
  const dir = process.env.GSD_EVIDENCE_DIR
  if (!dir) return
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, file), JSON.stringify(data, null, 2) + '\n', 'utf8')
}
