<script setup lang="ts">
/**
 * 今日课程卡：今天有哪些课、几点到几点、在哪，哪节已经下课、哪节正在上。
 * 课表页顶上用它；以后桌面右上角的卡片（23 号分支）也用它。
 * 数据走 timetable:day（主进程按课表 + 周次位图算，再叠上调课）。
 * 调过的课带标签：停课、调走的灰着划掉；调来的写原来几点；改教室的写原教室；补课。
 */
import { computed, ref, watch } from 'vue'
import { WEEKDAY_NAMES, dayText, periodLabel, shortDate, weekdayOf, type DayCourse, type DayInfo, type OverrideAction } from '@shared/timetable'
import { courseTone, errorText, lessonState, nowMinutes, timetable, timetableVersion, today } from '../timetable'

const day = ref<DayInfo | null>(null)
const error = ref<string | null>(null)

async function load() {
  try {
    day.value = await window.gsd.invoke('timetable:day', today.value)
    error.value = null
  } catch (e) {
    error.value = errorText(e)
  }
}
// 跨天、课表或学期改了：重查
watch([today, timetableVersion], load, { immediate: true })

const STATE_TEXT = { done: '已下课', now: '正在上', next: '', gone: '' } as const

const meta = computed(() => {
  const w = day.value?.week
  if (!w) return WEEKDAY_NAMES[weekdayOf(today.value)]
  const weekText = w.inTerm ? `第 ${w.week} 周 · ${w.parity === 'odd' ? '单周' : '双周'} · ` : ''
  return `${weekText}${WEEKDAY_NAMES[w.weekday]}`
})

/** 调课标签：动作（决定颜色）和文字 */
function flagOf(c: DayCourse, gone: boolean): { action: OverrideAction; text: string } | null {
  const o = c.override
  if (!o) return null
  if (gone) return o.to ? { action: 'move', text: `调到 ${o.to.date === today.value ? '' : dayText(o.to.date) + ' '}${o.to.start}` } : { action: 'cancel', text: '停课' }
  if (o.action === 'room') return { action: 'room', text: `改教室 · 原 ${o.from?.room || '没写'}` }
  if (o.action === 'move' && o.from) {
    return { action: 'move', text: `调课 · 原 ${o.from.date === today.value ? '' : dayText(o.from.date) + ' '}${o.from.start}` }
  }
  return { action: o.action, text: '补课' }
}

const items = computed(() =>
  [
    ...(day.value?.courses ?? []).map((c) => ({
      ...c,
      key: `c${c.slotId ?? 'x'}-${c.override?.id ?? 0}`,
      state: lessonState(c.startMin, c.endMin, nowMinutes.value),
      flag: flagOf(c, false),
    })),
    ...(day.value?.removed ?? []).map((c) => ({
      ...c,
      key: `r${c.slotId}-${c.override?.id ?? 0}`,
      state: 'gone' as const,
      flag: flagOf(c, true),
    })),
  ].sort((a, b) => a.startMin - b.startMin || a.key.localeCompare(b.key)),
)

const termStart = computed(() => (timetable.value?.week1Monday ? shortDate(timetable.value.week1Monday) : ''))
</script>

<template>
  <section class="card today" aria-labelledby="today-courses-title">
    <header>
      <h3 id="today-courses-title">今日课程</h3>
      <span class="meta">{{ meta }}</span>
    </header>

    <p v-if="error" class="empty bad" role="alert">读不到今天的课：{{ error }}</p>
    <template v-else-if="day">
      <p v-if="day.status === 'no_term'" class="empty">
        还不知道今天是第几周。<RouterLink to="/settings/term">去设置学期</RouterLink>
      </p>
      <p v-else-if="day.status === 'before_term'" class="empty">学期还没开始，第 1 周从 {{ termStart }} 开始。</p>
      <p v-else-if="day.status === 'after_term'" class="empty">这学期已经结束了。</p>
      <p v-else-if="items.length === 0" class="empty">今天没有课。</p>
      <p v-else-if="day.courses.length === 0" class="empty">今天的课都调走了。</p>
      <ol v-else>
        <li
          v-for="c in items"
          :key="c.key"
          :class="c.state"
          :style="{ '--tone': `var(--course-${courseTone(c.courseId)}-edge)` }"
          :data-smoke="c.state === 'gone' ? 'today-gone' : 'today-course'"
        >
          <time>{{ c.start }}–{{ c.end }}</time>
          <span class="name">{{ c.name }}</span>
          <span class="flag"><span v-if="c.flag" class="badge" :class="c.flag.action">{{ c.flag.text }}</span></span>
          <span class="where">{{ [c.room, periodLabel(c.startPeriod, c.endPeriod)].filter(Boolean).join(' · ') }}</span>
          <span v-if="STATE_TEXT[c.state]" class="state">{{ STATE_TEXT[c.state] }}</span>
        </li>
      </ol>
    </template>
  </section>
</template>

<style scoped>
.today {
  padding: 14px 18px;
  container-type: inline-size;
}
header {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 6px;
}
header h3 {
  margin: 0;
  font-size: 16px;
  font-weight: 700;
  color: var(--ink);
}
.meta {
  font-size: 13.5px;
  color: var(--ink-2);
}
.empty {
  color: var(--ink-2);
  font-size: 14.5px;
  padding: 4px 0;
}
.empty a {
  margin-left: 6px;
  color: var(--logo);
}
.bad {
  color: var(--bad);
}

ol {
  list-style: none;
}
li {
  display: grid;
  grid-template-columns: 104px minmax(0, 1fr) auto auto auto;
  align-items: center;
  gap: 12px;
  padding: 7px 0 7px 12px;
  border-left: 4px solid var(--tone);
  border-radius: 2px;
  transition: opacity 0.3s ease;
}
li + li {
  margin-top: 6px;
}
time {
  font-variant-numeric: tabular-nums;
  font-weight: 600;
}
.name {
  font-weight: 700;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.where {
  color: var(--ink-2);
  font-size: 13.5px;
  white-space: nowrap;
}
.state {
  font-size: 12.5px;
  padding: 1px 8px;
  border-radius: 99px;
  color: var(--ink-2);
  border: 1px solid var(--line-strong);
}
li.now {
  background: var(--leaf);
  color: var(--leaf-ink);
}
li.now .state {
  color: var(--leaf-ink);
  border-color: var(--leaf-line);
}
li.now .where {
  color: inherit;
}
li.done {
  opacity: 0.55;
}
li.gone {
  opacity: 0.6;
  border-left-style: dashed;
}
li.gone time,
li.gone .name {
  text-decoration: line-through;
  color: var(--ink-2);
}
.flag:empty {
  display: none;
}
/* 窄的时候（桌面卡片约 360 px）：教室、节次换到第二行，课名不被挤成一个字（Windows 12-15 复测） */
@container (max-width: 420px) {
  li {
    grid-template-columns: auto minmax(0, 1fr) auto auto;
    gap: 2px 10px;
  }
  .where {
    grid-column: 2 / -1;
    grid-row: 2;
    font-size: 12.5px;
  }
}
</style>
