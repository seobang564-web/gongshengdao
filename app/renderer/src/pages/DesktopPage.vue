<script setup lang="ts">
/**
 * 桌面页（12 号分支，ADR-008）：贴在桌面上的那个窗口的内容。没有左边栏和聊天，也没有键盘。
 *
 *   画面     背景视频 + 透明人物层，按 cover 铺满、居中裁切；没有视频时是夜景静帧。完整的播放器、状态机是 13 号
 *   卡片     右上角的今日待办卡（复用 TodoCard），锚在工作区（避开任务栏 / 菜单栏），不跟视频一起裁
 *   播放状态 主进程判断（被挡住、全屏、锁屏 → 暂停；电池 → 静态），这里只照做
 *   鼠标     主进程转发：native 时和普通窗口一样；synthetic 时主进程推坐标，desktop-input.ts 合成事件
 *   帧率计数 每秒报一次背景 / 人物层实际呈现的帧数、丢帧、rAF 次数、收到的鼠标事件（SPEC-DS-10、验证工具）
 * 验证模式下右上角换成测试卡片（按钮、勾选框、计数）。
 */
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import islandNight from '../assets/island_night.jpg'
import { coverFit, PAUSE_REASON_TEXT, type DesktopLayout, type DesktopStats, type PlayState } from '@shared/desktop'
import TodoCard from '../components/TodoCard.vue'
import FinishDialog from '../components/FinishDialog.vue'
import RescheduleCard from '../components/RescheduleCard.vue'
import { ensureTodo, finishPrompt, reloadTodo } from '../todo'
import { pending } from '../reschedule'
import { startSyntheticPointer } from '../desktop-input'

const layout = ref<DesktopLayout | null>(null)
const play = ref<PlayState>({ state: 'play', reason: null })
const bg = ref<HTMLVideoElement | null>(null)
const overlayEls = ref<HTMLVideoElement[]>([])
const size = reactive({ width: window.innerWidth, height: window.innerHeight })

const media = computed(() => layout.value?.media ?? null)
/** 视频放不放：有视频、不是电池静态 */
const showVideo = computed(() => !!media.value && play.value.state !== 'static')
const fit = computed(() => coverFit(size, media.value ? { width: media.value.width, height: media.value.height } : { width: 2560, height: 1440 }))
const overlayStyle = (o: { x: number; y: number; w: number; h: number }) => {
  const f = fit.value
  return { left: `${f.x + o.x * f.scale}px`, top: `${f.y + o.y * f.scale}px`, width: `${o.w * f.scale}px`, height: `${o.h * f.scale}px` }
}
const cardStyle = computed(() => {
  const i = layout.value?.insets ?? { top: 0, right: 0 }
  return { top: `${i.top + 24}px`, right: `${i.right + 24}px`, maxHeight: `calc(100% - ${i.top + 48}px)` }
})

function videos(): HTMLVideoElement[] {
  return [bg.value, ...overlayEls.value].filter((v): v is HTMLVideoElement => !!v)
}
function applyPlay() {
  for (const v of videos()) {
    if (play.value.state === 'play') void v.play().catch(() => {})
    else v.pause()
  }
}
watch([play, showVideo], applyPlay, { flush: 'post' })

// —— 帧率计数 ——
const fps = reactive<DesktopStats>({ bgFps: 0, overlayFps: null, dropped: 0, raf: 0, pointer: { hover: 0, click: 0, syntheticClick: 0 } })
const frameCount = { bg: 0, overlay: 0, raf: 0 }
const watched = new WeakSet<HTMLVideoElement>()
function countFrames(v: HTMLVideoElement, key: 'bg' | 'overlay') {
  if (watched.has(v)) return
  watched.add(v)
  const onFrame = () => {
    frameCount[key]++
    v.requestVideoFrameCallback(onFrame)
  }
  v.requestVideoFrameCallback(onFrame)
}
watch(
  [bg, overlayEls],
  () => {
    if (bg.value) countFrames(bg.value, 'bg')
    for (const o of overlayEls.value) countFrames(o, 'overlay')
    applyPlay()
  },
  { flush: 'post', deep: true },
)
// 页面还在不在渲染：每秒只请求一次 rAF，回来了记 1（不能一直跑 rAF 循环——那会让 120 Hz 屏幕每秒合成 120 帧）
let rafId = 0
let statsTimer: number | undefined
function report() {
  cancelAnimationFrame(rafId)
  rafId = requestAnimationFrame(() => frameCount.raf++)
  fps.bgFps = frameCount.bg
  fps.overlayFps = overlayEls.value.length ? frameCount.overlay : null
  fps.raf = frameCount.raf
  fps.dropped = videos().reduce((n, v) => n + (v.getVideoPlaybackQuality?.().droppedVideoFrames ?? 0), 0)
  frameCount.bg = frameCount.overlay = frameCount.raf = 0
  void window.gsd.invoke('desktop:stats', JSON.parse(JSON.stringify(fps)) as DesktopStats).catch(() => {})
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
const onResize = () => {
  size.width = window.innerWidth
  size.height = window.innerHeight
}
onMounted(async () => {
  document.documentElement.classList.add('desktop-root')
  window.addEventListener('resize', onResize)
  window.addEventListener('mouseover', onOver, true)
  window.addEventListener('click', onClick, true)
  offDesktop = window.gsd.onDesktop((e) => {
    if (e.kind === 'layout') layout.value = e.layout
    else if (e.kind === 'state') play.value = e.play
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
})

const modeText = computed(() => ({ wallpaper: '壁纸层', 'mac-desktop': '桌面层', window: '普通窗口' })[layout.value?.mode ?? 'window'])
const stateText = computed(() => (play.value.state === 'play' ? '播放' : `${play.value.state === 'static' ? '静态' : '暂停'}（${PAUSE_REASON_TEXT[play.value.reason!]}）`))
</script>

<template>
  <div class="stage" data-smoke="desktop">
    <template v-if="showVideo && media">
      <video ref="bg" class="bg" :src="media.bg" :style="{ left: `${fit.x}px`, top: `${fit.y}px`, width: `${fit.width}px`, height: `${fit.height}px` }" muted loop playsinline autoplay></video>
      <video
        v-for="(o, i) in media.overlays"
        :key="o.src"
        :ref="(el) => el && (overlayEls[i] = el as HTMLVideoElement)"
        class="overlay"
        :src="o.src"
        :style="overlayStyle(o)"
        muted
        loop
        playsinline
        autoplay
      ></video>
    </template>
    <img v-else class="still" :src="islandNight" alt="" />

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
.bg,
.overlay {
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
