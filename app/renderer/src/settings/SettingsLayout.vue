<script setup lang="ts">
/** 设置：上面一排分页的标签，下面是选中的那一页。分页的表在 ../pages.ts。 */
import { computed, onMounted, ref } from 'vue'
import LeafSprig from '../components/LeafSprig.vue'
import { SETTINGS_PAGES } from '../pages'

/** 调试用的分页（桌面播放器）只在开发版 / GSD_DESKTOP_DEBUG=1 时露出来 */
const debug = ref(false)
const pages = computed(() => SETTINGS_PAGES.filter((p) => !p.debugOnly || debug.value))
onMounted(async () => {
  try {
    debug.value = (await window.gsd.invoke('player:status')).debug
  } catch {
    debug.value = false
  }
})
</script>

<template>
  <section class="page settings">
    <header class="page-head">
      <div class="page-title">
        <LeafSprig />
        <div>
          <h1 tabindex="-1">设置</h1>
          <p class="sub">外观、课表与作息、提醒、模型密钥，还有检查应用是否正常的诊断。</p>
        </div>
      </div>
    </header>

    <nav class="tabs" aria-label="设置分页">
      <RouterLink v-for="page in pages" :key="page.path" :to="`/settings/${page.path}`">
        {{ page.title }}
      </RouterLink>
    </nav>

    <RouterView v-slot="{ Component, route }">
      <Transition name="page" mode="out-in">
        <component :is="Component" :key="route.path" />
      </Transition>
    </RouterView>
  </section>
</template>

<style scoped>
.settings {
  max-width: 860px;
}

.tabs {
  position: relative;
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  padding: 4px;
  margin-bottom: 16px;
  background: var(--card);
  border: 1.5px solid var(--line-strong);
  border-radius: 13px;
  width: fit-content;
}
/* 选中的标签下面那块底：和左边栏一样，用锚点定位滑过去 */
.tabs::before {
  content: '';
  position: absolute;
  position-anchor: --tab-current;
  inset-block-start: anchor(self-start);
  inset-block-end: anchor(self-end);
  inset-inline-start: anchor(self-start);
  inset-inline-end: anchor(self-end);
  border-radius: 9px;
  background: var(--leaf);
  border: 1px solid var(--leaf-line);
  transition: inset 0.4s var(--ease-spring);
}
.tabs a {
  position: relative;
  padding: 5px 13px;
  border-radius: 9px;
  color: var(--ink-2);
  text-decoration: none;
  white-space: nowrap;
  transition: color 0.2s ease;
}
.tabs a:hover {
  color: var(--ink);
}
.tabs a[aria-current='page'] {
  anchor-name: --tab-current;
  color: var(--leaf-ink);
  font-weight: 600;
}
</style>
