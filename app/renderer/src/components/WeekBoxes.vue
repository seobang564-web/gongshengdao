<script setup lang="ts">
/**
 * 20 个小方格：第几周上课。v-model 是周次位图（0 表示一周都没选，或者周次写法解析不了）。
 * 点方格切换那一周；current 是本周，画一个圈。
 */
import { TERM_WEEKS, hasWeek } from '@shared/timetable'

const props = defineProps<{ modelValue: number; current?: number | null; label: string }>()
const emit = defineEmits<{ 'update:modelValue': [bits: number] }>()

const WEEKS = Array.from({ length: TERM_WEEKS }, (_, i) => i + 1)

function toggle(week: number) {
  emit('update:modelValue', props.modelValue ^ (1 << (week - 1)))
}
</script>

<template>
  <div class="weeks" role="group" :aria-label="label">
    <button
      v-for="w in WEEKS"
      :key="w"
      type="button"
      :class="{ on: hasWeek(modelValue, w), current: current === w }"
      :aria-pressed="hasWeek(modelValue, w)"
      :aria-label="`第 ${w} 周`"
      @click="toggle(w)"
    >
      {{ w }}
    </button>
  </div>
</template>

<style scoped>
.weeks {
  display: grid;
  grid-template-columns: repeat(10, 1fr);
  gap: 4px;
}
button {
  height: 26px;
  padding: 0;
  font: inherit;
  font-size: 12.5px;
  font-variant-numeric: tabular-nums;
  color: var(--ink-3);
  background: transparent;
  border: 1px solid var(--line-strong);
  border-radius: 6px;
  cursor: pointer;
  transition:
    background-color 0.15s ease,
    transform 0.2s var(--ease-spring);
}
button:hover {
  transform: translateY(-1px);
}
button.on {
  color: var(--leaf-ink);
  background: var(--leaf);
  border-color: var(--leaf-line);
  font-weight: 600;
}
button.current {
  box-shadow: 0 0 0 2px var(--gold);
}
</style>
