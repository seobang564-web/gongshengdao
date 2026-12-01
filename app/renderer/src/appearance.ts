/**
 * 外观：浅色 / 深色 / 跟随系统。
 *
 * 怎么生效
 *   改 <meta name="color-scheme"> 的 content（light dark = 跟随系统），styles.css 把它映射到
 *   color-scheme，所有用 light-dark() 写的颜色跟着变。不靠给 <html> 加 class——那样脚本没跑时会错。
 *
 * 存在哪
 * - 数据库（settings 表的 ui.appearance）是准的，通过 appearance:set 写；主进程同时让标题栏跟着换。
 * - localStorage 留一份，只给 public/boot.js 在渲染前用，免得启动时闪一下。键名两边要一致。
 */
import { nextTick, reactive, readonly, ref } from 'vue'
import { APPEARANCE_KEY, DEFAULT_APPEARANCE, normalizeAppearance, type Appearance, type ThemeChoice } from '@shared/appearance'

const LS_THEME = 'gsd.theme'

const root = document.documentElement
const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]')!
const darkQuery = window.matchMedia('(prefers-color-scheme: dark)')
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')

function readCache(): Appearance {
  try {
    return normalizeAppearance({ theme: localStorage.getItem(LS_THEME) ?? 'system' })
  } catch {
    return { ...DEFAULT_APPEARANCE }
  }
}

function writeCache(a: Appearance) {
  try {
    // 跟随系统 = 不存；这样没存过和选了跟随系统是一回事
    if (a.theme === 'system') localStorage.removeItem(LS_THEME)
    else localStorage.setItem(LS_THEME, a.theme)
  } catch {
    // 存不了不影响这一次的显示，数据库里还有一份
  }
}

const state = reactive<Appearance>(readCache())
export const appearance = readonly(state)

/**
 * 系统现在是不是深色。只有选了「跟随系统」时它才是系统真正的设置——
 * 选了浅色 / 深色以后，主进程会让整个应用按选的来，这个查询也跟着变。
 */
export const systemDark = ref(darkQuery.matches)
darkQuery.addEventListener('change', (e) => {
  systemDark.value = e.matches
})

const isDark = (theme: ThemeChoice) => (theme === 'system' ? darkQuery.matches : theme === 'dark')

function applyToPage(a: Appearance) {
  meta.content = a.theme === 'system' ? 'light dark' : a.theme
}

/** 本地缓存和数据库都写。返回的 Promise 在主进程处理完（标题栏也换好）以后完成。 */
function save(): Promise<unknown> {
  writeCache(state)
  return window.gsd.invoke('appearance:set', { theme: state.theme })
}

/** 等系统浅深色的变化传到页面；本来就没变的话，最多等 timeoutMs */
function mediaSettled(timeoutMs: number): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      window.clearTimeout(timer)
      darkQuery.removeEventListener('change', done)
      resolve()
    }
    const timer = window.setTimeout(done, timeoutMs)
    darkQuery.addEventListener('change', done)
  })
}

/**
 * 换浅深色。画面真的会变（比如系统是浅色时选深色）且没关动画时，
 * 新外观从 origin 那一点成圆形铺开；否则直接换。
 */
export function setTheme(theme: ThemeChoice, origin?: { x: number; y: number }) {
  if (theme === state.theme) return
  const wasDark = isDark(state.theme)
  // 选「跟随系统」时，页面还不知道系统真正是浅是深（见 systemDark 的说明），要等主进程放开以后才知道
  const toSystem = theme === 'system'

  // 状态、页面、保存都在这一个函数里：它可能被推迟到过渡动画的回调里才执行，
  // 保存要是写在外面，存下去的就是换之前的旧值
  const apply = async () => {
    state.theme = theme
    applyToPage(state)
    const saved = save()
    if (toSystem) {
      await saved
      await mediaSettled(150)
    }
    // 不只靠 change 事件：过渡动画进行中画面是冻住的，事件可能来得晚，这里直接再读一次
    systemDark.value = darkQuery.matches
    // 等 Vue 把选中状态画出来，过渡动画才拍「新」的那一张
    await nextTick()
  }

  const willAnimate = !reducedMotion.matches && !!document.startViewTransition && (toSystem || isDark(theme) !== wasDark)
  if (!willAnimate) {
    void apply()
    return
  }

  const x = origin?.x ?? window.innerWidth / 2
  const y = origin?.y ?? window.innerHeight / 2
  // 圆要盖住离这一点最远的窗口角
  const r = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y))
  root.style.setProperty('--reveal-x', `${x}px`)
  root.style.setProperty('--reveal-y', `${y}px`)
  root.style.setProperty('--reveal-r', `${r}px`)
  root.classList.add('theme-switching')
  const transition = document.startViewTransition(async () => {
    await apply()
    // 换成跟随系统，结果系统和刚才是同一种：画面没变，就不用铺开了
    if (isDark(theme) === wasDark) transition.skipTransition()
  })
  void transition.finished.finally(() => root.classList.remove('theme-switching'))
}

/** 启动时调一次：套上缓存的外观，再和数据库对一下，以数据库为准。 */
export async function initAppearance(): Promise<void> {
  applyToPage(state)

  // 别的窗口改了外观（以后有桌面卡片等别的窗口），这个窗口跟着变
  window.addEventListener('storage', (e) => {
    if (e.key !== LS_THEME) return
    Object.assign(state, readCache())
    applyToPage(state)
  })

  try {
    const stored = await window.gsd.invoke('settings:get', APPEARANCE_KEY)
    if (stored === undefined) return // 还没设过：保持默认，不往库里写
    const fromDb = normalizeAppearance(stored)
    if (fromDb.theme !== state.theme) {
      Object.assign(state, fromDb)
      applyToPage(state)
      writeCache(state)
    }
  } catch {
    // 读不到就用缓存的，不影响使用
  }
}
