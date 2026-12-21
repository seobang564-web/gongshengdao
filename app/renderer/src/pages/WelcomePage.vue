<script setup lang="ts">
/**
 * 首次启动向导（15 号分支；12-16 按用户意见改版：旁边站一个 Q 版小魔女带着一步步设）。
 * 资源目录 → 学期与节次 → 作息 → 模型密钥 → 导入课表 → 完成。每一步直接放设置里的那一页（自己保存），
 * 这里只管上一步 / 下一步 / 跳过和小魔女：进到每一步她说一句（逐字打出来），这一步设好了她挥手夸一句，完成页欢呼。
 * 走完或点「以后再说」记 settings `onboarding`，以后不再自动弹（App.vue 启动时问 onboarding:get）。
 * 带 data-smoke 的元素给启动验证（smoke.ts 的 release 一项）用。
 */
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import islandNight from '../assets/island_night.jpg'
import AppIcon from '../components/AppIcon.vue'
import AppLogo from '../components/AppLogo.vue'
import ChibiGuide, { type ChibiMood } from '../components/ChibiGuide.vue'
import type { OnboardingChecks } from '@shared/release'
import { WIZARD_STEPS, type WizardStep } from '@shared/release'

const router = useRouter()

const PAGES: Partial<Record<WizardStep, ReturnType<typeof defineAsyncComponent>>> = {
  media: defineAsyncComponent(() => import('../settings/MediaPage.vue')),
  term: defineAsyncComponent(() => import('../settings/TermPage.vue')),
  routine: defineAsyncComponent(() => import('../settings/RoutinePage.vue')),
  model: defineAsyncComponent(() => import('../settings/ModelPage.vue')),
}

const STEP: Record<WizardStep, { label: string; title: string; say: string }> = {
  welcome: { label: '开始', title: '欢迎来到共生岛', say: '你好呀！接下来几分钟，我陪你把这座小岛布置好。每一步都能跳过，以后在「设置」里也都能改～' },
  media: { label: '视频', title: '小岛的视频放在哪', say: '桌面上的小岛、教室和木屋都是视频哦。有的话告诉我放在哪个文件夹；没有也没关系，我先站在静止的岛上等你。' },
  term: { label: '学期与节次', title: '学期与节次', say: '今天是第几周？每节课几点开始？告诉我这些，我才知道你什么时候在教室里。改完记得点「保存」。' },
  routine: { label: '作息', title: '作息', say: '你一般几点开始学、几点以后就不想再安排了？我只往空档里排任务，不会占你吃饭睡觉的时间。不改就用默认的。' },
  model: { label: '聊天', title: '和我聊天用的密钥', say: '想和我聊天的话，填一个 DeepSeek 或通义千问的密钥，它只加密存在这台电脑上。没有也行，课表和待办照样能用。' },
  import: { label: '课表', title: '导入课表', say: '最后一步！截一张课表的图给我，我在这台电脑上认出来，你再逐格核对一下就好。也可以以后手动录。' },
  done: { label: '完成', title: '都准备好啦', say: '布置完成！以后我就在桌面上陪着你：上课的时候在教室，写作业的时候在木屋，你勾掉一项我就为你欢呼。' },
}
const PRAISE = ['好耶，记下了！', '这一步搞定～', '好快呀！', '收到收到！', '嗯嗯，没问题！']
const SETTABLE = WIZARD_STEPS.filter((s) => s !== 'welcome' && s !== 'done')

const index = ref(0)
const dir = ref<'fwd' | 'back'>('fwd')
const step = computed(() => WIZARD_STEPS[index.value])
const checks = ref<OnboardingChecks | null>(null)
const busy = ref(false)

// —— 小魔女：心情 + 逐字打出来的话 ——
const mood = ref<ChibiMood>('idle')
const typed = ref('')
const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
let typer: ReturnType<typeof setInterval> | null = null
/** 先做完动作再开口的那段等待（和 poke 的动作计时分开：Windows 1201 复测，等开口时点她会把开口的计时清掉，气泡一直空着） */
let speakTimer: ReturnType<typeof setTimeout> | null = null
let moodTimer: ReturnType<typeof setTimeout> | null = null

function say(text: string, gesture: ChibiMood | null = null) {
  if (typer) clearInterval(typer)
  typer = null
  if (speakTimer) clearTimeout(speakTimer)
  speakTimer = null
  if (moodTimer) clearTimeout(moodTimer)
  moodTimer = null
  const chars = [...text]
  if (reduced) {
    typed.value = text
    mood.value = gesture ?? 'idle'
    if (gesture) moodTimer = setTimeout(() => (mood.value = 'idle'), 1600)
    return
  }
  typed.value = ''
  let i = 0
  // 先做动作（挥手 / 欢呼），动作做完再开口
  mood.value = gesture ?? 'talk'
  const start = () => {
    speakTimer = null
    mood.value = 'talk'
    typer = setInterval(() => {
      i++
      typed.value = chars.slice(0, i).join('')
      if (i >= chars.length) {
        if (typer) clearInterval(typer)
        typer = null
        mood.value = step.value === 'done' ? 'cheer' : 'idle'
      }
    }, 34)
  }
  if (gesture) {
    typed.value = ''
    speakTimer = setTimeout(start, gesture === 'cheer' ? 900 : 700)
  } else start()
}

/** 每一步现在设好了没有 */
function done(s: WizardStep): boolean | null {
  const c = checks.value
  if (!c) return null
  switch (s) {
    case 'media':
      return c.mediaOk > 0
    case 'term':
      return c.term && c.periods > 0
    case 'routine':
      return c.routine
    case 'model':
      return c.keys.deepseek || c.keys.qwen
    case 'import':
      return c.courses > 0
    default:
      return null
  }
}
/** 每一步下面那行小字 */
function status(s: WizardStep): string {
  const c = checks.value
  if (!c) return ''
  switch (s) {
    case 'media':
      return c.mediaOk > 0 ? `找到 ${c.mediaOk} 个场景` : '没有也能用'
    case 'term':
      return c.term ? `${c.periods} 节课` : '还没设'
    case 'routine':
      return c.routine ? '设好了' : '用默认的'
    case 'model':
      return c.keys.deepseek && c.keys.qwen ? '两家都填了' : c.keys.deepseek ? 'DeepSeek 已填' : c.keys.qwen ? '通义千问已填' : '可以不填'
    case 'import':
      return c.courses > 0 ? `${c.courses} 门课` : '还没有课'
    default:
      return ''
  }
}
const doneCount = computed(() => SETTABLE.filter((s) => done(s) === true).length)
const progress = computed(() => index.value / (WIZARD_STEPS.length - 1))

async function load(): Promise<OnboardingChecks | null> {
  try {
    checks.value = (await window.gsd.invoke('onboarding:get')).checks
  } catch {
    checks.value = null
  }
  return checks.value
}

// 嵌进来的设置页自己保存；这里每 1.5 秒看一眼，当前这一步从「没设」变成「设好了」就夸一句
let poll: ReturnType<typeof setInterval> | null = null
let praised = 0
async function watchStep() {
  const before = done(step.value)
  await load()
  if (before === false && done(step.value) === true) say(PRAISE[praised++ % PRAISE.length], 'wave')
}

watch(step, (s) => {
  say(STEP[s].say, s === 'welcome' ? 'wave' : s === 'done' ? 'cheer' : null)
})

onMounted(async () => {
  await load()
  say(STEP.welcome.say, 'wave')
  poll = setInterval(watchStep, 1500)
  window.addEventListener('keydown', onKey)
})
onBeforeUnmount(() => {
  if (typer) clearInterval(typer)
  if (speakTimer) clearTimeout(speakTimer)
  if (moodTimer) clearTimeout(moodTimer)
  if (poll) clearInterval(poll)
  window.removeEventListener('keydown', onKey)
})

/** 回车 = 下一步（焦点在输入框、按钮、下拉框里时不管，免得打断填表） */
function onKey(e: KeyboardEvent) {
  if (e.key !== 'Enter' || e.isComposing) return
  const t = e.target as HTMLElement | null
  if (t && /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(t.tagName)) return
  if (index.value < WIZARD_STEPS.length - 1) void go(index.value + 1)
}

async function go(i: number) {
  const next = Math.max(0, Math.min(WIZARD_STEPS.length - 1, i))
  dir.value = next >= index.value ? 'fwd' : 'back'
  index.value = next
  await load()
}

/** 点小魔女：换个动作逗一下 */
function poke() {
  // 正在说、或者做完动作就要开口：不打断
  if (typer || speakTimer) return
  mood.value = 'idle'
  requestAnimationFrame(() => (mood.value = step.value === 'done' ? 'cheer' : Math.random() < 0.5 ? 'wave' : 'think'))
  if (moodTimer) clearTimeout(moodTimer)
  moodTimer = setTimeout(() => (mood.value = 'idle'), 1600)
}

async function finish(skipped: boolean, then: string) {
  busy.value = true
  try {
    await window.gsd.invoke('onboarding:finish', skipped)
  } finally {
    busy.value = false
  }
  await router.replace(then)
}
</script>

<template>
  <section class="welcome" data-smoke="welcome">
    <header class="top">
      <AppLogo class="brand" />
      <ol class="vine" aria-label="步骤" :style="{ '--grown': progress }">
        <li
          v-for="(s, i) in WIZARD_STEPS"
          :key="s"
          :class="{ current: i === index, passed: i < index, ok: done(s) === true }"
        >
          <button type="button" :aria-current="i === index ? 'step' : undefined" :data-smoke="`welcome-goto-${s}`" @click="go(i)">
            <svg class="bud" viewBox="-12 -12 24 24" aria-hidden="true">
              <path class="leaf-shape" d="M0 9C-8 4-8-5 0-10 8-5 8 4 0 9Z" />
              <path v-if="done(s) === true" class="tick" d="M-4 0l3 3 5-6" />
            </svg>
            <span>{{ STEP[s].label }}</span>
          </button>
        </li>
      </ol>
      <button type="button" class="btn small skip" data-smoke="welcome-skip" :disabled="busy" @click="finish(true, '/')">以后再说</button>
    </header>

    <div class="stage">
      <aside class="guide">
        <div class="bubble" aria-live="polite" data-smoke="chibi-say">
          <p>{{ typed }}<span v-if="typed.length < [...STEP[step].say].length && mood === 'talk'" class="caret" aria-hidden="true" /></p>
        </div>
        <button type="button" class="chibi-btn" aria-label="戳一下小魔女" data-smoke="chibi-poke" @click="poke">
          <ChibiGuide :mood="mood" />
        </button>
        <svg class="hill" viewBox="0 0 320 90" preserveAspectRatio="none" aria-hidden="true">
          <path class="hill-back" d="M0 60C60 30 120 22 170 26s110 14 150 30v34H0z" />
          <path class="hill-front" d="M0 72C70 46 140 40 200 44s90 10 120 22v24H0z" />
          <g class="tufts">
            <path d="M40 62c2-8 4-12 8-16M46 62c0-6 1-10 4-13M52 62c1-5 3-8 6-10" />
            <path d="M250 58c2-8 4-12 8-16M256 58c0-6 1-10 4-13M262 58c1-5 3-8 6-10" />
          </g>
        </svg>
      </aside>

      <main class="content">
        <Transition :name="`step-${dir}`" mode="out-in">
          <div :key="step" class="pane">
            <p v-if="step !== 'welcome' && step !== 'done'" class="kicker">第 {{ index }} 步 / 共 {{ SETTABLE.length }} 步 · 可以跳过</p>
            <h1 tabindex="-1" :data-smoke="`welcome-step-${step}`">{{ STEP[step].title }}</h1>

            <!-- 欢迎页 -->
            <template v-if="step === 'welcome'">
              <figure class="hero">
                <img :src="islandNight" alt="" />
                <figcaption>你的桌面会变成这座小岛：早上、中午、晚上光线都不一样</figcaption>
              </figure>
              <ul class="features">
                <li class="pop" style="--d: 0">
                  <span class="ic"><AppIcon name="timetable" /></span>
                  <strong>导入课表</strong>
                  <small>截图或拍照，本机识别</small>
                </li>
                <li class="pop" style="--d: 1">
                  <span class="ic"><AppIcon name="todo" /></span>
                  <strong>自动排待办</strong>
                  <small>只往空档里排</small>
                </li>
                <li class="pop" style="--d: 2">
                  <span class="ic"><AppIcon name="moon" /></span>
                  <strong>陪你过一天</strong>
                  <small>上课、学习、睡觉都在桌面上</small>
                </li>
              </ul>
              <p class="privacy">课表、待办、聊天记录都只存在这台电脑上。</p>
            </template>

            <!-- 设置里的那几页，原样嵌进来 -->
            <div v-else-if="PAGES[step]" class="embed">
              <component :is="PAGES[step]" />
            </div>

            <!-- 导入课表 -->
            <template v-else-if="step === 'import'">
              <p v-if="checks && checks.courses > 0" class="already">已经有 {{ checks.courses }} 门课了。要换成新的课表，也可以再导入一次。</p>
              <div class="choices">
                <button type="button" class="choice pop" style="--d: 0" data-smoke="welcome-import" :disabled="busy" @click="finish(false, '/timetable/import')">
                  <span class="ic big"><AppIcon name="image" /></span>
                  <strong>导入课表图片</strong>
                  <small>截图、手机照片都行，认完逐格核对</small>
                </button>
                <button type="button" class="choice pop" style="--d: 1" :disabled="busy" @click="finish(false, '/timetable')">
                  <span class="ic big"><AppIcon name="plus" /></span>
                  <strong>手动录入</strong>
                  <small>一门一门填，适合课不多的时候</small>
                </button>
              </div>
            </template>

            <!-- 完成 -->
            <template v-else-if="step === 'done'">
              <div class="confetti" aria-hidden="true">
                <i v-for="n in 14" :key="n" :style="{ '--n': n }" />
              </div>
              <p class="score">设好了 {{ doneCount }} / {{ SETTABLE.length }} 项</p>
              <ul class="summary">
                <li v-for="(s, k) in SETTABLE" :key="s" class="pop" :style="{ '--d': k }" :class="{ ok: done(s) === true }">
                  <span class="mark" aria-hidden="true">{{ done(s) === true ? '✓' : '·' }}</span>
                  <strong>{{ STEP[s].label }}</strong>
                  <small>{{ status(s) }}</small>
                  <button v-if="done(s) !== true" type="button" class="btn small" @click="go(WIZARD_STEPS.indexOf(s))">去设置</button>
                </li>
              </ul>
            </template>
          </div>
        </Transition>

        <footer class="nav">
          <button type="button" class="btn" :disabled="index === 0" @click="go(index - 1)">上一步</button>
          <span class="hint">{{ step === 'done' ? '以后都能在「设置」里改' : '回车 = 下一步' }}</span>
          <button v-if="index < WIZARD_STEPS.length - 1" type="button" class="btn leaf" data-smoke="welcome-next" @click="go(index + 1)">
            {{ index === 0 ? '开始布置' : done(step) === true ? '下一步' : '跳过，下一步' }}
          </button>
          <button v-else type="button" class="btn leaf" data-smoke="welcome-finish" :disabled="busy" @click="finish(false, '/')">进入共生岛</button>
        </footer>
      </main>
    </div>
  </section>
</template>

<style scoped>
.welcome {
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
  height: 100vh;
  overflow: hidden;
  background: var(--bg);
}

/* —— 顶栏：标志 + 一根长叶子的藤蔓 —— */
.top {
  display: flex;
  align-items: center;
  gap: 20px;
  padding: 10px 22px;
  border-bottom: 1px solid var(--line);
  background: var(--bg-side);
}
.brand {
  flex: none;
  transform: scale(0.8);
  transform-origin: left center;
}
.vine {
  --grown: 0;
  position: relative;
  display: flex;
  justify-content: space-between;
  flex: 1;
  max-width: 760px;
  margin: 0 auto;
  list-style: none;
}
.vine::before,
.vine::after {
  content: '';
  position: absolute;
  left: 24px;
  right: 24px;
  top: 15px;
  height: 3px;
  border-radius: 3px;
  background: var(--line-strong);
}
.vine::after {
  right: auto;
  width: calc((100% - 48px) * var(--grown));
  background: var(--sprig);
  transition: width 0.6s var(--ease-out);
}
.vine li {
  position: relative;
  z-index: 1;
}
.vine button {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  min-width: 48px;
  padding: 0;
  border: 0;
  background: none;
  font: inherit;
  font-size: 12px;
  color: var(--ink-3);
  cursor: pointer;
}
.bud {
  width: 30px;
  height: 30px;
  transition: transform 0.4s var(--ease-spring);
}
.leaf-shape {
  fill: var(--bg-side);
  stroke: var(--line-strong);
  stroke-width: 1.6;
  transition:
    fill 0.3s,
    stroke 0.3s;
}
.tick {
  fill: none;
  stroke: var(--leaf-ink);
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.vine .passed .leaf-shape,
.vine .ok .leaf-shape {
  fill: var(--leaf);
  stroke: var(--leaf-line);
}
.vine .current .leaf-shape {
  fill: var(--leaf-hi);
  stroke: var(--moss);
}
.vine .current .bud {
  transform: scale(1.25) rotate(-12deg);
}
.vine .current button {
  color: var(--leaf-ink);
  font-weight: 600;
}
.vine .passed button {
  color: var(--ink-2);
}
.vine button:hover .bud {
  transform: scale(1.15) rotate(8deg);
}
.skip {
  flex: none;
}

/* —— 左边：小魔女站在小山坡上，气泡在头顶 —— */
.stage {
  display: grid;
  grid-template-columns: minmax(260px, 30%) minmax(0, 1fr);
  grid-template-rows: minmax(0, 1fr);
  min-height: 0;
}
.guide {
  position: relative;
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
  align-items: end;
  padding: 26px 22px 0;
  background: var(--bg-side);
  border-right: 1px solid var(--line);
  overflow: hidden;
}
.bubble {
  position: relative;
  min-height: 112px;
  padding: 14px 16px;
  border: 1.5px solid var(--line-strong);
  border-radius: 18px;
  background: var(--card);
  box-shadow: 0 10px 24px -18px light-dark(rgb(60 70 30 / 0.5), rgb(0 0 0 / 0.8));
  font-size: 15px;
  line-height: 1.75;
  color: var(--ink);
  animation: rise 0.5s var(--ease-out) both;
}
.bubble::after {
  content: '';
  position: absolute;
  left: 50%;
  bottom: -9px;
  width: 16px;
  height: 16px;
  background: var(--card);
  border-right: 1.5px solid var(--line-strong);
  border-bottom: 1.5px solid var(--line-strong);
  transform: translateX(-50%) rotate(45deg);
}
.caret {
  display: inline-block;
  width: 2px;
  height: 1em;
  margin-left: 2px;
  vertical-align: -2px;
  background: var(--moss);
  animation: caret 0.8s steps(1) infinite;
}
@keyframes caret {
  50% {
    opacity: 0;
  }
}
.chibi-btn {
  position: relative;
  z-index: 1;
  justify-self: center;
  width: min(100%, 250px);
  aspect-ratio: 200 / 250;
  margin-bottom: 22px;
  padding: 0;
  border: 0;
  background: none;
  cursor: pointer;
}
.hill {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  width: 100%;
  height: 90px;
}
.hill-back {
  fill: var(--leaf-hi);
}
.hill-front {
  fill: var(--leaf);
}
.tufts path {
  fill: none;
  stroke: var(--plant);
  stroke-width: 2;
  stroke-linecap: round;
}

/* —— 右边：这一步的内容 —— */
.content {
  display: grid;
  grid-template-rows: minmax(0, 1fr) auto;
  min-width: 0;
  min-height: 0;
}
.pane {
  overflow-y: auto;
  scrollbar-width: thin;
  padding: 26px 34px 20px;
}
.kicker {
  font-size: 13px;
  color: var(--moss);
  letter-spacing: 0.04em;
}
h1:focus {
  outline: none;
}
h1 {
  margin: 4px 0 16px;
  font-size: 28px;
  letter-spacing: 0.02em;
}
.embed :deep(.page) {
  padding: 0;
}
.embed :deep(.page-head) {
  display: none;
}

.hero {
  position: relative;
  margin: 0 0 18px;
  border-radius: 18px;
  overflow: hidden;
  border: 1px solid var(--line);
  animation: rise 0.6s var(--ease-out) both;
}
.hero img {
  display: block;
  width: 100%;
  aspect-ratio: 16 / 7;
  object-fit: cover;
}
.hero figcaption {
  position: absolute;
  left: 14px;
  bottom: 12px;
  padding: 5px 12px;
  border-radius: 99px;
  background: var(--card);
  font-size: 13px;
  color: var(--ink-2);
}
.features {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
  list-style: none;
}
.features li,
.choice,
.summary li {
  display: grid;
  gap: 4px;
  padding: 14px 16px;
  border: 1px solid var(--line);
  border-radius: 16px;
  background: var(--card);
  transition:
    transform 0.25s var(--ease-spring),
    border-color 0.2s;
}
.features li:hover,
.choice:hover:not(:disabled) {
  transform: translateY(-3px);
  border-color: var(--leaf-line);
}
.features strong,
.choice strong {
  font-size: 16px;
}
.features small,
.choice small,
.summary small {
  font-size: 13px;
  color: var(--ink-2);
}
.ic {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  border-radius: 11px;
  background: var(--leaf);
  color: var(--leaf-ink);
}
.ic.big {
  width: 44px;
  height: 44px;
}
.ic :deep(svg) {
  width: 20px;
  height: 20px;
}
.privacy {
  margin-top: 14px;
  font-size: 13px;
  color: var(--ink-3);
}
.already {
  margin-bottom: 12px;
  color: var(--ink-2);
}
.choices {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
}
.choice {
  justify-items: start;
  padding: 20px;
  font: inherit;
  text-align: left;
  color: var(--ink);
  cursor: pointer;
}

/* 完成页 */
.score {
  margin-bottom: 12px;
  font-size: 15px;
  color: var(--ink-2);
}
.summary {
  display: grid;
  gap: 8px;
  list-style: none;
}
.summary li {
  grid-template-columns: 26px 110px minmax(0, 1fr) auto;
  align-items: center;
  padding: 10px 14px;
}
.summary .mark {
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  border: 1.5px solid var(--line-strong);
  color: var(--ink-3);
  font-size: 13px;
}
.summary .ok .mark {
  border-color: var(--leaf-line);
  background: var(--leaf);
  color: var(--leaf-ink);
}
.confetti {
  position: absolute;
  inset: 0;
  pointer-events: none;
  overflow: hidden;
}
.pane:has(.confetti) {
  position: relative;
}
.confetti i {
  --n: 1;
  position: absolute;
  top: -20px;
  left: calc(var(--n) * 7%);
  width: 12px;
  height: 7px;
  border-radius: 12px 0;
  background: var(--sprig);
  animation: fall 2.6s var(--ease-out) calc(var(--n) * 0.07s) both;
}
.confetti i:nth-child(3n) {
  background: var(--gold);
}
.confetti i:nth-child(4n) {
  background: var(--leaf-line);
}
@keyframes fall {
  from {
    transform: translateY(0) rotate(0);
    opacity: 1;
  }
  to {
    transform: translateY(420px) rotate(calc(var(--n) * 70deg));
    opacity: 0;
  }
}

/* 依次弹出来的小卡片 */
.pop {
  --d: 0;
  animation: pop-in 0.5s var(--ease-spring) calc(0.12s + var(--d) * 0.08s) both;
}
@keyframes pop-in {
  from {
    opacity: 0;
    transform: translateY(12px) scale(0.96);
  }
}

/* 步骤切换：往前走从右边滑进来，往回走从左边 */
.step-fwd-enter-active,
.step-back-enter-active {
  transition:
    opacity 0.28s var(--ease-out),
    transform 0.38s var(--ease-spring);
}
.step-fwd-leave-active,
.step-back-leave-active {
  transition:
    opacity 0.16s,
    transform 0.16s;
}
.step-fwd-enter-from,
.step-back-leave-to {
  opacity: 0;
  transform: translateX(28px);
}
.step-fwd-leave-to,
.step-back-enter-from {
  opacity: 0;
  transform: translateX(-28px);
}

.nav {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 34px 16px;
  border-top: 1px solid var(--line);
}
.hint {
  color: var(--ink-3);
  font-size: 13px;
}
</style>
