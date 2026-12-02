/**
 * 准确率与验收统计（8 号分支）：只在 npm run evidence:import 时跑（设了 GSD_IMPORT_ACCURACY=1），平时 npm test 跳过。
 *
 *   合成集：make_synthetic.py 按固定种子现画 24 张（有线截图、拍照、无边框、彩色卡片各 6 张），识别 → 解析 → 和真值比。
 *   真实集：GSD_IMPORT_DATASET 或 ~/Desktop/共生岛/课表测试集/（images/ 放图，labels/ 放同名 .json 真值，格式同合成集的真值）。
 *           编号约定：s01–s05 截图、p01–p05 拍照、b01–b02 无边框。图片和标注都不进仓库；证据里只记编号和计数，不记内容。
 *   验收：SPEC-TT-1（12 张都能进核对页）、TT-2（10 张有边框的核对前字段级准确率 ≥ 85%）、TT-4 聚类部分（2 张无边框得到可核对结果）、
 *         SPEC-0-2（同一张图识别 + 解析两次结果一致）。
 * 结果写进 GSD_EVIDENCE_DIR：accuracy_synthetic.json、accuracy_real.json、determinism.json。
 */
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { OcrBridge } from '../app/main/ocr-bridge'
import { devPython } from '../app/main/ocr-python'
import { parseRecognition, scoreRows, type CourseRow, type Field, type Recognition } from '@shared/timetable-import'
import { writeEvidence } from './helpers/evidence'

const ROOT = join(__dirname, '..')
const SERVICE = join(ROOT, 'services', 'ocr')
const PY = devPython(ROOT)
const ON = process.env.GSD_IMPORT_ACCURACY === '1'
const REAL = process.env.GSD_IMPORT_DATASET || join(homedir(), 'Desktop', '共生岛', '课表测试集')

interface Item {
  id: string
  path: string
  truth: { periods?: number; courses: CourseRow[] }
}
interface Row {
  id: string
  kind: string
  method: string
  cells: number
  warped: boolean
  reachedReview: boolean
  truth: number
  found: number
  placed: number
  extra: number
  correct: Record<Field, number>
  accuracy: number
  ms: number
  hash: string
  sameTwice: boolean
}

const hash = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 16)

async function evaluate(bridge: OcrBridge, items: Item[], kindOf: (id: string) => string): Promise<Row[]> {
  const work = mkdtempSync(join(tmpdir(), 'gsd-acc-'))
  const rows: Row[] = []
  try {
    for (const it of items) {
      const once = async (k: number) => {
        const t0 = Date.now()
        const rec = await bridge.request<Recognition>('timetable.recognize', { path: it.path, workDir: join(work, `${it.id}-${k}`) }, 180_000)
        const ms = Date.now() - t0
        const parsed = parseRecognition(rec, Math.max(it.truth.periods ?? 12, 12))
        const stable = JSON.stringify({ rec: { ...rec, timing: null }, parsed })
        return { rec, parsed, ms, h: hash(stable) }
      }
      const a = await once(1)
      const b = await once(2)
      const s = scoreRows(it.truth.courses, a.parsed.drafts)
      rows.push({
        id: it.id,
        kind: kindOf(it.id),
        method: a.parsed.method,
        cells: a.rec.grid.cellCount,
        warped: a.rec.image.warped,
        // 能进核对页：有草稿，或者明确给出「没认出来」页（不崩溃）
        reachedReview: a.parsed.drafts.length > 0 || a.parsed.method === 'failed',
        truth: s.truth,
        found: s.found,
        placed: s.placed,
        extra: s.extra,
        correct: s.correct,
        accuracy: Number(s.accuracy.toFixed(4)),
        ms: a.ms,
        hash: a.h,
        sameTwice: a.h === b.h,
      })
    }
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
  return rows
}

function total(rows: Row[]) {
  const truth = rows.reduce((s, r) => s + r.truth, 0)
  const ok = rows.reduce((s, r) => s + r.correct.name + r.correct.teacher + r.correct.weeksText + r.correct.room, 0)
  const by = (f: Field) => rows.reduce((s, r) => s + r.correct[f], 0)
  return {
    images: rows.length,
    courses: truth,
    accuracy: truth ? Number((ok / (truth * 4)).toFixed(4)) : null,
    byField: { name: by('name'), teacher: by('teacher'), weeksText: by('weeksText'), room: by('room') },
    extra: rows.reduce((s, r) => s + r.extra, 0),
    avgMs: rows.length ? Math.round(rows.reduce((s, r) => s + r.ms, 0) / rows.length) : null,
  }
}

describe.skipIf(!ON)('准确率与验收统计（npm run evidence:import）', () => {
  let bridge: OcrBridge
  const det: Record<string, unknown> = {}
  beforeAll(async () => {
    bridge = new OcrBridge({ command: PY, args: [join(SERVICE, 'main.py')], cwd: SERVICE })
    await bridge.start()
  })
  afterAll(async () => {
    writeEvidence('determinism.json', { rule: 'SPEC-0-2：同一张图识别 + 解析两次，结果的哈希相同', ...det })
    await bridge?.stop()
  })

  it('合成集 24 张', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gsd-syn-'))
    try {
      const g = spawnSync(PY, [join(SERVICE, 'tools', 'make_synthetic.py'), '--out', dir, '--seed', '2026', '--count', '24'], { encoding: 'utf8' })
      expect(g.status, g.stderr).toBe(0)
      const items: Item[] = readdirSync(dir)
        .filter((f) => /\.(png|jpg)$/.test(f))
        .sort()
        .map((f) => ({ id: f.replace(/\.\w+$/, ''), path: join(dir, f), truth: JSON.parse(readFileSync(join(dir, f.replace(/\.\w+$/, '.json')), 'utf8')) }))
      const kind = (id: string) => ({ g: '有线截图', p: '拍照', b: '无边框', c: '彩色卡片' })[id[0]] ?? '?'
      const rows = await evaluate(bridge, items, kind)
      const groups = Object.fromEntries(['有线截图', '拍照', '无边框', '彩色卡片'].map((k) => [k, total(rows.filter((r) => r.kind === k))]))
      const bordered = total(rows.filter((r) => r.kind === '有线截图' || r.kind === '拍照'))
      det.synthetic = { images: rows.length, sameTwice: rows.filter((r) => r.sameTwice).length }
      writeEvidence('accuracy_synthetic.json', {
        note: '程序生成的合成课表（固定种子 2026），课程名、老师、教室都是编的；真实课表的结果见 accuracy_real.json',
        total: total(rows),
        bordered,
        groups,
        rows,
      })
      expect(rows.every((r) => r.reachedReview)).toBe(true)
      expect(rows.every((r) => r.sameTwice)).toBe(true)
      expect(bordered.accuracy).toBeGreaterThanOrEqual(0.85)
      expect(rows.filter((r) => r.kind === '无边框' || r.kind === '彩色卡片').every((r) => r.method === 'cluster' && r.found > 0)).toBe(true)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }, 900_000)

  it('真实集（用户提供的 12 张）', async () => {
    const images = join(REAL, 'images')
    const labels = join(REAL, 'labels')
    if (!existsSync(images) || !existsSync(labels)) {
      writeEvidence('accuracy_real.json', { status: '还没有真实测试集', expected: `${'~/Desktop/共生岛/课表测试集'}/images + labels` })
      return
    }
    const items: Item[] = readdirSync(images)
      .filter((f) => /\.(png|jpe?g|webp|bmp)$/i.test(f))
      .sort()
      .filter((f) => existsSync(join(labels, f.replace(/\.\w+$/, '.json'))))
      .map((f) => ({ id: f.replace(/\.\w+$/, ''), path: join(images, f), truth: JSON.parse(readFileSync(join(labels, f.replace(/\.\w+$/, '.json')), 'utf8')) }))
    const kind = (id: string) => ({ s: '截图', p: '拍照', b: '无边框' })[id[0].toLowerCase()] ?? '其他'
    const rows = await evaluate(bridge, items, kind)
    const bordered = rows.filter((r) => r.kind === '截图' || r.kind === '拍照')
    const borderless = rows.filter((r) => r.kind === '无边框')
    det.real = { images: rows.length, sameTwice: rows.filter((r) => r.sameTwice).length }
    const verdict = {
      'SPEC-TT-1': { rule: '截图、拍照共 10 张都能进核对页、不崩溃', pass: bordered.length >= 10 && bordered.every((r) => r.reachedReview) },
      'SPEC-TT-2': { rule: '核对前字段级准确率 ≥ 85%', accuracy: total(bordered).accuracy, pass: (total(bordered).accuracy ?? 0) >= 0.85 },
      'SPEC-TT-4': { rule: '2 张无边框课表能得到可核对结果（坐标聚类）', pass: borderless.length >= 2 && borderless.every((r) => r.method === 'cluster' && r.found > 0) },
      'SPEC-0-2': { rule: '同一张图两次结果一致', pass: rows.every((r) => r.sameTwice) },
    }
    writeEvidence('accuracy_real.json', {
      note: '用户提供的真实课表；图片和标注在仓库外，这里只有编号和计数',
      total: total(rows),
      bordered: total(bordered),
      borderless: total(borderless),
      verdict,
      rows,
    })
  }, 900_000)
})
