<script setup lang="ts">
/**
 * 「我的岛屿」：今天的日期、岛屿画面、今日安排。
 *
 * 现在接上的：日期（跨天自动变）、岛屿画面全屏、两个按钮的跳转、今日安排里的课（课表，2 号分支）。
 * 还是示例的：今日安排里的任务（sample.ts）——排程是 4、5 号分支。
 * 岛屿画面现在是一张夜景静帧；20 号分支（播放器）做完后换成按时段播放的视频。
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import islandNight from '../assets/island_night.jpg'
import AppIcon from '../components/AppIcon.vue'
import LeafSprig from '../components/LeafSprig.vue'
import { SAMPLE_AGENDA, type AgendaItem } from '../sample'
import { timetableVersion, today as todayStr } from '../timetable'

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

// 今日安排：课是真的（按课表和周次算，见 timetable:day），任务还是示例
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
const agenda = computed(() => [...classes.value, ...SAMPLE_AGENDA].sort((a, b) => a.time.localeCompare(b.time)))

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
      <img :src="islandNight" alt="岛屿夜景：亮着灯的木屋、石板小路、篝火和拱桥" />
      <figcaption><AppIcon name="image" />岛屿夜景</figcaption>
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

    <!-- 课来自课表；任务是示例数据，见 sample.ts -->
    <ol class="agenda card" title="课来自课表；任务是示例数据，排程功能做好以后显示真的安排">
      <li v-for="(item, i) in agenda" :key="`${i}-${item.time}-${item.title}`" :class="item.kind">
        <span class="dot" aria-hidden="true"></span>
        <time>{{ item.time }}</time>
        <span class="what">{{ item.title }}</span>
      </li>
    </ol>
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
</style>
