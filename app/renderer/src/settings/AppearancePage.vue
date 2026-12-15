<script setup lang="ts">
/**
 * 外观：浅色 / 深色 / 跟随系统。改了马上生效，整个窗口就是预览。
 * 状态和保存在 ../appearance.ts；这里只管界面。
 * 选项是原生的单选（radio）套了样式：方向键切换、读屏软件能念出选中了哪个，都不用自己写。
 */
import { computed, onMounted, ref } from 'vue'
import { THEME_CHOICES, type ThemeChoice } from '@shared/appearance'
import { CARD_CORNERS, CORNER_TEXT, type CardCorner } from '@shared/desktop'
import { appearance, setTheme, systemDark } from '../appearance'
import AppIcon from '../components/AppIcon.vue'

const THEME_TEXT: Record<ThemeChoice, string> = { system: '跟随系统', light: '浅色', dark: '深色' }

const themeIndex = computed(() => THEME_CHOICES.indexOf(appearance.theme))
const themeHint = computed(() =>
  appearance.theme === 'system'
    ? `跟着系统的设置走，系统现在是${systemDark.value ? '深色' : '浅色'}。`
    : `一直用${THEME_TEXT[appearance.theme]}，不管系统怎么设。`,
)

/** 新外观从被点的那一格的中心铺开；用键盘切换时也是这个位置 */
function pickTheme(theme: ThemeChoice, event: Event) {
  const label = (event.target as HTMLElement).closest('label')
  const rect = label?.getBoundingClientRect()
  setTheme(theme, rect && { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 })
}

// —— 14 号：桌面卡片放在哪个角（桌面图标在哪边就放到另一边；托盘「卡片位置」也能换） ——
const corner = ref<CardCorner | null>(null)
const collapsed = ref(false)
onMounted(async () => {
  try {
    const h = await window.gsd.invoke('desktop:hello')
    corner.value = h.layout.corner
    collapsed.value = h.layout.collapsed
  } catch {
    corner.value = null
  }
})
async function pickCorner(c: CardCorner) {
  corner.value = c
  await window.gsd.invoke('desktop:cards', { corner: c }).catch(() => {})
}
async function setCollapsed(on: boolean) {
  collapsed.value = on
  await window.gsd.invoke('desktop:cards', { collapsed: on }).catch(() => {})
}
</script>

<template>
  <div class="card rise">
    <h3 id="theme-title">浅色 / 深色</h3>
    <div class="segmented" role="radiogroup" aria-labelledby="theme-title" :style="{ '--index': themeIndex }">
      <label v-for="theme in THEME_CHOICES" :key="theme">
        <input
          class="sr-only"
          type="radio"
          name="theme"
          :value="theme"
          :checked="appearance.theme === theme"
          @change="pickTheme(theme, $event)"
        />
        <AppIcon :name="theme" />
        <span>{{ THEME_TEXT[theme] }}</span>
      </label>
    </div>
    <p class="hint" aria-live="polite">{{ themeHint }}</p>
  </div>

  <div v-if="corner" class="card rise corner-card" data-smoke="corner-setting">
    <h3 id="corner-title">桌面卡片的位置</h3>
    <div class="segmented four" role="radiogroup" aria-labelledby="corner-title" :style="{ '--index': CARD_CORNERS.indexOf(corner) }">
      <label v-for="c in CARD_CORNERS" :key="c">
        <input class="sr-only" type="radio" name="corner" :value="c" :checked="corner === c" @change="pickCorner(c)" />
        <span>{{ CORNER_TEXT[c] }}</span>
      </label>
    </div>
    <label class="collapse"><input type="checkbox" :checked="collapsed" @change="setCollapsed(($event.target as HTMLInputElement).checked)" /> 收起成一枚小标签</label>
    <p class="hint">岛屿贴在桌面壁纸上时，桌面图标会盖住卡片：图标在哪边，就把卡片放到另一边。托盘菜单「卡片位置」也能换。</p>
  </div>
</template>

<style scoped>
.corner-card {
  margin-top: 16px;
}
.segmented.four {
  grid-template-columns: repeat(4, 1fr);
}
.segmented.four::before {
  width: calc((100% - 8px) / 4);
}
.collapse {
  display: flex;
  gap: 8px;
  align-items: center;
  margin-top: 12px;
  font-size: 14px;
}
.hint {
  margin-top: 12px;
  font-size: 13.5px;
  color: var(--ink-2);
}

/* —— 三选一：下面垫一块会滑动的底，滑到第 --index 格 —— */
.segmented {
  position: relative;
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  max-width: 520px;
  padding: 4px;
  border-radius: 13px;
  background: var(--bg);
  border: 1.5px solid var(--line-strong);
}
.segmented::before {
  content: '';
  position: absolute;
  inset-block: 4px;
  left: 4px;
  width: calc((100% - 8px) / 3);
  border-radius: 9px;
  background: linear-gradient(var(--leaf-hi), var(--leaf));
  border: 1px solid var(--leaf-line);
  transform: translateX(calc(var(--index) * 100%));
  transition: transform 0.45s var(--ease-spring);
}
.segmented label {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 9px 6px;
  border-radius: 9px;
  font-size: 16px;
  color: var(--ink-2);
  cursor: pointer;
  transition: color 0.25s ease;
}
.segmented label:has(:checked) {
  color: var(--leaf-ink);
  font-weight: 600;
}
.segmented label:has(:focus-visible) {
  outline: 2px solid var(--moss);
  outline-offset: 1px;
}
.segmented .icon {
  width: 19px;
  height: 19px;
  transition: transform 0.5s var(--ease-spring);
}
/* 选中的那一格，图标转一下 */
.segmented label:has(:checked) .icon {
  transform: rotate(-12deg) scale(1.12);
}
</style>
