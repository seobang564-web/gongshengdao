<script setup lang="ts">
/**
 * 「我的岛屿」：今天的日期、岛屿画面、今日安排。
 *
 * 现在接上的：日期（跨天自动变）、岛屿画面全屏、两个按钮的跳转、今日安排里的课（课表，2 号分支）
 * 和今天排好的任务阶段（排程，4、5 号分支；勾选在「今日待办」里）。
 * 岛屿画面（13 号分支）：当前时段的背景 + 站着待机的伊蕾娜（player:home），简单循环播放，不跑状态机
 * （完整的在桌面上）；两个视频怎么保持同步见 player/SyncLoop.ts；主窗口藏起来、最小化时暂停。没有视频时是夜景静帧。
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import islandNight from '../assets/island_night.jpg'
import AppIcon from '../components/AppIcon.vue'
import LeafSprig from '../components/LeafSprig.vue'
import ReminderBar from '../components/ReminderBar.vue'
import { minClock } from '@shared/schedule'
import type { HomeMedia, IslandTime } from '@shared/player'
import { SyncLoop } from '../player/SyncLoop'
import { timetableVersion, today as todayStr } from '../timetable'
import { ensureTodo, reloadTodo, todayView } from '../todo'

/** 今日安排里的一项。kind 决定圆点的颜色：课 / 普通任务 / 作业 */
interface AgendaItem {
  time: string
  title: string
  kind: 'class' | 'task' | 'homework' | 'event'
  done?: boolean
}

const WEEKDAYS = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六']

const now = ref(new Date())
const today = computed(() => `${now.value.getMonth() + 1}月${now.value.getDate()}日 · ${WEEKDAYS[now.value.getDay()]}`)
// 窗口可能一直开着过夜：每分钟看一眼，到了第二天日期跟着变
let timer: number | undefined
onMounted(() => {
  timer = window.setInterval(() => {
    const t = new Date()
    if (t.getDate() !== now.value.getDate()) now.value = t
  }, 60_000)
})
onBeforeUnmount(() => window.clearInterval(timer))

// 今日安排：课按课表和周次算（timetable:day），任务是今天排好的阶段（todo:today）
const classes = ref<AgendaItem[]>([])
watch(
  [todayStr, timetableVersion],
  async () => {
    try {
      const day = await window.gsd.invoke('timetable:day', todayStr.value)
      classes.value = day.courses.map((c) => ({ time: c.start, title: c.name, kind: 'class' }))
    } catch {
      classes.value = []
    }
  },
  { immediate: true },
)
// 每次回到首页都重读一次（别的页、聊天可能改过任务）
onMounted(() => void ensureTodo().then(reloadTodo))
const tasks = computed<AgendaItem[]>(() =>
  todayView.value?.date === todayStr.value
    ? todayView.value.blocks.map((b) => ({
        time: minClock(b.startMin),
        title: b.title,
        kind: b.kind === 'homework' ? 'homework' : 'task',
        done: b.status === 'done',
      }))
    : [],
)
// 今天的临时活动（6 号分支）
const events = computed<AgendaItem[]>(() =>
  todayView.value?.date === todayStr.value ? todayView.value.events.map((x) => ({ time: x.start, title: x.title, kind: 'event' })) : [],
)
const agenda = computed(() => [...classes.value, ...events.value, ...tasks.value].sort((a, b) => a.time.localeCompare(b.time)))

const scene = ref<HTMLElement | null>(null)
const isFullscreen = ref(false)
function toggleFullscreen() {
  if (document.fullscreenElement) void document.exitFullscreen()
  else void scene.value?.requestFullscreen()
}
function onFullscreenChange() {
  isFullscreen.value = document.fullscreenElement === scene.value
}
onMounted(() => document.addEventListener('fullscreenchange', onFullscreenChange))
onBeforeUnmount(() => document.removeEventListener('fullscreenchange', onFullscreenChange))

// —— 岛屿画面 ——
const home = ref<HomeMedia | null>(null)
const HOME_TIME: Record<IslandTime, string> = { morning: '清晨', noon: '午后', night: '夜景' }
const bgVideo = ref<HTMLVideoElement | null>(null)
const charVideo = ref<HTMLVideoElement | null>(null)
const pct = (v: number, of: number) => `${(v / of) * 100}%`
const overlayStyle = computed(() => {
  const h = home.value
  if (!h?.overlay) return {}
  const o = h.overlay
  return { left: pct(o.x, h.width), top: pct(o.y, h.height), width: pct(o.w, h.width), height: pct(o.h, h.height) }
})
async function loadHome() {
  try {
    const h = await window.gsd.invoke('player:home')
    if (h?.bg !== home.value?.bg || h?.overlay?.src !== home.value?.overlay?.src) home.value = h
  } catch {
    home.value = null
  }
}
// 两个视频都是 192 帧，一直同步着播；换了时段两个 <video> 都重建（见模板的 :key），重新对齐
const sync = new SyncLoop(() => document.visibilityState === 'visible')
watch([bgVideo, charVideo], (els) => sync.use(els.filter((v) => v !== null)), { flush: 'post' })
const step = () => sync.step()
const videoEvents = { canplay: step, seeked: step, ended: step, error: step }
const onVisibility = () => sync.visibilityChanged()
let homeTimer: number | undefined
onMounted(() => {
  void loadHome()
  // 时段变了（11 点、17 点）换视频；视频目录改了也跟着变
  homeTimer = window.setInterval(() => void loadHome(), 60_000)
  document.addEventListener('visibilitychange', onVisibility)
})
onBeforeUnmount(() => {
  window.clearInterval(homeTimer)
  document.removeEventListener('visibilitychange', onVisibility)
})
</script>

<template>
  <section class="page home">
    <header class="page-head">
      <div class="page-title">
        <LeafSprig />
        <div>
          <h1 tabindex="-1">我的岛屿</h1>
          <p class="sub">{{ today }}</p>
        </div>
      </div>
      <RouterLink class="btn" to="/timetable"><AppIcon name="import" />导入课表</RouterLink>
    </header>

    <figure ref="scene" class="scene">
      <div v-if="home" :key="`${home.bg}|${home.overlay?.src}`" class="frame" role="img" :aria-label="`岛屿${HOME_TIME[home.time]}：木屋、石板小路、篝火和拱桥`">
        <video ref="bgVideo" :src="home.bg" muted playsinline preload="auto" data-smoke="home-video" v-on="videoEvents"></video>
        <video v-if="home.overlay" ref="charVideo" class="char" :src="home.overlay.src" :style="overlayStyle" muted playsinline preload="auto" data-smoke="home-video" v-on="videoEvents"></video>
      </div>
      <img v-else :src="islandNight" alt="岛屿夜景：亮着灯的木屋、石板小路、篝火和拱桥" />
      <figcaption><AppIcon name="image" />岛屿{{ home ? HOME_TIME[home.time] : '夜景' }}</figcaption>
      <button type="button" :aria-label="isFullscreen ? '退出全屏' : '全屏看岛屿'" @click="toggleFullscreen">
        <AppIcon :name="isFullscreen ? 'shrink' : 'expand'" />
      </button>
    </figure>

    <div class="section-head">
      <div class="section-title">
        <LeafSprig />
        <h2>今日安排</h2>
      </div>
      <RouterLink class="btn leaf" to="/todo"><AppIcon name="plus" />添加任务</RouterLink>
    </div>

    <ReminderBar :limit="2" />
    <ol v-if="agenda.length" class="agenda card">
      <li v-for="(item, i) in agenda" :key="`${i}-${item.time}-${item.title}`" :class="[item.kind, { done: item.done }]">
        <span class="dot" aria-hidden="true"></span>
        <time>{{ item.time }}</time>
        <span class="what">{{ item.title }}</span>
      </li>
    </ol>
    <p v-else class="agenda card empty">今天没有课，也还没有排好的任务。</p>
  </section>
</template>

<style scoped>
.home {
  display: flex;
  flex-direction: column;
  min-height: 100%;
}

/* —— 岛屿画面 —— */
.scene {
  position: relative;
  /* 设计稿里画面的比例；窗口变宽时跟着变大 */
  aspect-ratio: 911 / 495;
  border-radius: 14px;
  overflow: hidden;
  background: #0d1320;
  margin-bottom: 21px;
  animation: rise 0.5s var(--ease-out) both;
}
/* 16:9 的画面按宽铺满、上下居中裁掉一点（和桌面上的 cover 一样） */
.scene .frame {
  position: absolute;
  left: 0;
  top: 50%;
  width: 100%;
  aspect-ratio: 16 / 9;
  translate: 0 -50%;
  transition: transform 1.2s var(--ease-out);
}
.frame video {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: fill;
}
.frame video.char {
  inset: auto;
}
.scene:hover .frame {
  transform: scale(1.025);
}
.scene img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  transition: transform 1.2s var(--ease-out);
}
/* 鼠标移上去，画面很慢地推近一点 */
.scene:hover img {
  transform: scale(1.025);
}
.scene:fullscreen {
  border-radius: 0;
}
.scene:fullscreen img {
  object-fit: contain;
}
.scene figcaption,
.scene button {
  position: absolute;
  bottom: 12px;
  display: flex;
  align-items: center;
  height: 33px;
  color: #f4f3ef;
  background: rgb(38 38 44 / 0.72);
  border: 0;
  border-radius: 7px;
}
.scene figcaption {
  left: 15px;
  gap: 8px;
  padding: 0 12px 0 10px;
  font-size: 15.5px;
}
.scene button {
  right: 11px;
  width: 34px;
  justify-content: center;
  cursor: pointer;
  transition:
    transform 0.25s var(--ease-spring),
    background-color 0.2s ease;
}
.scene button:hover {
  transform: scale(1.1);
  background: rgb(38 38 44 / 0.9);
}
.scene .icon {
  width: 21px;
  height: 21px;
}

/* —— 今日安排：左边一条时间线串起三个圆点 —— */
.agenda {
  list-style: none;
  padding: 0 13px;
  animation: rise 0.5s var(--ease-out) 0.08s both;
}
.agenda li {
  position: relative;
  display: grid;
  grid-template-columns: 66px 111px 1fr;
  align-items: center;
  height: 64px;
}
.agenda li + li {
  border-top: 1px solid var(--line);
}
.dot {
  position: relative;
  z-index: 1;
  width: 14px;
  height: 14px;
  margin-left: 19px;
  border-radius: 50%;
  background: var(--dot-task);
  transition: transform 0.3s var(--ease-spring);
}
.class .dot {
  background: var(--dot-class);
}
.event .dot {
  background: transparent;
  border: 2.5px solid var(--dot-class);
}
.homework .dot {
  background: var(--dot-homework);
}
.agenda li:hover .dot {
  transform: scale(1.35);
}
/* 时间线：从这个圆点连到下一个圆点 */
.agenda li:not(:last-child)::after {
  content: '';
  position: absolute;
  left: 25px;
  top: 50%;
  height: 100%;
  width: 2px;
  background: var(--timeline);
}
time {
  font-size: 27px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.01em;
}
.what {
  font-size: 24px;
  font-weight: 500;
}
.done time,
.done .what {
  color: var(--ink-3);
  text-decoration: line-through;
  text-decoration-thickness: 2px;
}
.agenda.empty {
  padding: 18px 20px;
  color: var(--ink-2);
}
</style>
