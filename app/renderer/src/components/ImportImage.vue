<script setup lang="ts">
/**
 * 核对页左边：校正后的课表图，每条课画一个框；标黄的框是黄的，选中的加粗并自动滚到看得见的地方。
 * 坐标是识别服务输出的 normalized.jpg 上的像素，用 SVG 的 viewBox 跟着图片一起缩放，放大缩小都对得上。
 * 点框 = 选中那条课（和点右边网格一样）。
 */
import { nextTick, ref, watch } from 'vue'
import type { Box } from '@shared/timetable-import'
import AppIcon from './AppIcon.vue'

export interface ImageMark {
  key: string
  box: Box
  /** flag：还有没解除的标黄；ok：没问题或已确认 */
  state: 'flag' | 'ok'
  label: string
}

const props = defineProps<{
  url: string
  width: number
  height: number
  marks: ImageMark[]
  selected: string | null
}>()
const emit = defineEmits<{ select: [key: string] }>()

const zoom = ref(1)
const scroller = ref<HTMLElement | null>(null)

function setZoom(z: number) {
  zoom.value = Math.min(4, Math.max(1, Math.round(z * 100) / 100))
}

/** 选中的框滚到中间（左右、上下都要），放大时尤其需要 */
watch(
  () => props.selected,
  async (key) => {
    if (!key) return
    await nextTick()
    // 只滚原图这个框，不用 scrollIntoView（它会连整页一起滚）
    const sc = scroller.value
    const el = sc?.querySelector<SVGRectElement>(`rect[data-key="${key}"]`)
    if (!sc || !el) return
    const r = el.getBoundingClientRect()
    const box = sc.getBoundingClientRect()
    sc.scrollTop += r.top + r.height / 2 - (box.top + box.height / 2)
    sc.scrollLeft += r.left + r.width / 2 - (box.left + box.width / 2)
  },
  { immediate: true },
)

const selectedMark = (key: string) => key === props.selected
</script>

<template>
  <div class="image-pane">
    <div class="zoom" role="group" aria-label="缩放原图">
      <button type="button" class="nav" aria-label="缩小" :disabled="zoom <= 1" @click="setZoom(zoom - 0.5)">−</button>
      <span aria-live="polite">{{ Math.round(zoom * 100) }}%</span>
      <button type="button" class="nav" aria-label="放大" :disabled="zoom >= 4" @click="setZoom(zoom + 0.5)">+</button>
      <button type="button" class="btn small" :disabled="zoom === 1" @click="setZoom(1)"><AppIcon name="shrink" />适应宽度</button>
    </div>
    <div ref="scroller" class="scroller" data-smoke="import-image">
      <div class="canvas" :style="{ width: `${zoom * 100}%` }">
        <img :src="url" alt="校正后的课表原图" draggable="false" />
        <svg :viewBox="`0 0 ${width} ${height}`" preserveAspectRatio="none" aria-hidden="true">
          <rect
            v-for="m in marks"
            :key="m.key"
            :data-key="m.key"
            :x="m.box[0]"
            :y="m.box[1]"
            :width="m.box[2]"
            :height="m.box[3]"
            :class="[m.state, { selected: selectedMark(m.key) }]"
            rx="6"
            @click="emit('select', m.key)"
          >
            <title>{{ m.label }}</title>
          </rect>
        </svg>
      </div>
    </div>
  </div>
</template>

<style scoped>
.image-pane {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-height: 0;
}
.zoom {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  color: var(--ink-2);
  font-variant-numeric: tabular-nums;
}
.zoom span {
  min-width: 3.2em;
  text-align: center;
}
.nav {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  font: inherit;
  font-size: 18px;
  color: var(--ink);
  background: var(--card);
  border: 1.5px solid var(--line-strong);
  border-radius: 8px;
  cursor: pointer;
}
.nav:disabled {
  opacity: 0.4;
  cursor: default;
}
.scroller {
  flex: 1;
  min-height: 0;
  overflow: auto;
  border: 1.5px solid var(--line-strong);
  border-radius: 12px;
  background: var(--bg-side);
}
.canvas {
  position: relative;
}
.canvas img {
  display: block;
  width: 100%;
  height: auto;
  user-select: none;
}
.canvas svg {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}
rect {
  fill: transparent;
  stroke: var(--leaf-line);
  stroke-width: 3;
  vector-effect: non-scaling-stroke;
  cursor: pointer;
  transition: fill 0.15s ease;
}
rect.ok {
  stroke-width: 1.5;
}
rect.flag {
  fill: var(--flag-edge);
  fill-opacity: 0.18;
  stroke: var(--flag-edge);
  stroke-width: 2;
}
rect:hover {
  fill: var(--leaf-hi);
  fill-opacity: 0.35;
}
rect.selected {
  stroke: var(--logo);
  stroke-width: 4;
  fill: var(--leaf);
  fill-opacity: 0.3;
}
rect.flag.selected {
  stroke: var(--warn);
  fill: var(--flag-edge);
  fill-opacity: 0.28;
}
</style>
