<script setup lang="ts">
/**
 * 桌面页（12 号分支，ADR-008）：贴在桌面上的那个窗口的内容。没有左边栏和聊天，也没有键盘。
 *
 *   画面     13 号的分层播放器（player/ClipPlayer.ts）：背景 + 人物层（教室两层），按 cover 铺满、居中裁切；
 *            状态机在主进程，这里照主进程推的 reset / next 播，每换一段报 player:started。没有视频时是夜景静帧
 *   卡片     今日课程卡 + 今日待办卡（复用 TodayCourses、TodoCard），锚在工作区的一个角（14 号：右上 / 右下 / 左上 / 左下可选，
 *            避开桌面图标），不跟视频一起裁；可以收起成一枚小标签；日程到了「睡觉」换成晚安卡
 *   浮层     14 号：「整个写完了吗」、重排确认卡、点人物的输入条弹在桌面图标上面的浮层窗口里（壁纸层在图标下面、没有键盘）；
 *            普通窗口模式下确认框还在页面里弹
 *   人物     14 号：点人物（看那几个像素透不透明）弹输入条；回复、人物先开口的话在头顶气泡里流式显示；
 *            人物不在画面上（木屋里藏着、换场景中）时气泡放在卡片旁边
 *   播放状态 主进程判断（被挡住、全屏、锁屏 → 暂停；电池 → 静态），这里只照做：都是停在当前帧
 *   鼠标     主进程转发：native 时和普通窗口一样；synthetic 时主进程推坐标，desktop-input.ts 合成事件
 *   帧率计数 每秒报一次背景 / 人物层实际呈现的帧数、丢帧、rAF 次数、收到的鼠标事件和播放进度（SPEC-DS-3/10、窗口重建后接着播）
 * 验证模式下右上角换成测试卡片（按钮、勾选框、计数）。
 */
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import islandNight from '../assets/island_night.jpg'
import { PAUSE_REASON_TEXT, type DesktopLayout, type DesktopStats, type PlayState, type PopupAnchor, type PopupClosed } from '@shared/desktop'
import type { LayerId, PlayerCommand, PlayerEventKind } from '@shared/player'
import { PERSONAS, type PersonaId } from '@shared/chat'
import type { DayFlowView } from '@shared/dayflow'
import TodoCard from '../components/TodoCard.vue'
import TodayCourses from '../components/TodayCourses.vue'
import GoodnightCard from '../components/GoodnightCard.vue'
import FinishDialog from '../components/FinishDialog.vue'
import RescheduleCard from '../components/RescheduleCard.vue'
import { ensureTodo, finishPrompt, reloadTodo, todayView } from '../todo'
import { ensureTimetable, reloadTimetable } from '../timetable'
import { pending, settleFromElsewhere } from '../reschedule'
import { bubble, currentPersona, onBubbleStream } from '../desktop-bubble'
import { startSyntheticPointer } from '../desktop-input'
import { ClipPlayer, type Figure } from '../player/ClipPlayer'

const layout = ref<DesktopLayout | null>(null)
const play = ref<PlayState>({ state: 'play', reason: null })
const stageEl = ref<HTMLDivElement | null>(null)
/** 主进程说没有视频（或还没说）：显示静帧 */
const noVideo = ref(true)
let player: ClipPlayer | null = null

const corner = computed(() => layout.value?.corner ?? 'tr')
const collapsed = computed(() => layout.value?.collapsed === true)
const cardStyle = computed(() => {
  const i = layout.value?.insets ?? { top: 0, right: 0, bottom: 0, left: 0 }
  const c = corner.value
  const st: Record<string, string> = { maxHeight: `calc(100% - ${i.top + i.bottom + 48}px)` }
  if (c[0] === 't') st.top = `${i.top + 24}px`
  else st.bottom = `${i.bottom + 24}px`
  if (c[1] === 'r') st.right = `${i.right + 24}px`
  else st.left = `${i.left + 24}px`
  return st
})
const cardsEl = ref<HTMLElement | null>(null)
const setCards = (patch: { collapsed?: boolean }) => void window.gsd.invoke('desktop:cards', patch).catch(() => {})
const leftCount = computed(() => (todayView.value?.blocks ?? []).filter((b) => b.status !== 'done').length)

// —— 一天的日程状态（14 号）：睡觉时换晚安卡、不弹主动消息的气泡 ——
const day = ref<DayFlowView | null>(null)
const asleep = computed(() => day.value?.state === 'sleep')
async function reloadDay() {
  try {
    day.value = await window.gsd.invoke('dayflow:get')
  } catch {
    // 拿不到就当没有
  }
}
// 进晚安模式时再读一遍课表和待办：晚安卡上的「明天第一节」要是最新的（Windows 12-14 复测发现显示过旧的）
watch(asleep, (a) => {
  if (!a) return
  void reloadTimetable()
  void reloadTodo()
})

// —— 浮层（14 号）：贴桌面时确认框弹在桌面图标上面 ——
function cardsAnchor(): PopupAnchor {
  const r = cardsEl.value?.getBoundingClientRect() ?? new DOMRect(window.innerWidth - 400, 40, 360, 200)
  return { x: r.left, y: r.top, width: r.width, height: Math.min(r.height, 240), side: corner.value[1] === 'r' ? 'left' : 'right' }
}
const usePopups = computed(() => layout.value?.popups === true)
watch(finishPrompt, (f) => {
  if (!f || !usePopups.value) return
  void window.gsd.invoke('desktop:popup', { kind: 'finish', taskId: f.taskId, title: f.title }, cardsAnchor()).catch(() => {})
  finishPrompt.value = null
})
watch(pending, (p) => {
  if (!p || !usePopups.value) return
  void window.gsd.invoke('desktop:popup', { kind: 'reschedule', proposal: JSON.parse(JSON.stringify(p)) }, cardsAnchor()).catch(() => void settleFromElsewhere('closed'))
})
function onPopupClosed(c: PopupClosed) {
  if (c.kind === 'reschedule') void settleFromElsewhere(c.result)
  if (c.kind === 'chat') chatOpen.value = null
  void reloadTodo()
}
/** 输入条开着（回复显示在输入条里，头顶不再弹，免得被输入条盖住——Windows 12-14 复测） */
const chatOpen = ref<PersonaId | null>(null)

// —— 事件提示（14 号）：人物不在画面上 / 正在上课没法反应时，卡片下面提示 5 秒 ——
const NOTICE_TEXT: Record<PlayerEventKind, (t: string) => string> = {
  reminder: (t) => (t ? `提醒：${t}` : '有一条提醒'),
  task_done: (t) => (t ? `完成了「${t}」` : '完成了一项'),
  deadline_risk: (t) => (t ? `「${t}」有截止风险` : '有作业有截止风险'),
}
const notice = ref<string | null>(null)
let noticeTimer: number | undefined
function showNotice(event: PlayerEventKind, title: string) {
  notice.value = NOTICE_TEXT[event](title)
  window.clearTimeout(noticeTimer)
  noticeTimer = window.setTimeout(() => (notice.value = null), 5000)
}

// —— 点人物、头顶气泡（14 号） ——
const figures = ref<Partial<Record<LayerId, Figure | null>>>({})
const hoverLayer = ref<LayerId | null>(null)
const personaOf = (layer: LayerId): PersonaId => (layer === 'teacher' ? 'teacher' : 'elaina')
function layerOf(p: PersonaId): LayerId {
  return p === 'teacher' ? 'teacher' : 'elaina'
}
function figureOf(p: PersonaId): Figure | null {
  const f = figures.value[layerOf(p)] ?? null
  // 老师只在教室里；伊蕾娜在哪个场景都是 elaina 层
  return f
}
let figTimer: number | undefined
function refreshFigures() {
  if (!player || noVideo.value) {
    figures.value = {}
    return
  }
  figures.value = { elaina: player.figure('elaina'), teacher: player.figure('teacher') }
}
let lastHover = 0
function onMove(e: MouseEvent) {
  if (!player || noVideo.value) return
  const t = performance.now()
  if (t - lastHover < 100) return
  lastHover = t
  if ((e.target as HTMLElement).closest?.('.cards, .bubble, .debug')) {
    hoverLayer.value = null
    return
  }
  hoverLayer.value = player.hitTest(e.clientX, e.clientY)
}
function onStageClick(e: MouseEvent) {
  if (!player || noVideo.value) return
  if ((e.target as HTMLElement).closest?.('.cards, .bubble, .debug')) return
  const layer = player.hitTest(e.clientX, e.clientY)
  if (!layer) return
  openChat(personaOf(layer))
}
function openChat(persona: PersonaId) {
  const f = figureOf(persona)
  const anchor: PopupAnchor = f ? { x: f.x - 40, y: f.top - 8, width: 80, height: 8, side: 'above' } : { ...cardsAnchor(), side: corner.value[0] === 't' ? 'below' : 'above' }
  chatOpen.value = persona
  void window.gsd.invoke('desktop:popup', { kind: 'chat', persona }, anchor).catch(() => (chatOpen.value = null))
}
const hoverName = computed(() => (hoverLayer.value ? PERSONAS[personaOf(hoverLayer.value)].name : ''))
const hoverFig = computed(() => (hoverLayer.value ? (figures.value[hoverLayer.value] ?? null) : null))
const hoverStyle = computed(() => (hoverFig.value ? { left: `${hoverFig.value.x}px`, top: `${hoverFig.value.top - 10}px` } : null))

/** 气泡：睡觉时人物先开口的不弹（晚安模式）；人物在画面上 → 头顶，不在 → 卡片旁边 */
const shownBubble = computed(() => {
  const b = bubble.value
  if (!b || (asleep.value && b.proactive)) return null
  // 输入条开着时这个人物的话在输入条里显示
  if (chatOpen.value === b.persona) return null
  return b
})
const bubbleFig = computed(() => (shownBubble.value ? figureOf(shownBubble.value.persona) : null))
const bubbleStyle = computed(() => {
  const f = bubbleFig.value
  if (f) return { left: `${f.x}px`, top: `${Math.max(12, f.top - 14)}px` }
  return null
})
const bubbleName = computed(() => (shownBubble.value ? PERSONAS[shownBubble.value.persona].name : ''))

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
  if (cmd.kind === 'notice') {
    showNotice(cmd.event, cmd.title)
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
  window.addEventListener('mousemove', onMove, true)
  window.addEventListener('click', onStageClick)
  offDesktop = window.gsd.onDesktop((e) => {
    if (e.kind === 'layout') layout.value = e.layout
    else if (e.kind === 'state') play.value = e.play
    else if (e.kind === 'player') onPlayer(e.cmd)
    else if (e.kind === 'popup') onPopupClosed(e.closed)
    else if (e.kind === 'popup-open') chatOpen.value = e.popup === 'chat' ? e.persona : null
  })
  stopSynthetic = startSyntheticPointer()
  // 别的窗口改了待办（聊天工具、主窗口）：重读；日程状态变了：换卡片
  offEvent = window.gsd.onEvent((e) => {
    if (e.type === 'schedule_state') void reloadDay()
    else void reloadTodo()
  })
  offChat = window.gsd.onChatStream((e) => {
    if (e.kind === 'changed') {
      if (e.scopes.includes('todo')) void reloadTodo()
      if (e.scopes.includes('timetable')) void reloadTimetable()
      return
    }
    onBubbleStream(e)
  })
  statsTimer = window.setInterval(report, 1000)
  figTimer = window.setInterval(refreshFigures, 500)
  void window.gsd
    .invoke('persona:get')
    .then((p) => (currentPersona.value = p.current))
    .catch(() => {})
  void reloadDay()
  void ensureTimetable()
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
  window.removeEventListener('mousemove', onMove, true)
  window.removeEventListener('click', onStageClick)
  window.clearInterval(figTimer)
  window.clearTimeout(noticeTimer)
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
  <div class="stage" :class="{ 'on-figure': hoverLayer }" data-smoke="desktop">
    <div ref="stageEl" class="layers" :class="{ hidden: noVideo }"></div>
    <img v-if="noVideo" class="still" :src="islandNight" alt="" />

    <div ref="cardsEl" class="cards" :class="[`at-${corner}`, { collapsed }]" :style="cardStyle" data-smoke="desktop-cards" @mouseenter="reloadTodo">
      <button v-if="collapsed && !layout?.probe" type="button" class="pill card" data-smoke="cards-expand" @click="setCards({ collapsed: false })">
        今日<template v-if="leftCount"> · {{ leftCount }} 段没勾</template>
      </button>
      <section v-if="layout?.probe" class="card probe" data-hover-probe>
        <h3>测试卡片</h3>
        <p>鼠标停在上面时这张卡会变色。</p>
        <button type="button" class="btn leaf" data-smoke="probe-click" @click="probeClicks++">点我（{{ probeClicks }}）</button>
        <label class="check"><input v-model="probeChecked" type="checkbox" /> 勾选框（{{ probeChecked ? '已勾' : '没勾' }}）</label>
        <p class="counts">真实悬停 {{ fps.pointer.hover }} · 真实点击 {{ fps.pointer.click }} · 合成点击 {{ fps.pointer.syntheticClick }}</p>
      </section>
      <template v-else-if="!collapsed">
        <div class="bar">
          <span v-if="asleep" class="where">晚安模式</span>
          <span v-else></span>
          <button type="button" class="mini" title="收起卡片（托盘「卡片位置」可以换角）" data-smoke="cards-collapse" @click="setCards({ collapsed: true })">收起</button>
        </div>
        <GoodnightCard v-if="asleep" class="todo" />
        <template v-else>
          <TodayCourses class="todo" />
          <TodoCard class="todo" @add="openTodo" />
        </template>
      </template>
      <p v-if="notice" class="notice card" role="status" data-smoke="desktop-notice">{{ notice }}</p>
      <div v-if="shownBubble && !bubbleStyle" class="side-bubble card" data-smoke="side-bubble">
        <strong>{{ bubbleName }}</strong>
        <p>{{ shownBubble.text || '…' }}</p>
      </div>
    </div>

    <div v-if="shownBubble && bubbleStyle" class="bubble" :class="{ done: shownBubble.done }" :style="bubbleStyle" aria-live="polite" data-smoke="head-bubble">
      <p>{{ shownBubble.text || '…' }}</p>
    </div>
    <div v-else-if="hoverStyle" class="hover-tip" :style="hoverStyle" aria-hidden="true">和{{ hoverName }}聊天</div>

    <div v-if="layout?.debug" class="debug" :class="{ right: corner === 'bl' }" aria-hidden="true">
      {{ modeText }} · {{ stateText }} · 背景 {{ fps.bgFps }} fps<template v-if="fps.overlayFps !== null"> · 人物 {{ fps.overlayFps }} fps</template> · 丢帧 {{ fps.dropped }} · 鼠标
      {{ layout.forward }}
    </div>

    <template v-if="!usePopups">
      <FinishDialog v-if="finishPrompt" :key="finishPrompt.taskId" v-bind="finishPrompt" @close="finishPrompt = null" />
      <RescheduleCard v-if="pending" :key="pending.id" />
    </template>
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
.cards.at-bl,
.cards.at-br {
  align-content: end;
}
.cards.collapsed {
  width: auto;
  justify-items: end;
}
.cards.at-tl.collapsed,
.cards.at-bl.collapsed {
  justify-items: start;
}
.todo {
  box-shadow: 0 10px 30px rgb(0 0 0 / 0.25);
}
.bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 4px;
  margin-bottom: -8px;
}
.where {
  padding: 2px 10px;
  border-radius: 999px;
  background: rgb(0 0 0 / 0.35);
  color: #fff;
  font-size: 12px;
}
.mini {
  padding: 2px 12px;
  font: inherit;
  font-size: 12px;
  color: var(--ink);
  background: var(--bg);
  border: 1.5px solid var(--line-strong);
  border-radius: 999px;
  cursor: pointer;
}
.pill {
  padding: 8px 16px;
  font: inherit;
  font-weight: 700;
  color: var(--ink);
  cursor: pointer;
  box-shadow: 0 10px 30px rgb(0 0 0 / 0.25);
}
.notice,
.side-bubble {
  padding: 10px 14px;
  font-size: 14px;
  box-shadow: 0 10px 30px rgb(0 0 0 / 0.25);
  animation: rise 0.3s var(--ease-out);
}
.side-bubble {
  display: grid;
  gap: 4px;
}
.side-bubble p {
  white-space: pre-wrap;
  display: -webkit-box;
  -webkit-line-clamp: 4;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.stage.on-figure {
  cursor: pointer;
}
.bubble,
.hover-tip {
  position: absolute;
  z-index: 2;
  transform: translate(-50%, -100%);
  pointer-events: none;
}
.bubble {
  max-width: 340px;
  padding: 10px 14px;
  color: var(--ink);
  background: var(--bg);
  border: 1.5px solid var(--line-strong);
  border-radius: 16px;
  box-shadow: 0 10px 30px rgb(0 0 0 / 0.25);
  font-size: 14px;
  line-height: 1.5;
  animation: rise 0.3s var(--ease-out);
}
.bubble::after {
  content: '';
  position: absolute;
  left: 50%;
  bottom: -8px;
  width: 14px;
  height: 14px;
  background: var(--bg);
  border-right: 1.5px solid var(--line-strong);
  border-bottom: 1.5px solid var(--line-strong);
  transform: translateX(-50%) rotate(45deg);
}
.bubble p {
  white-space: pre-wrap;
  /* 最多三行：长回复显示最后说的那一截看不全，完整的在主窗口聊天里 */
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
/* 说完 7.4 秒后淡出（8 秒时计时器拿掉）。减弱动态效果时不淡出：全局规则会把延迟清零、马上变透明（Windows 12-15 复测），只靠计时器拿掉 */
@media (prefers-reduced-motion: no-preference) {
  .bubble.done {
    animation:
      rise 0.3s var(--ease-out),
      bubble-out 0.6s ease-in 7.4s forwards;
  }
}
@keyframes bubble-out {
  to {
    opacity: 0;
  }
}
.hover-tip {
  padding: 3px 10px;
  border-radius: 999px;
  background: rgb(0 0 0 / 0.55);
  color: #fff;
  font-size: 12px;
  white-space: nowrap;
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
/* 卡片在左下时帧率挪到右下，不叠在一起（Windows 12-14 复测） */
.debug.right {
  left: auto;
  right: 12px;
}
</style>
