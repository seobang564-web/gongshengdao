<script setup lang="ts">
/**
 * 窗口骨架：左边栏（标志 + 四个栏目）｜中间的页面｜右边的聊天。
 * 设置页要地方大，那时候不显示聊天。
 * 重排确认卡片（6 号分支）全局只有一张，挂在这里：哪个页面要出方案都弹同一张。
 */
import { computed, onBeforeUnmount, onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AppIcon from './components/AppIcon.vue'
import AppLogo from './components/AppLogo.vue'
import ChatPanel from './components/ChatPanel.vue'
import PlantDecor from './components/PlantDecor.vue'
import RescheduleCard from './components/RescheduleCard.vue'
import { reloadReminders, reminders } from './reminders'
import { pending } from './reschedule'
import { MAIN_NAV } from './pages'

const route = useRoute()
/** 桌面窗口、验证面板：只有页面本身 */
const bare = computed(() => route.meta.bare === true)
/** 现在在哪个大栏目：/settings/xxx 都算「设置」 */
const section = computed(() => `/${route.path.split('/')[1] ?? ''}`)
// 设置页、导入课表的核对页（左右两栏要宽）不显示聊天
const showChat = computed(() => section.value !== '/settings' && route.path !== '/timetable/import')

// 左边栏「今日待办」上的提醒个数（7 号分支）；点系统通知时主进程让页面跳到今日待办
const router = useRouter()
let offNavigate: (() => void) | undefined
onMounted(() => {
  offNavigate = window.gsd.onNavigate((path) => void router.push(path))
  void (async () => {
    await router.isReady()
    // 桌面窗口、浮层、验证面板也是这个 App，只有主窗口要提醒个数和首次启动向导
    if (route.meta.bare) return
    void reloadReminders()
    // 第一次打开（15 号）：先走首次启动向导
    try {
      if ((await window.gsd.invoke('onboarding:get')).show) await router.replace('/welcome')
    } catch {
      // 问不到就不弹，照常用
    }
  })()
})
onBeforeUnmount(() => offNavigate?.())
</script>

<template>
  <RouterView v-if="bare" />
  <div v-else class="shell" :class="{ 'with-chat': showChat }" data-smoke="app">
    <nav class="sidebar" aria-label="栏目">
      <AppLogo class="brand" />
      <ul>
        <li v-for="item in MAIN_NAV" :key="item.path">
          <RouterLink :to="item.path" :class="{ current: section === item.path }">
            <AppIcon :name="item.icon" />
            {{ item.title }}
            <span v-if="item.path === '/todo' && reminders.length" class="count" data-smoke="reminder-count" :aria-label="`${reminders.length} 条提醒`">{{
              reminders.length
            }}</span>
          </RouterLink>
        </li>
      </ul>
      <PlantDecor class="plant" />
    </nav>

    <main>
      <RouterView v-slot="{ Component }">
        <Transition name="page" mode="out-in">
          <component :is="Component" :key="section" />
        </Transition>
      </RouterView>
    </main>

    <Transition name="chat">
      <ChatPanel v-if="showChat" class="chat" />
    </Transition>

    <RescheduleCard v-if="pending" :key="pending.id" />
  </div>
</template>

<style scoped>
.shell {
  display: grid;
  grid-template-columns: 194px minmax(0, 1fr);
  height: 100%;
}
.shell.with-chat {
  grid-template-columns: 194px minmax(0, 1fr) 322px;
}

/* —— 左边栏 —— */
.sidebar {
  position: relative;
  display: flex;
  flex-direction: column;
  background: var(--bg-side);
  border-right: 1px solid var(--line);
  padding: 0 8px;
  overflow: hidden;
}
.brand {
  height: 128px;
  padding: 37px 0 0 0;
  margin: 0 8px 0 4px;
  align-items: flex-start;
  border-bottom: 1px solid var(--line-strong);
}
.brand :deep(span) {
  margin-top: 14px;
}

ul {
  position: relative;
  list-style: none;
  display: grid;
  gap: 14px;
  margin-top: 26px;
}

/*
 * 当前栏目的底块：挂在 ul 上的一个伪元素，用锚点定位贴在当前链接上；
 * 换栏目时锚点换了，四条边过渡过去，看起来就是底块滑到新的位置。
 */
ul::before {
  content: '';
  position: absolute;
  position-anchor: --nav-current;
  inset-block-start: anchor(self-start);
  inset-block-end: anchor(self-end);
  inset-inline-start: anchor(self-start);
  inset-inline-end: anchor(self-end);
  border-radius: 13px;
  background: linear-gradient(100deg, var(--leaf), var(--leaf-hi) 45%, var(--leaf));
  /* 边框不只是装饰：强制高对比模式下背景会被去掉，靠它还能看出当前栏目 */
  border: 1px solid var(--leaf-line);
  transition: inset 0.42s var(--ease-spring);
}

a {
  position: relative;
  display: flex;
  align-items: center;
  gap: 15px;
  height: 55px;
  padding: 0 18px;
  border-radius: 13px;
  font-size: 20px;
  color: var(--ink);
  text-decoration: none;
  transition:
    color 0.2s ease,
    transform 0.25s var(--ease-spring);
}
a .icon {
  width: 28px;
  height: 28px;
}
a:hover:not(.current) {
  transform: translateX(3px);
}
a:active {
  transform: scale(0.97);
}
a.current {
  anchor-name: --nav-current;
  color: var(--leaf-ink);
  font-weight: 600;
}

/* 提醒个数：贴在链接右上角，不占文字的地方（栏目名不换行） */
.count {
  position: absolute;
  top: 5px;
  right: 6px;
  min-width: 19px;
  height: 19px;
  padding: 0 5px;
  border-radius: 99px;
  font-size: 12px;
  font-weight: 700;
  line-height: 19px;
  text-align: center;
  color: var(--card);
  background: var(--moss);
}

.plant {
  position: absolute;
  left: -2px;
  bottom: -2px;
  width: 160px;
  height: 144px;
}

/* —— 中间 —— */
main {
  overflow-y: auto;
  scrollbar-width: thin;
}

/* —— 右边的聊天：进出设置页时滑进滑出 —— */
.chat {
  border-left: 1px solid var(--line);
}
.chat-enter-active,
.chat-leave-active {
  transition:
    opacity 0.3s ease,
    transform 0.4s var(--ease-out);
}
.chat-leave-active {
  /* 离开时脱离网格，不然它还占着一列，中间的页面要等它走完才变宽 */
  position: absolute;
  right: 0;
  top: 0;
  bottom: 0;
  width: 322px;
}
.chat-enter-from,
.chat-leave-to {
  opacity: 0;
  transform: translateX(24px);
}
</style>
