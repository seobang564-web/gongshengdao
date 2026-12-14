<script setup lang="ts">
/**
 * 桌面页（12 号分支，ADR-008）：贴在桌面上的那个窗口的内容。没有左边栏和聊天，也没有键盘。
 *
 *   画面     13 号的分层播放器（player/ClipPlayer.ts）：背景 + 人物层（教室两层），按 cover 铺满、居中裁切；
 *            状态机在主进程，这里照主进程推的 reset / next 播，每换一段报 player:started。没有视频时是夜景静帧
 *   卡片     右上角的今日待办卡（复用 TodoCard），锚在工作区（避开任务栏 / 菜单栏），不跟视频一起裁
 *   播放状态 主进程判断（被挡住、全屏、锁屏 → 暂停；电池 → 静态），这里只照做：都是停在当前帧
 *   鼠标     主进程转发：native 时和普通窗口一样；synthetic 时主进程推坐标，desktop-input.ts 合成事件
 *   帧率计数 每秒报一次背景 / 人物层实际呈现的帧数、丢帧、rAF 次数、收到的鼠标事件和播放进度（SPEC-DS-3/10、窗口重建后接着播）
 * 验证模式下右上角换成测试卡片（按钮、勾选框、计数）。
 */
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import islandNight from '../assets/island_night.jpg'
import { PAUSE_REASON_TEXT, type DesktopLayout, type DesktopStats, type PlayState } from '@shared/desktop'
import type { PlayerCommand } from '@shared/player'
import TodoCard from '../components/TodoCard.vue'
import FinishDialog from '../components/FinishDialog.vue'
import RescheduleCard from '../components/RescheduleCard.vue'
import { ensureTodo, finishPrompt, reloadTodo } from '../todo'
import { pending } from '../reschedule'
import { startSyntheticPointer } from '../desktop-input'
import { ClipPlayer } from '../player/ClipPlayer'

const layout = ref<DesktopLayout | null>(null)
const play = ref<PlayState>({ state: 'play', reason: null })
const stageEl = ref<HTMLDivElement | null>(null)
/** 主进程说没有视频（或还没说）：显示静帧 */
const noVideo = ref(true)
let player: ClipPlayer | null = null

const cardStyle = computed(() => {
  const i = layout.value?.insets ?? { top: 0, right: 0 }
  return { top: `${i.top + 24}px`, right: `${i.right + 24}px`, maxHeight: `calc(100% - ${i.top + 48}px)` }
})

function ensurePlayer(): ClipPlayer | null {
  if (player || !stageEl.value) return player
  player = new ClipPlayer(stageEl.value, { report: (r) => void window.gsd.invoke('player:started', JSON.parse(JSON.stringify(r))).catch(() => {}) })
  player.setPlaying(play.value.state === 'play')
  ;(window as unknown as { __gsdPlayer?: ClipPlayer }).__gsdPlayer = player
  return player
}
function onPlayer(cmd: PlayerCommand) {
  if (cmd.kind === 'none') {
    noVideo.value = true
    player?.setPlaying(false)
    return
  }
  const p = ensurePlayer()
  if (cmd.kind === 'reset') {
    noVideo.value = false
    p?.setPlaying(play.value.state === 'play')
  }
  p?.apply(cmd)
}
watch(play, (p) => player?.setPlaying(p.state === 'play' && !noVideo.value))

// —— 帧率计数 ——
const fps = reactive<DesktopStats>({ bgFps: 0, overlayFps: null, dropped: 0, raf: 0, pointer: { hover: 0, click: 0, syntheticClick: 0 } })
const frameCount = { raf: 0 }
// 页面还在不在渲染：每秒只请求一次 rAF，回来了记 1（不能一直跑 rAF 循环——那会让 120 Hz 屏幕每秒合成 120 帧）
let rafId = 0
let statsTimer: number | undefined
function report() {
  cancelAnimationFrame(rafId)
  rafId = requestAnimationFrame(() => frameCount.raf++)
  fps.raf = frameCount.raf
  frameCount.raf = 0
  const stats: DesktopStats = JSON.parse(JSON.stringify(fps))
  if (player && !noVideo.value) {
    const p = player.progress()
    fps.bgFps = stats.bgFps = p.bgFps
    fps.overlayFps = stats.overlayFps = p.overlayFps
    fps.dropped = stats.dropped = p.dropped
    stats.player = p.progress
  } else {
    fps.bgFps = stats.bgFps = 0
    fps.overlayFps = stats.overlayFps = null
  }
  void window.gsd.invoke('desktop:stats', stats).catch(() => {})
}

// 收到的鼠标事件：真实的（sendInputEvent 送进来的 isTrusted = true）和页面合成的分开数，验证工具看哪种方式生效
function onOver(e: MouseEvent) {
  if (e.isTrusted && (e.target as HTMLElement).closest?.('[data-hover-probe]')) fps.pointer.hover++
}
function onClick(e: MouseEvent) {
  if (!(e.target as HTMLElement).closest?.('button, label, input')) return
  if (e.isTrusted) fps.pointer.click++
  else fps.pointer.syntheticClick++
}

/** 桌面上没有键盘：添加任务在主窗口里做 */
const openTodo = () => void window.gsd.invoke('desktop:openMain', '/todo').catch(() => {})

// —— 验证模式的测试卡片 ——
const probeClicks = ref(0)
const probeChecked = ref(false)

let offDesktop: (() => void) | undefined
let offEvent: (() => void) | undefined
let offChat: (() => void) | undefined
let stopSynthetic: (() => void) | undefined
const onResize = () => player?.resize(window.innerWidth, window.innerHeight)
onMounted(async () => {
  document.documentElement.classList.add('desktop-root')
  window.addEventListener('resize', onResize)
  window.addEventListener('mouseover', onOver, true)
  window.addEventListener('click', onClick, true)
  offDesktop = window.gsd.onDesktop((e) => {
    if (e.kind === 'layout') layout.value = e.layout
    else if (e.kind === 'state') play.value = e.play
    else if (e.kind === 'player') onPlayer(e.cmd)
  })
  stopSynthetic = startSyntheticPointer()
  // 别的窗口改了待办（聊天工具、主窗口）：重读
  offEvent = window.gsd.onEvent(() => void reloadTodo())
  offChat = window.gsd.onChatStream((e) => {
    if (e.kind === 'changed' && e.scopes.includes('todo')) void reloadTodo()
  })
  statsTimer = window.setInterval(report, 1000)
  try {
    const hello = await window.gsd.invoke('desktop:hello')
    layout.value = hello.layout
    play.value = hello.play
  } catch {
    // 主进程还没准备好：等它推 layout
  }
  try {
    // 窗口刚建好或被重建：冷启动，或者按主进程记的进度接着播
    for (const cmd of await window.gsd.invoke('player:hello')) onPlayer(cmd)
  } catch {
    // 没有播放器：静帧
  }
  await ensureTodo()
})
onBeforeUnmount(() => {
  window.removeEventListener('resize', onResize)
  window.removeEventListener('mouseover', onOver, true)
  window.removeEventListener('click', onClick, true)
  offDesktop?.()
  offEvent?.()
  offChat?.()
  stopSynthetic?.()
  cancelAnimationFrame(rafId)
  window.clearInterval(statsTimer)
  player?.destroy()
  player = null
})

const modeText = computed(() => ({ wallpaper: '壁纸层', 'mac-desktop': '桌面层', window: '普通窗口' })[layout.value?.mode ?? 'window'])
const stateText = computed(() => (play.value.state === 'play' ? '播放' : `${play.value.state === 'static' ? '静态' : '暂停'}（${PAUSE_REASON_TEXT[play.value.reason!]}）`))
</script>

<template>
  <div class="stage" data-smoke="desktop">
    <div ref="stageEl" class="layers" :class="{ hidden: noVideo }"></div>
    <img v-if="noVideo" class="still" :src="islandNight" alt="" />

    <div class="cards" :style="cardStyle" @mouseenter="reloadTodo">
      <section v-if="layout?.probe" class="card probe" data-hover-probe>
        <h3>测试卡片</h3>
        <p>鼠标停在上面时这张卡会变色。</p>
        <button type="button" class="btn leaf" data-smoke="probe-click" @click="probeClicks++">点我（{{ probeClicks }}）</button>
        <label class="check"><input v-model="probeChecked" type="checkbox" /> 勾选框（{{ probeChecked ? '已勾' : '没勾' }}）</label>
        <p class="counts">真实悬停 {{ fps.pointer.hover }} · 真实点击 {{ fps.pointer.click }} · 合成点击 {{ fps.pointer.syntheticClick }}</p>
      </section>
      <TodoCard v-else class="todo" @add="openTodo" />
    </div>

    <div v-if="layout?.debug" class="debug" aria-hidden="true">
      {{ modeText }} · {{ stateText }} · 背景 {{ fps.bgFps }} fps<template v-if="fps.overlayFps !== null"> · 人物 {{ fps.overlayFps }} fps</template> · 丢帧 {{ fps.dropped }} · 鼠标
      {{ layout.forward }}
    </div>

    <FinishDialog v-if="finishPrompt" :key="finishPrompt.taskId" v-bind="finishPrompt" @close="finishPrompt = null" />
    <RescheduleCard v-if="pending" :key="pending.id" />
  </div>
</template>

<style scoped>
.stage {
  position: fixed;
  inset: 0;
  overflow: hidden;
  background: #1d2a24;
  user-select: none;
}
.layers {
  position: absolute;
  inset: 0;
  z-index: 0;
  /* 播放器给视频设了 z-index（背景 1、人物 11…），不隔离的话会盖住后面的待办卡和帧率
     （Windows 复测 12-13 发现：卡片看不见、但点得到） */
  isolation: isolate;
  pointer-events: none;
}
.layers.hidden {
  visibility: hidden;
}
.layers :deep(video) {
  position: absolute;
  object-fit: fill;
  pointer-events: none;
}
.still {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  pointer-events: none;
}
.cards {
  position: absolute;
  z-index: 1;
  width: 360px;
  overflow: auto;
  display: grid;
  gap: 16px;
  align-content: start;
}
.todo {
  box-shadow: 0 10px 30px rgb(0 0 0 / 0.25);
}
.probe {
  display: grid;
  gap: 12px;
  padding: 20px;
  transition: background-color 0.15s;
}
.probe:hover,
.probe.gsd-hover {
  background: var(--leaf);
}
.probe h3 {
  font-size: 17px;
}
.probe p {
  color: var(--ink-2);
  font-size: 13px;
}
.check {
  display: flex;
  gap: 8px;
  align-items: center;
}
.counts {
  font-variant-numeric: tabular-nums;
}
.debug {
  position: absolute;
  z-index: 1;
  left: 12px;
  bottom: calc(v-bind('`${layout?.insets.bottom ?? 0}px`') + 12px);
  padding: 4px 10px;
  border-radius: 8px;
  background: rgb(0 0 0 / 0.55);
  color: #fff;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  pointer-events: none;
}
</style>
