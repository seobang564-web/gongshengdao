/**
 * 8 号分支（课表导入）的证据：跑导入相关的全部测试，加上准确率统计，结果写进 evidence/timetable_import/。
 *
 * 怎么运行
 *   npm run evidence:import
 * 要仓库 .venv 里装好识别依赖（services/ocr/requirements.txt）。真实测试集放在 ~/Desktop/共生岛/课表测试集/
 * （或用环境变量 GSD_IMPORT_DATASET 指定），没有就只统计合成集。
 *
 * 输出（evidence/timetable_import/）
 *   accuracy_synthetic.json   合成课表 24 张：各类字段级准确率、方法、耗时
 *   accuracy_real.json        真实课表 12 张：SPEC-TT-1 / TT-2 / TT-4 / 0-2 的判定（只有编号和计数）
 *   determinism.json          SPEC-0-2：每张图识别 + 解析两次是否一致
 *   parse_fixtures.json       录好的 4 份识别结果 → 草稿的准确率
 *   spec_tt_5.json            三类标黄各 2 个、未确认不能保存的逐步记录
 *   spec_tt_6.json            核对后保存、逐字段逐天读回的结果
 *   spec_0_4_import.json      识别服务不可用时课表、待办照常
 *   vitest_<平台>.txt          这些测试的输出
 * 全部通过退出码 0，否则 1。
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const outDir = join(root, 'evidence', 'timetable_import')
mkdirSync(outDir, { recursive: true })

const vitest = join(root, 'node_modules', 'vitest', 'vitest.mjs')
const files = [
  'tests/import-fields.test.ts',
  'tests/import-parse.test.ts',
  'tests/import-review.test.ts',
  'tests/import-db.test.ts',
  'tests/import-service.test.ts',
  'tests/import-python.test.ts',
  'tests/import-accuracy.test.ts',
]
const r = spawnSync(process.execPath, [vitest, 'run', '--reporter=verbose', ...files], {
  cwd: root,
  env: { ...process.env, GSD_EVIDENCE_DIR: outDir, GSD_IMPORT_ACCURACY: '1', NO_COLOR: '1', FORCE_COLOR: '0' },
  encoding: 'utf8',
  maxBuffer: 64 * 1024 * 1024,
})
const output = (r.stdout ?? '') + (r.stderr ?? '')
process.stdout.write(output)
const stable = output
  .replaceAll(root, '<仓库>')
  .replace(/^\s*(Start at|Duration).*$/gm, '')
  .replace(/ \d+ms$/gm, '')
  .replace(/^\[timetable\].*$/gm, '')
  .replace(/\n{3,}/g, '\n\n')
writeFileSync(join(outDir, `vitest_${process.platform}.txt`), stable.trim() + '\n', 'utf8')
console.log(r.status === 0 ? `全部通过 → ${outDir}` : `有测试没通过 → ${outDir}`)
process.exit(r.status ?? 1)
