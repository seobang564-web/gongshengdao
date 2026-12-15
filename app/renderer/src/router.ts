import { nextTick } from 'vue'
import { createRouter, createWebHashHistory, type RouteRecordRaw } from 'vue-router'
import { DEFAULT_SETTINGS_PATH, SETTINGS_PAGES } from './pages'
import HomePage from './pages/HomePage.vue'
import TimetablePage from './pages/TimetablePage.vue'
import TodoPage from './pages/TodoPage.vue'
import PlaceholderPage from './settings/PlaceholderPage.vue'

const settingsChildren: RouteRecordRaw[] = SETTINGS_PAGES.map((page) => ({
  path: page.path,
  component: page.component ?? PlaceholderPage,
  props: page.component ? false : { page },
}))

export const router = createRouter({
  // 页面是从本地文件加载的（file://），只能用 hash 路由
  history: createWebHashHistory(),
  routes: [
    { path: '/', component: HomePage },
    // 今日待办：/todo 是待办卡，/todo/tasks 是全部任务
    { path: '/todo/:tab(tasks)?', component: TodoPage },
    { path: '/timetable', component: TimetablePage },
    // 导入课表（8 号分支）：识别 + 核对页
    { path: '/timetable/import', component: () => import('./pages/ImportPage.vue') },
    {
      path: '/settings',
      component: () => import('./settings/SettingsLayout.vue'),
      redirect: DEFAULT_SETTINGS_PATH,
      children: settingsChildren,
    },
    // 桌面窗口（12 号）和实机验证面板：不带左边栏和聊天（App.vue 看 meta.bare）
    { path: '/desktop', component: () => import('./pages/DesktopPage.vue'), meta: { bare: true } },
    { path: '/probe', component: () => import('./pages/ProbePanel.vue'), meta: { bare: true } },
    // 14 号：桌面图标上面的浮层（「整个写完了吗」、重排确认卡、点人物的输入条）
    { path: '/popup', component: () => import('./pages/PopupPage.vue'), meta: { bare: true } },
    // 15 号：首次启动向导（占满整个主窗口，不带左边栏和聊天）
    { path: '/welcome', component: () => import('./pages/WelcomePage.vue'), meta: { bare: true } },
    { path: '/:rest(.*)*', redirect: '/' },
  ],
})

/** 和 styles.css 里 .page-leave-active 的时长对应：等旧页面淡出、新页面挂上以后再挪焦点 */
const FOCUS_DELAY_MS = 160
const sectionOf = (path: string) => path.split('/')[1] ?? ''

// 换栏目以后把焦点放到新页面的标题上：不然焦点还留在左边栏的链接上，
// 用键盘和读屏软件的人不知道内容已经换了，要一路 Tab 过去才到新内容。
// 设置里换分页不挪：标签就挨着内容。
router.afterEach((to, from) => {
  if (from.matched.length === 0 || sectionOf(to.path) === sectionOf(from.path)) return
  window.setTimeout(() => {
    void nextTick(() => {
      document.querySelector<HTMLElement>('main h1[tabindex="-1"]')?.focus({ preventScroll: true })
    })
  }, FOCUS_DELAY_MS)
})
