<script setup lang="ts">
/**
 * 核对页右边：「星期 × 节次」网格，每条草稿是一块（跨几节就占几行；同一时间的几条并排）。
 * 标黄的块黄底；标过黄、已经确认或改好的带一个小勾。点块选中，点空格新加一门课。
 */
import { computed, nextTick, ref, watch } from 'vue'
import { WEEKDAY_SHORT } from '@shared/timetable'
import type { Draft, Flag } from '@shared/timetable-import'
import AppIcon from './AppIcon.vue'

const props = defineProps<{
  drafts: Draft[]
  flags: Record<string, Flag[]>
  rows: number
  selected: string | null
}>()
const emit = defineEmits<{ select: [key: string]; add: [weekday: number, period: number] }>()

// 选中的课（比如点了「下一个待确认」或左边原图上的框）滚到看得见的地方
const root = ref<HTMLElement | null>(null)
watch(
  () => props.selected,
  async (key) => {
    if (!key) return
    await nextTick()
    // 只滚网格所在的那个滚动框，不用 scrollIntoView（它会连整页一起滚）
    const el = root.value?.querySelector<HTMLElement>(`[data-key="${key}"]`)
    let sc = root.value?.parentElement ?? null
    while (sc && !/(auto|scroll)/.test(getComputedStyle(sc).overflowY)) sc = sc.parentElement
    if (!el || !sc || sc.tagName === 'MAIN') return
    const r = el.getBoundingClientRect()
    const box = sc.getBoundingClientRect()
    if (r.top < box.top) sc.scrollTop -= box.top - r.top + 8
    else if (r.bottom > box.bottom) sc.scrollTop += r.bottom - box.bottom + 8
  },
  { immediate: true },
)

const columns = computed(() =>
  [1, 2, 3, 4, 5, 6, 7].map((d) => ({ weekday: d, narrow: d >= 6 && !props.drafts.some((x) => x.weekday === d) })),
)
const gridColumns = computed(() =>
  ['40px', ...columns.value.map((c) => (c.narrow ? 'minmax(28px, 0.35fr)' : 'minmax(0, 1fr)'))].join(' '),
)

interface Block {
  d: Draft
  lane: number
  lanes: number
  state: 'flag' | 'done' | 'ok'
  label: string
}

const blocks = computed<Block[]>(() => {
  const list: Block[] = props.drafts
    .filter((d) => d.weekday >= 1 && d.weekday <= 7 && d.startPeriod >= 1 && d.endPeriod >= d.startPeriod)
    .map((d) => {
      const f = props.flags[d.key] ?? []
      const state = f.some((x) => !x.resolved) ? 'flag' : f.length ? 'done' : 'ok'
      const label = [d.name || '（没有课程名）', d.room, d.weeksText, state === 'flag' ? '待确认' : ''].filter(Boolean).join('，')
      return { d, lane: 0, lanes: 1, state, label }
    })
  // 同一天时间重叠的并排放（和课程表周视图一样的分道）
  for (let day = 1; day <= 7; day++) {
    const items = list.filter((b) => b.d.weekday === day).sort((a, b) => a.d.startPeriod - b.d.startPeriod || a.d.key.localeCompare(b.d.key))
    let cluster: Block[] = []
    let end = 0
    const flush = () => {
      const ends: number[] = []
      for (const b of cluster) {
        let lane = ends.findIndex((e) => e < b.d.startPeriod)
        if (lane === -1) lane = ends.length
        ends[lane] = b.d.endPeriod
        b.lane = lane
      }
      for (const b of cluster) b.lanes = ends.length
      cluster = []
    }
    for (const b of items) {
      if (cluster.length && b.d.startPeriod > end) flush()
      cluster.push(b)
      end = Math.max(end, b.d.endPeriod)
    }
    if (cluster.length) flush()
  }
  return list
})
</script>

<template>
  <div ref="root" class="import-grid" :style="{ gridTemplateColumns: gridColumns, '--rows': rows }" role="grid" aria-label="识别出的课（星期 × 节次）">
    <div class="corner" style="grid-row: 1; grid-column: 1"></div>
    <div
      v-for="(c, i) in columns"
      :key="`h${c.weekday}`"
      class="day-head"
      :class="{ narrow: c.narrow }"
      :style="{ gridRow: 1, gridColumn: i + 2 }"
      role="columnheader"
    >
      {{ WEEKDAY_SHORT[c.weekday] }}
    </div>
    <template v-for="p in rows" :key="`p${p}`">
      <div class="period" :style="{ gridRow: p + 1, gridColumn: 1 }" role="rowheader">{{ p }}</div>
      <button
        v-for="(c, i) in columns"
        :key="`c${c.weekday}-${p}`"
        type="button"
        class="cell"
        :style="{ gridRow: p + 1, gridColumn: i + 2 }"
        :aria-label="`在${WEEKDAY_SHORT[c.weekday]}第 ${p} 节加一门课`"
        @click="emit('add', c.weekday, p)"
      ></button>
    </template>
    <button
      v-for="b in blocks"
      :key="b.d.key"
      type="button"
      class="block"
      :class="[b.state, { selected: b.d.key === selected }]"
      :style="{
        gridRow: `${b.d.startPeriod + 1} / ${Math.min(b.d.endPeriod, rows) + 2}`,
        gridColumn: b.d.weekday + 1,
        '--lane': b.lane,
        '--lanes': b.lanes,
      }"
      :aria-label="b.label"
      :aria-pressed="b.d.key === selected"
      :title="b.label"
      :data-smoke="b.state === 'flag' ? 'draft-flag' : 'draft'"
      :data-key="b.d.key"
      @click="emit('select', b.d.key)"
    >
      <strong>{{ b.d.name || '（没有课程名）' }}</strong>
      <span v-if="b.d.room">{{ b.d.room }}</span>
      <small>{{ b.d.weeksText || '没有周次' }}</small>
      <AppIcon v-if="b.state === 'done'" name="check" class="done-mark" />
      <AppIcon v-else-if="b.state === 'flag'" name="alert" class="flag-mark" />
    </button>
  </div>
</template>

<style scoped>
.import-grid {
  display: grid;
  grid-template-rows: 30px repeat(var(--rows), minmax(40px, auto));
  padding: 4px 6px 6px 2px;
}
.day-head {
  display: grid;
  place-items: center;
  font-weight: 700;
  font-size: 14px;
}
.day-head.narrow {
  color: var(--ink-3);
  font-weight: 400;
  font-size: 12px;
}
.period {
  display: grid;
  place-items: center;
  font-size: 13px;
  font-weight: 700;
  border-top: 1px solid var(--line);
}
.cell {
  border: 0;
  border-top: 1px solid var(--line);
  border-left: 1px dashed var(--line);
  background: transparent;
  cursor: pointer;
}
.cell:hover {
  background: var(--leaf-hi);
}
.block {
  position: relative;
  z-index: 1;
  justify-self: start;
  width: calc(100% / var(--lanes) - 4px);
  margin: 2px 2px 2px calc(100% * var(--lane) / var(--lanes) + 2px);
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 1px;
  padding: 4px 18px 4px 6px;
  overflow: hidden;
  font: inherit;
  text-align: left;
  color: var(--ink);
  background: var(--course-1);
  border: 0;
  border-left: 4px solid var(--course-1-edge);
  border-radius: 8px;
  cursor: pointer;
}
.block.flag {
  background: var(--flag-fill);
  border-left-color: var(--flag-edge);
  box-shadow: inset 0 0 0 1.5px var(--flag-edge);
}
.block.selected {
  outline: 2.5px solid var(--logo);
  outline-offset: 1px;
  z-index: 2;
}
.block.flag.selected {
  outline-color: var(--warn);
}
.block strong {
  font-size: 12px;
  line-height: 1.25;
  overflow-wrap: anywhere;
}
.block span,
.block small {
  font-size: 11px;
  line-height: 1.25;
  color: var(--ink-2);
  overflow-wrap: anywhere;
}
.done-mark,
.flag-mark {
  position: absolute;
  top: 4px;
  right: 3px;
  width: 14px;
  height: 14px;
}
.done-mark {
  color: var(--ok);
}
.flag-mark {
  color: var(--warn);
}
</style>
