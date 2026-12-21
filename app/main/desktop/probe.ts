/**
 * 实机验证工具（12 号分支，ADR-008「实机验证清单」）：`共生岛.exe --desktop-probe`（开发时 `GSD_PROBE=1 npm run dev`）。
 *
 * 开两个窗口：贴在桌面上的测试画面（背景视频 + 人物层 + 右上角测试卡片），和一个总在最前面的「验证面板」。
 * 面板一步步说要做什么，用户做完点按钮；能自动判断的都自动判断。每步后整屏截图（截图时先把面板藏起来）。
 * 结果写到「桌面\共生岛桌面验证\<时间>\」：probe.json（每步结论 + 自动采集的数据）、shots\*.jpg、日志。
 * 只读、只截图，不改系统设置，不自己重启资源管理器——这些都写成提示让用户自己做。
 *
 * --probe-only=explorer,scale   只做这几步（环境、嵌入两步总是做），复测用
 * 资源管理器重启会把进程带崩（2026-12-04 实测），看门狗重新拉起后从这一步接着做：做之前把进度写进
 * userData/probe-resume.json，重启后读回来（10 分钟内有效），同一个结果目录。GSD_PROBE_CRASHY=lock 之类可以把别的步骤
 * 也当成会崩的（在 Mac 上测这套接着做的流程用）。
 */
import { app, BrowserWindow, desktopCapturer, screen, shell, systemPreferences } from 'electron'
import { execFile } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { release } from 'node:os'
import { dirname, join } from 'node:path'
import type { DesktopStats, ProbeAnswer, ProbeStepView, ProbeView } from '@shared/desktop'
import { DESKTOP_CHANNEL } from '@shared/ipc'
import type { Logger } from '../log/logger'
import { checkEmbed } from './embed'
import type { DesktopService } from './index'
import { relaunchHistory } from './relaunch'
import { loadWin32 } from './win32'

/** 崩溃重启后接着做的进度 */
interface ResumeState {
  outDir: string
  stepId: string
  steps: { id: string; status: ProbeStepView['status']; detail: string; item: number; title: string }[]
  data: Record<string, unknown>
  shotNo: number
  at: number
}
const RESUME_MAX_AGE_MS = 10 * 60_000

type StepId = string

interface Step extends ProbeStepView {
  /** 跑这一步；返回 true = 通过。answer 是用户点的按钮 */
  run: (answer: ProbeAnswer | null) => Promise<boolean | null>
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
/** 可能把进程带崩的步骤：做之前存进度 */
const CRASHY = new Set(['explorer', ...(process.env.GSD_PROBE_CRASHY ?? '').split(',').filter(Boolean)])

export interface ProbeOptions {
  desktop: DesktopService
  log: Logger
  logDir: string
  preload: string
  prepare: (win: BrowserWindow, route: string) => void
}

export class DesktopProbe {
  private steps: Step[] = []
  private current = 0
  private panel: BrowserWindow | null = null
  private outDir: string
  private shotsDir: string
  private shotNo = 0
  private data: Record<string, unknown> = {}
  private waiter: ((a: ProbeAnswer) => void) | null = null
  private finished = false
  /** 崩溃重启后接着做的那一步 */
  private resumedStep: string | null = null
  private readonly resumeFile = join(app.getPath('userData'), 'probe-resume.json')

  constructor(private o: ProbeOptions) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
    this.outDir = join(app.getPath('desktop'), '共生岛桌面验证', stamp)
    let steps = process.platform === 'win32' ? this.windowsSteps() : this.macSteps()
    const only = process.argv.find((a) => a.startsWith('--probe-only='))?.slice('--probe-only='.length).split(',')
    if (only?.length) steps = steps.filter((st) => st.id === 'env' || st.id === 'embed' || only.includes(st.id))
    this.steps = steps
    const resume = this.readResume()
    if (resume) {
      this.outDir = resume.outDir
      this.data = resume.data
      this.shotNo = resume.shotNo
      for (const st of this.steps) {
        const r = resume.steps.find((x) => x.id === st.id)
        if (r) Object.assign(st, { status: r.status, detail: r.detail, item: r.item, title: r.title })
      }
      this.resumedStep = resume.stepId
      this.current = Math.max(0, this.steps.findIndex((st) => st.id === resume.stepId))
      o.log.info('probe', '崩溃重启后接着做', { step: resume.stepId })
    }
    this.shotsDir = join(this.outDir, 'shots')
    mkdirSync(this.shotsDir, { recursive: true })
  }

  private readResume(): ResumeState | null {
    try {
      if (!existsSync(this.resumeFile)) return null
      const r = JSON.parse(readFileSync(this.resumeFile, 'utf8')) as ResumeState
      rmSync(this.resumeFile, { force: true })
      if (Date.now() - r.at > RESUME_MAX_AGE_MS || !existsSync(r.outDir)) return null
      if (!this.steps.some((st) => st.id === r.stepId)) return null
      return r
    } catch {
      return null
    }
  }

  /** 做可能把进程带崩的一步之前：记下进度 */
  private writeResume(stepId: string) {
    const state: ResumeState = {
      outDir: this.outDir,
      stepId,
      steps: this.steps.map((st) => ({ id: st.id, status: st.status, detail: st.detail, item: st.item, title: st.title })),
      data: this.data,
      shotNo: this.shotNo,
      at: Date.now(),
    }
    writeFileSync(this.resumeFile, JSON.stringify(state))
  }

  view(): ProbeView {
    return {
      steps: this.steps.map(({ run: _run, ...v }) => v),
      outDir: this.outDir,
      finished: this.finished,
    }
  }

  answer(id: StepId, a: ProbeAnswer): void {
    if (this.steps[this.current]?.id !== id || !this.waiter) return
    const w = this.waiter
    this.waiter = null
    w(a)
  }

  async start(): Promise<void> {
    this.openPanel()
    await sleep(1500)
    for (; this.current < this.steps.length; this.current++) {
      const step = this.steps[this.current]!
      step.status = 'running'
      this.push()
      if (CRASHY.has(step.id)) this.writeResume(step.id)
      let ok: boolean | null
      try {
        ok = await step.run(null)
      } catch (e) {
        ok = false
        step.detail = `出错：${e instanceof Error ? e.message : String(e)}`
      }
      if (CRASHY.has(step.id)) rmSync(this.resumeFile, { force: true })
      step.status = ok === null ? 'skip' : ok ? 'pass' : 'fail'
      this.o.log.info('probe', '验证步骤', { id: step.id, status: step.status })
      this.save()
      this.push()
    }
    this.finished = true
    await this.finish()
    this.push()
  }

  // —— 工具 ——

  private push() {
    const v = this.view()
    for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send(DESKTOP_CHANNEL, { kind: 'probe', view: v })
  }

  /** 等用户点按钮 */
  private ask(step: Step, todo: string, kind: 'done' | 'yesno'): Promise<ProbeAnswer> {
    step.todo = todo
    step.ask = kind
    step.status = 'wait'
    this.push()
    this.panel?.flashFrame(true)
    return new Promise((resolve) => {
      this.waiter = (a) => {
        step.ask = null
        step.status = 'running'
        this.panel?.flashFrame(false)
        this.push()
        resolve(a)
      }
    })
  }

  private openPanel() {
    const work = screen.getPrimaryDisplay().workArea
    const panel = new BrowserWindow({
      width: 440,
      height: 660,
      x: work.x + 24,
      y: work.y + Math.max(24, work.height - 660 - 24),
      alwaysOnTop: true,
      title: '共生岛 · 桌面层验证',
      show: false,
      webPreferences: { preload: this.o.preload, spellcheck: false, contextIsolation: true, sandbox: true, nodeIntegration: false },
    })
    panel.once('ready-to-show', () => panel.show())
    panel.on('closed', () => {
      this.panel = null
      if (!this.finished) app.quit()
    })
    this.o.prepare(panel, '/probe')
    this.panel = panel
  }

  /** 整屏截图（截之前把面板藏起来），存成 JPEG */
  private async shot(name: string): Promise<string | null> {
    // Mac 上整屏截图要「屏幕录制」权限：没给就不截（不去触发系统弹窗），用户自己看
    if (process.platform === 'darwin' && systemPreferences.getMediaAccessStatus('screen') !== 'granted') return null
    try {
      const d = screen.getPrimaryDisplay()
      const size = { width: Math.round(d.size.width * d.scaleFactor), height: Math.round(d.size.height * d.scaleFactor) }
      const visible = this.panel?.isVisible()
      if (visible) this.panel!.hide()
      await sleep(400)
      const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: size })
      if (visible) this.panel?.showInactive()
      const src = sources.find((s) => s.display_id === String(d.id)) ?? sources[0]
      if (!src) return null
      const file = `${String(++this.shotNo).padStart(2, '0')}_${name}.jpg`
      writeFileSync(join(this.shotsDir, file), src.thumbnail.toJPEG(80))
      return file
    } catch (e) {
      this.o.log.warn('probe', '截图失败', { err: e instanceof Error ? e : new Error(String(e)) })
      return null
    }
  }

  /** 收 n 秒桌面页报上来的数字 */
  private async collect(seconds: number): Promise<DesktopStats[]> {
    const out: DesktopStats[] = []
    let last = this.o.desktop.lastStats
    for (let i = 0; i < seconds * 4; i++) {
      await sleep(250)
      const s = this.o.desktop.lastStats
      if (s && s !== last) {
        out.push(s)
        last = s
      }
    }
    return out
  }

  private embedState() {
    const host = this.o.desktop.host
    const w32 = loadWin32()
    if (!host) return { mode: 'none', problems: ['missing'] }
    const layout = host.currentLayout()
    return {
      mode: host.mode,
      layout: layout?.kind ?? null,
      problems: w32 && layout && host.window ? checkEmbed(w32, host.hwnd(), layout) : host.window ? [] : ['missing'],
      stats: { ...host.stats },
      fallback: host.fallbackReason,
    }
  }

  /** 现在的壳层窗口树（只有类名、句柄、位置、样式），看不见画面时用来查原因 */
  private shellTree() {
    const w32 = loadWin32()
    const host = this.o.desktop.host
    try {
      return w32 && host ? w32.snapshot(host.hwnd()) : null
    } catch {
      return null
    }
  }

  private record(id: string, value: unknown) {
    this.data[id] = value
  }

  private save() {
    const results = this.steps.map((s) => ({ id: s.id, item: s.item, title: s.title, status: s.status, detail: s.detail }))
    writeFileSync(
      join(this.outDir, 'probe.json'),
      JSON.stringify(
        {
          note: 'ADR-008 实机验证清单的结果（共生岛 12 号分支验证工具）。窗口树只有类名、句柄、位置、样式，没有窗口标题；截图在 shots/',
          at: new Date().toISOString(),
          results,
          data: this.data,
          timeline: this.o.desktop.monitor?.timeline ?? [],
        },
        null,
        1,
      ) + '\n',
    )
  }

  private async finish() {
    this.save()
    // 复制今天的日志（日志里没有聊天内容和密钥）
    try {
      const logs = join(this.outDir, 'logs')
      mkdirSync(logs, { recursive: true })
      for (const f of readdirSync(this.o.logDir)) if (f.endsWith('.log')) copyFileSync(join(this.o.logDir, f), join(logs, f))
    } catch {
      // 没有日志也不影响结果
    }
    void shell.openPath(this.outDir)
  }

  // —— 共同的几步 ——

  private envStep(): Step {
    return this.step('env', 7, '环境与依赖', '', async (s) => {
      const req = createRequire(__filename)
      const koffiPath = (() => {
        try {
          return req.resolve(`@koromix/koffi-${process.platform}-${process.arch}`)
        } catch {
          return null
        }
      })()
      const displays = screen.getAllDisplays().map((d) => ({ id: d.id, bounds: d.bounds, workArea: d.workArea, scale: d.scaleFactor, primary: d.id === screen.getPrimaryDisplay().id }))
      const winVer = process.platform === 'win32' ? await windowsVersion() : null
      const gpu = await app.getGPUInfo('basic').catch(() => null)
      const env = {
        platform: `${process.platform} ${process.arch}`,
        osRelease: release(),
        windows: winVer,
        electron: process.versions.electron,
        packaged: app.isPackaged,
        appPath: app.getAppPath(),
        koffiPath,
        inAsar: app.getAppPath().endsWith('.asar'),
        // 原生模块要在 app.asar.unpacked 里（asar 里的 .node 加载不了）
        koffiUnpacked: koffiPath
          ? existsSync(join(dirname(koffiPath).replace(/app\.asar(?!\.unpacked)/, 'app.asar.unpacked'), `${process.platform}_${process.arch}`, 'koffi.node'))
          : null,
        displays,
        gpuFeatureStatus: app.getGPUFeatureStatus(),
        gpu: gpu && typeof gpu === 'object' ? (gpu as { gpuDevice?: unknown }).gpuDevice ?? null : null,
        mediaDir: this.o.desktop.hasMediaDir,
      }
      this.record('env', env)
      const loaded = process.platform === 'win32' ? !!loadWin32() : true
      s.detail = [
        winVer ? `Windows ${winVer.displayVersion ?? ''}（build ${winVer.build}.${winVer.ubr ?? ''}）` : release(),
        `${displays.length} 个显示器，主屏缩放 ${screen.getPrimaryDisplay().scaleFactor}`,
        app.isPackaged ? (env.inAsar ? `在 asar 里运行，koffi ${loaded ? '加载成功' : '加载失败'}${env.koffiUnpacked ? '（来自 app.asar.unpacked）' : ''}` : '没打成 asar') : '开发版（不验证 asar）',
        env.mediaDir ? '找到了视频目录' : '没找到视频目录（第 3 项会跳过）',
      ].join('；')
      // 第 7 项：打成 asar 以后 koffi 能用
      return app.isPackaged ? loaded && env.inAsar : loaded ? null : false
    })
  }

  private videoStep(): Step {
    return this.step('video', 3, '视频：背景 + 透明人物层', '', async (s) => {
      if (!this.o.desktop.layout().hasMedia) {
        s.detail = '没有视频文件，跳过'
        return null
      }
      await sleep(2000)
      const stats = await this.collect(20)
      const avg = (f: (x: DesktopStats) => number | null) => {
        const v = stats.map(f).filter((x): x is number => x !== null)
        return v.length ? Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 10) / 10 : null
      }
      const bg = avg((x) => x.bgFps)
      const ov = avg((x) => x.overlayFps)
      const dropped = stats.length > 1 ? stats[stats.length - 1]!.dropped - stats[0]!.dropped : null
      this.record('video', { seconds: stats.length, bgFps: bg, overlayFps: ov, droppedDuring: dropped, samples: stats })
      await this.shot('video')
      s.detail = `20 秒：背景平均 ${bg ?? '—'} fps，人物层 ${ov ?? '—'} fps，丢帧 ${dropped ?? '—'}`
      return bg !== null && bg >= 22 && (ov === null || ov >= 22) && (dropped ?? 0) <= 10
    })
  }

  private occlusionStep(): Step {
    return this.step('occlusion', 4, '被最大化窗口挡住时', '', async (s) => {
      await this.ask(s, '打开任意一个窗口（比如文件资源管理器 / 访达），把它最大化盖住桌面，然后点「做完了」。', 'done')
      const during = await this.collect(8)
      const tl = (this.o.desktop.monitor?.timeline ?? []).slice(-8)
      const detected = tl.filter((p) => p.reason === 'covered' || p.reason === 'fullscreen').length
      const raf = during.reduce((a, b) => a + b.raf, 0)
      await this.ask(s, '把那个窗口还原（取消最大化）或最小化，让桌面露出来，然后点「做完了」。', 'done')
      await sleep(2500)
      const after = this.o.desktop.monitor?.current
      this.record('occlusion', { detectedSeconds: detected, rafSecondsWhileCovered: raf, coveredBy: tl.map((p) => p.covered), resumed: after })
      s.detail = `挡住的 8 秒里我们判断出 ${detected} 秒「挡住」；页面在 ${raf}/${during.length} 秒里仍在渲染；还原后：${after?.play.state === 'play' ? '恢复播放' : `仍是 ${after?.play.state}`}`
      return detected >= 5 && raf > 0 && after?.play.state === 'play'
    })
  }

  private pointerSteps(): Step[] {
    const counts = () => this.o.desktop.lastStats?.pointer ?? { hover: 0, click: 0, syntheticClick: 0 }
    const tryMode = (mode: 'native' | 'synthetic', s: Step, title: string) =>
      (async () => {
        this.o.desktop.forwarder?.setMode(mode)
        await sleep(500)
        const before = counts()
        await this.ask(
          s,
          `${title}把鼠标移到桌面右上角的测试卡片上，停一下（卡片会变色），再点卡片里的「点我」按钮 3 次、点一下勾选框，然后点「做完了」。`,
          'done',
        )
        await sleep(800)
        const after = counts()
        const d = { hover: after.hover - before.hover, click: after.click - before.click, syntheticClick: after.syntheticClick - before.syntheticClick }
        return d
      })()
    const native = this.step('pointer-native', 5, '鼠标：sendInputEvent', '', async (s) => {
      const d = await tryMode('native', s, '')
      this.record('pointerNative', { ...d, forwarder: { ...this.o.desktop.forwarder?.counts, buttonSource: this.o.desktop.forwarder?.buttonSource } })
      const raw = this.o.desktop.forwarder?.counts.rawEvents ?? 0
      s.detail = `页面收到真实悬停 ${d.hover} 次、点击 ${d.click} 次（按键：${raw > 0 ? `Raw Input 收到 ${raw} 条` : '轮询'}）`
      return d.hover > 0 && d.click >= 3
    })
    const synthetic = this.step('pointer-synthetic', 5, '鼠标：页面合成事件（兜底方式）', '', async (s) => {
      const d = await tryMode('synthetic', s, '再来一次（换了一种方式）：')
      this.record('pointerSynthetic', d)
      s.detail = `页面合成的点击 ${d.syntheticClick} 次`
      this.o.desktop.forwarder?.setMode(this.o.desktop.forwardMode)
      return d.syntheticClick >= 3
    })
    const blocked = this.step('pointer-blocked', 5, '鼠标：被别的窗口挡住时不转发', '', async (s) => {
      const before = counts()
      await this.ask(s, '把一个普通窗口（不要最大化）拖到盖住测试卡片的位置，在那个窗口上、卡片的位置点几下，然后点「做完了」。', 'done')
      await sleep(800)
      const after = counts()
      const leaked = after.click - before.click + (after.syntheticClick - before.syntheticClick)
      const menu = await this.ask(s, '把窗口挪开。在桌面空白处点右键：右键菜单还能正常弹出来吗？', 'yesno')
      this.record('pointerBlocked', { leakedClicks: leaked, rightClickMenu: menu })
      s.detail = `挡住时漏进来 ${leaked} 次点击；右键菜单${menu === 'yes' ? '正常' : '不正常'}`
      return leaked === 0 && menu === 'yes'
    })
    return [native, synthetic, blocked]
  }

  private batteryStep(): Step {
    return this.step('battery', 0, '电池供电 → 静态画面（模拟）', '', async (s) => {
      await this.o.desktop.setConfig({ fakeBattery: true })
      await sleep(3000)
      const st = this.o.desktop.monitor?.current
      const stats = await this.collect(3)
      await this.o.desktop.setConfig({ fakeBattery: false })
      await sleep(2000)
      const back = this.o.desktop.monitor?.current
      const fps = stats.length ? Math.max(...stats.map((x) => x.bgFps)) : null
      this.record('battery', { state: st, bgFpsMax: fps, back })
      s.detail = `模拟电池：${st?.play.state}（背景最高 ${fps ?? '—'} fps）；恢复交流电：${back?.play.state}`
      return st?.play.state === 'static' && (fps ?? 0) === 0 && back?.play.state === 'play'
    })
  }

  /** 做一个动作，然后看还嵌着没有、截图 */
  private robustStep(id: string, title: string, todo: string, optional = false, waitMs = 3000): Step {
    return this.step(id, 6, title, '', async (s) => {
      // 这一步把进程带崩了、看门狗重新拉起来以后接着做：动作已经做过了，直接看结果
      const resumed = this.resumedStep === id
      this.resumedStep = null
      const before = resumed ? (this.data[`${id}Before`] ?? null) : this.embedState()
      if (!resumed) {
        this.data[`${id}Before`] = before
        if (CRASHY.has(id)) this.writeResume(id)
        const a = await this.ask(s, todo + (optional ? '（可选：不想做就点「跳过」）' : ''), 'done')
        if (a === 'skip') {
          s.detail = '跳过'
          return null
        }
      }
      // 资源管理器重启后要等它把桌面建好、我们重嵌完
      let state = this.embedState()
      for (let t = 0; t < waitMs; t += 1000) {
        await sleep(1000)
        state = this.embedState()
        if (t >= 2000 && state.problems.length === 0 && state.mode !== 'none') break
      }
      const file = await this.shot(id)
      const seen = await this.ask(
        s,
        (resumed ? '程序刚才崩了，看门狗已经把它重新启动。' : '') + '现在桌面上还看得到岛屿画面、图标还在画面上面吗？',
        'yesno',
      )
      const relaunches = relaunchHistory(process.env).length
      this.record(id, { before, after: state, crashedAndRelaunched: resumed, relaunches, tree: this.shellTree(), lastEmbed: this.o.desktop.host?.lastEmbed ?? null, shot: file, userSees: seen })
      s.detail =
        (resumed ? `进程崩溃，看门狗重新启动（第 ${relaunches} 次）后：` : '') +
        `嵌入状态：${state.problems.length ? state.problems.join('、') : '正常'}；重嵌 ${state.stats?.reembeds ?? 0} 次、重建 ${state.stats?.recreated ?? 0} 次；你看到：${seen === 'yes' ? '正常' : '不正常'}`
      return state.problems.length === 0 && seen === 'yes'
    })
  }

  private step(id: string, item: number, title: string, todo: string, run: (s: Step) => Promise<boolean | null>): Step {
    const s: Step = { id, item, title, todo, ask: null, status: 'pending', detail: '', run: () => run(s) }
    return s
  }

  // —— Windows ——

  private windowsSteps(): Step[] {
    const embed = this.step('embed', 1, '嵌进壁纸层（窗口树判断布局）', '', async (s) => {
      const host = this.o.desktop.host
      const report = host?.lastEmbed ?? null
      this.record('embedFirst', report)
      const kind = report?.layout.kind
      const item = kind === 'classic' ? 2 : 1
      s.item = item
      s.title = kind === 'classic' ? '嵌进壁纸层：经典布局（Win10 / 23H2 及以前）' : '嵌进壁纸层：新版布局（Win11 24H2 起）'
      if (!report) {
        s.detail = `没有嵌入（模式 ${host?.mode}，${host?.fallbackReason ?? ''}）`
        return false
      }
      await this.shot(`embed_${report.variant}`)
      let seen = await this.ask(
        s,
        `程序判断：${kind === 'raised' ? '新版布局' : kind === 'classic' ? '经典布局' : kind}，校验${report.ok ? '通过' : `有问题（${report.problems.join('、')}）`}。\n看桌面：岛屿画面铺满主显示器、桌面图标在画面上面、能看到人物在动吗？`,
        'yesno',
      )
      const tried = [{ variant: report.variant, ok: report.ok, problems: report.problems, userSees: seen }]
      if (seen !== 'yes' && kind === 'raised' && host) {
        const other = report.variant === 'layered' ? 'plain' : 'layered'
        const r2 = await host.reembed(other, 'probe_variant')
        await this.shot(`embed_${other}`)
        seen = await this.ask(s, `换了一种窗口样式（${other === 'plain' ? '不分层' : '分层'}）重新嵌了一次。现在看得到画面、图标在上面吗？`, 'yesno')
        tried.push({ variant: other, ok: !!r2?.ok, problems: r2?.problems ?? ['missing'], userSees: seen })
        this.record('embedRetry', r2)
      }
      this.record('embedTried', tried)
      if (seen !== 'yes') this.record('embedTreeWhenInvisible', this.shellTree())
      s.detail = `${kind === 'raised' ? '新版' : kind === 'classic' ? '经典' : kind} 布局；${tried.map((t) => `${t.variant}：校验${t.ok ? '通过' : '不通过'}、你看到${t.userSees === 'yes' ? '正常' : '不正常'}`).join('；')}`
      return seen === 'yes'
    })
    return [
      this.envStep(),
      embed,
      this.videoStep(),
      this.occlusionStep(),
      ...this.pointerSteps(),
      this.robustStep('win-d', 'Win+D「显示桌面」', '按一次 Win+D（显示桌面），再按一次 Win+D（恢复窗口），然后点「做完了」。'),
      this.robustStep(
        'vdesktop',
        '切换虚拟桌面',
        '按 Ctrl+Win+D 新建并切到一个虚拟桌面，看一眼那边有没有岛屿；再按 Ctrl+Win+F4 关掉它（会回到原来的桌面），然后点「做完了」。',
      ),
      this.robustStep('lock', '锁屏再解锁', '按 Win+L 锁屏，再登录回来，然后点「做完了」。'),
      this.robustStep(
        'explorer',
        '资源管理器重启',
        '按 Ctrl+Shift+Esc 打开任务管理器 →「进程」里找到「Windows 资源管理器」→ 右键 →「重新启动」。任务栏和图标会消失几秒再回来；等图标回来后点「做完了」。',
        false,
        20_000,
      ),
      this.robustStep('scale', '改显示缩放', '打开 设置 → 系统 → 屏幕 →「缩放」，改一档（比如 100% → 125%），等画面稳定，再改回原来的值，然后点「做完了」。', true, 6000),
      this.batteryStep(),
    ]
  }

  // —— Mac ——

  private macSteps(): Step[] {
    const show = this.step('embed', 1, '贴在桌面层（type desktop）', '', async (s) => {
      await this.shot('desktop')
      const seen = await this.ask(s, '看桌面：岛屿画面铺满主显示器、桌面图标在画面上面、能看到人物在动吗？', 'yesno')
      this.record('embed', { mode: this.o.desktop.mode, userSees: seen })
      s.detail = `你看到：${seen === 'yes' ? '正常' : '不正常'}`
      return seen === 'yes'
    })
    return [
      this.envStep(),
      show,
      this.videoStep(),
      this.occlusionStep(),
      ...this.pointerSteps(),
      this.robustStep('spaces', '切换桌面空间', '按 Ctrl+→ 切到另一个桌面空间（没有的话先在调度中心里加一个），看一眼那边有没有岛屿，再按 Ctrl+← 切回来，然后点「做完了」。'),
      this.robustStep('lock', '锁屏再解锁', '按 Ctrl+Cmd+Q 锁屏，再登录回来，然后点「做完了」。'),
      this.robustStep('scale', '改显示分辨率', '打开 系统设置 → 显示器，换一档分辨率，等画面稳定再换回来，然后点「做完了」。', true, 6000),
      this.batteryStep(),
    ]
  }
}

/** Windows 的版本号、DisplayVersion（24H2 这种）、UBR：读注册表（只读） */
function windowsVersion(): Promise<{ build: string; displayVersion: string | null; ubr: number | null; product: string | null }> {
  return new Promise((resolve) => {
    execFile('reg', ['query', 'HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion'], { windowsHide: true }, (err, out) => {
      const get = (k: string) => (err ? null : (new RegExp(`^\\s*${k}\\s+REG_\\w+\\s+(.+)$`, 'm').exec(out)?.[1]?.trim() ?? null))
      const ubr = get('UBR')
      resolve({
        build: get('CurrentBuildNumber') ?? release().split('.').pop() ?? '',
        displayVersion: get('DisplayVersion'),
        ubr: ubr ? Number(ubr) : null,
        product: get('ProductName'),
      })
    })
  })
}

