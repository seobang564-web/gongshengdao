<script setup lang="ts">
/**
 * 首次启动向导（15 号分支）：第一次打开时一步一步设好 资源目录 → 学期与节次 → 作息 → 模型密钥 → 导入课表。
 * 每一步直接放设置里的那一页（自己保存），这里只管上一步 / 下一步 / 跳过；每步都能跳过，以后在设置里都能改。
 * 走完或点「以后再说」记 settings `onboarding`，以后不再自动弹（App.vue 启动时问 onboarding:get）。
 * 带 data-smoke 的元素给启动验证（smoke.ts 的 onboarding 一项）用。
 */
import { computed, defineAsyncComponent, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import LeafSprig from '../components/LeafSprig.vue'
import type { OnboardingChecks } from '@shared/release'
import { WIZARD_STEPS, type WizardStep } from '@shared/release'

const router = useRouter()

const PAGES: Partial<Record<WizardStep, ReturnType<typeof defineAsyncComponent>>> = {
  media: defineAsyncComponent(() => import('../settings/MediaPage.vue')),
  term: defineAsyncComponent(() => import('../settings/TermPage.vue')),
  routine: defineAsyncComponent(() => import('../settings/RoutinePage.vue')),
  model: defineAsyncComponent(() => import('../settings/ModelPage.vue')),
}

const TEXT: Record<WizardStep, { title: string; sub: string }> = {
  welcome: { title: '欢迎来到共生岛', sub: '花几分钟把课表和作息设好，伊蕾娜就能按你的日程在桌面上活动了。每一步都能跳过，以后在「设置」里都能改。' },
  media: { title: '视频放在哪', sub: '桌面上的岛屿、教室、木屋是预渲染的视频，不在安装包里。有视频就选它们所在的 output\\video 文件夹；没有也能用，桌面上显示静止的岛屿。' },
  term: { title: '学期与节次', sub: '先告诉我今天是第几周，再设每节课的时间。课表靠它换算成具体哪天几点。记得点「保存」。' },
  routine: { title: '作息', sub: '几点开始、几点以后不再安排，吃饭这些固定的时间。排程只往空档里排。不改就用默认值。' },
  model: { title: '模型密钥', sub: '和伊蕾娜聊天要用 DeepSeek（主）或通义千问（备）的 API 密钥，只加密存在这台电脑上。没有密钥也能用课表和待办，聊天会用固定的离线回复。' },
  import: { title: '导入课表', sub: '截图或拍一张课表，本机识别后在核对页逐格确认。也可以以后在「课程表」里手动录入。' },
}

const index = ref(0)
const step = computed(() => WIZARD_STEPS[index.value])
const checks = ref<OnboardingChecks | null>(null)
const busy = ref(false)

async function load() {
  try {
    checks.value = (await window.gsd.invoke('onboarding:get')).checks
  } catch {
    checks.value = null
  }
}
onMounted(load)

/** 每一步旁边的小勾：这一步现在设好了没有 */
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

async function go(i: number) {
  index.value = Math.max(0, Math.min(WIZARD_STEPS.length - 1, i))
  await load()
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
      <ol class="steps" aria-label="步骤">
        <li v-for="(s, i) in WIZARD_STEPS" :key="s" :class="{ current: i === index, done: done(s) === true }">
          <button type="button" :aria-current="i === index ? 'step' : undefined" @click="go(i)">
            <span class="num" aria-hidden="true">{{ done(s) === true ? '✓' : i + 1 }}</span>
            {{ i === 0 ? '开始' : TEXT[s].title }}
          </button>
        </li>
      </ol>
      <button type="button" class="btn small skip" data-smoke="welcome-skip" :disabled="busy" @click="finish(true, '/')">以后再说</button>
    </header>

    <div class="body">
      <div class="page-title head">
        <LeafSprig />
        <div>
          <h1 tabindex="-1" :data-smoke="`welcome-step-${step}`">{{ TEXT[step].title }}</h1>
          <p class="sub">{{ TEXT[step].sub }}</p>
        </div>
      </div>

      <div v-if="step === 'welcome'" class="card rise intro">
        <p>接下来五步：</p>
        <ol>
          <li v-for="s in WIZARD_STEPS.slice(1)" :key="s">{{ TEXT[s].title }}</li>
        </ol>
        <p class="note">课表、待办、聊天记录都只存在这台电脑上。</p>
      </div>

      <component :is="PAGES[step]" v-else-if="PAGES[step]" :key="step" />

      <div v-else-if="step === 'import'" class="card rise intro">
        <p v-if="checks && checks.courses > 0">已经有 {{ checks.courses }} 门课了。要换成新的课表，也可以再导入一次。</p>
        <div class="actions">
          <button type="button" class="btn leaf" data-smoke="welcome-import" :disabled="busy" @click="finish(false, '/timetable/import')">导入课表</button>
          <button type="button" class="btn" :disabled="busy" @click="finish(false, '/timetable')">手动录入</button>
        </div>
      </div>
    </div>

    <footer class="nav">
      <button type="button" class="btn" :disabled="index === 0" @click="go(index - 1)">上一步</button>
      <span class="hint">{{ index + 1 }} / {{ WIZARD_STEPS.length }}</span>
      <button v-if="index < WIZARD_STEPS.length - 1" type="button" class="btn leaf" data-smoke="welcome-next" @click="go(index + 1)">
        {{ index === 0 ? '开始' : '下一步' }}
      </button>
      <button v-else type="button" class="btn leaf" data-smoke="welcome-finish" :disabled="busy" @click="finish(false, '/')">完成</button>
    </footer>
  </section>
</template>

<style scoped>
.welcome {
  display: grid;
  grid-template-rows: auto minmax(0, 1fr) auto;
  height: 100%;
  background: var(--bg);
}
.top {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 14px 20px;
  border-bottom: 1px solid var(--line);
  background: var(--bg-side);
}
.steps {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  list-style: none;
  flex: 1;
}
.steps button {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 10px;
  border: 1px solid transparent;
  border-radius: 99px;
  background: none;
  font: inherit;
  font-size: 14px;
  color: var(--ink-2);
  cursor: pointer;
}
.steps .current button {
  color: var(--leaf-ink);
  font-weight: 600;
  background: var(--leaf);
  border-color: var(--leaf-line);
}
.num {
  display: inline-grid;
  place-items: center;
  width: 20px;
  height: 20px;
  border-radius: 50%;
  font-size: 12px;
  border: 1px solid currentColor;
}
.steps .done .num {
  color: var(--ok);
}
.body {
  overflow-y: auto;
  scrollbar-width: thin;
  padding: 22px 28px;
  max-width: 920px;
  width: 100%;
  margin: 0 auto;
}
.head {
  margin-bottom: 18px;
  padding-left: 0;
}
.head .sub {
  max-width: 720px;
  font-size: 15px;
  letter-spacing: 0.02em;
}
.intro p,
.intro li {
  font-size: 15px;
  line-height: 1.8;
}
.intro ol {
  padding-left: 1.6em;
}
.note {
  margin-top: 8px;
  color: var(--ink-2);
}
.actions {
  display: flex;
  gap: 10px;
  margin-top: 8px;
}
.nav {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 20px;
  border-top: 1px solid var(--line);
  background: var(--bg-side);
}
.hint {
  color: var(--ink-2);
  font-size: 13px;
}
</style>
