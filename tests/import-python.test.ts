/**
 * 识别服务真跑一遍（8 号分支）：Python 单元测试、四张合成课表端到端识别、同一张图两次结果一致（SPEC-0-2）。
 * 要仓库 .venv 里装好识别依赖（services/ocr/requirements.txt）；没装就跳过并说明原因（课表、待办的测试不受影响）。
 * 开发时用哪个 Python 的查找顺序（ocr-python.ts）不需要 Python，总是跑。
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { OcrBridge } from '../app/main/ocr-bridge'
import { devPython, mainCheckout, venvPython } from '../app/main/ocr-python'
import { parseRecognition, scoreRows, type Recognition } from '@shared/timetable-import'

const ROOT = join(__dirname, '..')
const SERVICE = join(ROOT, 'services', 'ocr')
const FIX = join(__dirname, 'fixtures', 'timetable-import')
const PY = devPython(ROOT)
const HAS_DEPS = spawnSync(PY, ['-c', 'import cv2, rapidocr, onnxruntime'], { encoding: 'utf8' }).status === 0
if (!HAS_DEPS) console.warn(`[import-python] ${PY} 没装识别依赖，跳过识别服务的真跑测试（见 services/ocr/requirements.txt）`)

describe('开发时用哪个 Python', () => {
  it('GSD_PYTHON 优先；worktree 找主目录的 .venv；都没有用系统的', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'gsd-py-'))
    try {
      const main = join(tmp, 'repo')
      const wt = join(main, '.claude', 'worktrees', 'x')
      mkdirSync(join(main, '.git', 'worktrees', 'x'), { recursive: true })
      mkdirSync(wt, { recursive: true })
      writeFileSync(join(wt, '.git'), `gitdir: ${join(main, '.git', 'worktrees', 'x')}\n`)
      expect(mainCheckout(wt)).toBe(main)
      expect(mainCheckout(main)).toBeNull()
      expect(devPython(wt, { GSD_PYTHON: '/x/python' }, 'darwin')).toBe('/x/python')
      expect(devPython(wt, {}, 'darwin')).toBe('python3')
      expect(devPython(wt, {}, 'win32')).toBe('python')
      mkdirSync(join(main, '.venv', 'bin'), { recursive: true })
      writeFileSync(venvPython(main, 'darwin'), '')
      expect(devPython(wt, {}, 'darwin')).toBe(venvPython(main, 'darwin'))
      expect(venvPython(main, 'win32')).toBe(join(main, '.venv', 'Scripts', 'python.exe'))
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })
})

describe.skipIf(!HAS_DEPS)('识别服务真跑（需要 .venv）', () => {
  let bridge: OcrBridge
  beforeAll(async () => {
    bridge = new OcrBridge({ command: PY, args: [join(SERVICE, 'main.py')], cwd: SERVICE })
    await bridge.start()
  })
  afterAll(() => bridge?.stop())

  it('Python 单元测试（切格、合并单元格、透视校正、中文路径、确定性）', () => {
    const r = spawnSync(PY, ['-m', 'unittest', 'discover', '-s', join(SERVICE, 'tests')], { encoding: 'utf8', timeout: 300_000 })
    expect(r.status, r.stderr.slice(-2000)).toBe(0)
  }, 300_000)

  it('依赖检查', async () => {
    expect(await bridge.request('timetable.deps')).toMatchObject({ ok: true, missing: [] })
  })

  it.each([
    ['grid.png', 'grid', 0.95],
    ['photo.jpg', 'grid', 0.95],
    ['borderless.png', 'cluster', 0.7],
    ['cards.png', 'cluster', 0.9],
  ] as const)('%s：端到端识别，同一张图两次结果一致', async (file, method, min) => {
    const work = mkdtempSync(join(tmpdir(), 'gsd-rec-'))
    try {
      const run = async (k: number) => {
        const r = await bridge.request<Recognition>('timetable.recognize', { path: join(FIX, file), workDir: join(work, String(k)) }, 120_000)
        return { ...r, timing: { preprocessMs: 0, gridMs: 0, ocrMs: 0 } }
      }
      const a = await run(1)
      const b = await run(2)
      expect(JSON.stringify(b)).toBe(JSON.stringify(a))
      expect(a.method).toBe(method)
      if (file === 'photo.jpg') expect(a.image.warped).toBe(true)
      const truth = JSON.parse(readFileSync(join(FIX, file.replace(/\.\w+$/, '.truth.json')), 'utf8'))
      const s = scoreRows(truth.courses, parseRecognition(a, truth.periods).drafts)
      expect(s.accuracy).toBeGreaterThanOrEqual(min)
    } finally {
      rmSync(work, { recursive: true, force: true })
    }
  }, 300_000)
})
