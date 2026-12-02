<script setup lang="ts">
/**
 * 线条图标。都画在 24×24 的格子里，颜色跟着文字走（currentColor）。
 * 加图标：在 ICONS 里加一项，写 <svg> 里面的内容。
 */
defineProps<{ name: IconName }>()
</script>

<script lang="ts">
const ICONS = {
  home: '<path d="M3.5 11.4 12 4l8.5 7.4"/><path d="M5.6 9.8V19a1 1 0 0 0 1 1h10.8a1 1 0 0 0 1-1V9.8"/><path d="M10.4 20v-4a1.6 1.6 0 0 1 3.2 0v4"/>',
  todo: '<rect x="3.6" y="3.6" width="16.8" height="16.8" rx="3.6"/><path d="m8 12.3 2.8 2.8 5.4-5.6"/>',
  timetable:
    '<rect x="3.6" y="5.2" width="16.8" height="15.2" rx="3"/><path d="M3.6 10h16.8M8 3v4M16 3v4"/><g fill="currentColor" stroke="none"><circle cx="8" cy="13.6" r="1"/><circle cx="12" cy="13.6" r="1"/><circle cx="16" cy="13.6" r="1"/><circle cx="8" cy="17" r="1"/><circle cx="12" cy="17" r="1"/><circle cx="16" cy="17" r="1"/></g>',
  settings:
    '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
  import: '<rect x="4" y="6.2" width="16" height="13.8" rx="3"/><path d="M8.6 3.6v4.2M15.4 3.6v4.2"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  image: '<rect x="3.6" y="5" width="16.8" height="14" rx="2.4"/><circle cx="8.6" cy="9.8" r="1.5"/><path d="m20.4 15.4-4.5-4.5L7.2 19"/>',
  expand: '<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>',
  shrink: '<path d="M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5"/>',
  stop: '<rect x="6.6" y="6.6" width="10.8" height="10.8" rx="2.2" fill="currentColor" stroke="none"/>',
  key: '<circle cx="8" cy="15.5" r="4"/><path d="m10.9 12.6 8.6-8.6M16.6 7l2.4 2.4M14.2 9.4l2 2"/>',
  send: '<path fill="currentColor" stroke="none" d="M3.2 4.2 21.4 12 3.2 19.8l2.6-6.6L14.6 12l-8.8-1.2z"/>',
  system: '<rect x="3" y="4.5" width="18" height="12" rx="2"/><path d="M8.5 20h7M12 16.5V20"/>',
  light:
    '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6"/>',
  dark: '<path d="M20 14.2A8.3 8.3 0 0 1 9.8 4a8.3 8.3 0 1 0 10.2 10.2Z"/>',
  close: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
  prev: '<path d="m14.5 6-6 6 6 6"/>',
  next: '<path d="m9.5 6 6 6-6 6"/>',
  check: '<path d="m5.5 12.5 4.2 4.2 8.8-9.2"/>',
  alert: '<path d="M12 3.8 2.8 19.6h18.4z"/><path d="M12 10v4.4"/><circle cx="12" cy="17" r="0.4" fill="currentColor"/>',
  clock: '<circle cx="12" cy="12" r="8.4"/><path d="M12 7.4V12l3 2"/>',
  bell: '<path d="M6.2 16.6V11a5.8 5.8 0 0 1 11.6 0v5.6l1.6 1.8H4.6z"/><path d="M10 20.4a2.2 2.2 0 0 0 4 0"/>',
  moon: '<path d="M19 14.6A7.6 7.6 0 0 1 9.4 5a7.6 7.6 0 1 0 9.6 9.6Z"/>',
} as const

export type IconName = keyof typeof ICONS
</script>

<template>
  <!-- eslint-disable-next-line vue/no-v-html：内容是上面写死的常量，不含外来数据 -->
  <svg class="icon" viewBox="0 0 24 24" aria-hidden="true" v-html="ICONS[name]"></svg>
</template>

<style scoped>
.icon {
  flex: none;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
}
</style>
