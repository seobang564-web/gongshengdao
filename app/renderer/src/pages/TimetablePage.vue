<script setup lang="ts">
/**
 * 课程表：今日课程卡 + 一周的课（星期 × 节次）。
 *
 * - 默认看本周，可以往前、往后翻；本周不上的课默认不显示，勾上「显示不在这周的课」就淡淡地画出来。
 * - 点空格新建一门课（星期、节次预填好），点课程修改。
 * - 周六、周日整个学期都没课时收窄。
 * - 没设学期时不知道是第几周：所有课都画出来，顶上提示去设置。
 * 「导入课表」（识别 + 核对页）是 8–10 号分支的事，按钮先放着、点不了。
 */
import { computed, onMounted, ref, watch } from 'vue'
import {
  TERM_WEEKS,
  WEEKDAY_SHORT,
  breakBefore,
  dateOfWeek,
  hasWeek,
  periodLabel,
  shortDate,
  type Course,
  type Slot,
} from '@shared/timetable'
import AppIcon from '../components/AppIcon.vue'
import CourseEditor from '../components/CourseEditor.vue'
import LeafSprig from '../components/LeafSprig.vue'
import TodayCourses from '../components/TodayCourses.vue'
import { courseTone, currentWeek, ensureTimetable, reloadTimetable, timetable, timetableError, today } from '../timetable'

onMounted(ensureTimetable)

const periods = computed(() => timetable.value?.periods ?? [])
const courses = computed(() => timetable.value?.courses ?? [])
const week1Monday = computed(() => timetable.value?.week1Monday ?? null)

// —— 看第几周 ——
const viewWeek = ref<number | null>(null)
const thisWeek = computed(() => {
  const w = currentWeek.value?.week
  return w === undefined ? null : Math.min(Math.max(w, 1), TERM_WEEKS)
})
watch(thisWeek, (w) => (viewWeek.value = w), { immediate: true })
const showAll = ref(false)

function step(delta: number) {
  if (viewWeek.value === null) return
  viewWeek.value = Math.min(Math.max(viewWeek.value + delta, 1), TERM_WEEKS)
}

const subtitle = computed(() => {
  const w = currentWeek.value
  const date = shortDate(today.value)
  if (!w) return `${date} · 还没设学期，不知道今天是第几周`
  if (w.week < 1) return `${date} · 学期还没开始`
  if (w.week > TERM_WEEKS) return `${date} · 这学期已经结束`
  return `${date} · 第 ${w.week} 周 · ${w.parity === 'odd' ? '单周' : '双周'}`
})

// —— 列：周一到周日，周末整个学期没课就收窄 ——
const columns = computed(() =>
  [1, 2, 3, 4, 5, 6, 7].map((d) => {
    const date = week1Monday.value && viewWeek.value !== null ? dateOfWeek(week1Monday.value, viewWeek.value, d) : null
    const used = courses.value.some((c) => c.slots.some((s) => s.weekday === d))
    return {
      weekday: d,
      date,
      label: date ? `${Number(date.slice(5, 7))}/${Number(date.slice(8))}` : '',
      isToday: date === today.value,
      narrow: d >= 6 && !used,
    }
  }),
)
const gridColumns = computed(() =>
  ['64px', ...columns.value.map((c) => (c.narrow ? 'minmax(36px, 0.4fr)' : 'minmax(0, 1fr)'))].join(' '),
)

// —— 课程块 ——
interface Block {
  course: Course
  slot: Slot
  /** 这一周上不上（只有勾了「显示不在这周的课」时才会画出不上的） */
  active: boolean
  lane: number
  lanes: number
}

const blocks = computed<Block[]>(() => {
  const list: Block[] = []
  for (const course of courses.value) {
    for (const slot of course.slots) {
      const active = viewWeek.value === null || hasWeek(slot.weeks, viewWeek.value)
      if (!active && !showAll.value) continue
      list.push({ course, slot, active, lane: 0, lanes: 1 })
    }
  }
  // 同一天时间重叠的（单双周不同的课、录重了的）并排放：按开始节次排序，一串互相重叠的分成几条道
  for (let d = 1; d <= 7; d++) {
    const day = list
      .filter((b) => b.slot.weekday === d)
      .sort((a, b) => a.slot.startPeriod - b.slot.startPeriod || Number(b.active) - Number(a.active) || a.slot.id - b.slot.id)
    let cluster: Block[] = []
    let clusterEnd = 0
    const flush = () => {
      const laneEnds: number[] = []
      for (const b of cluster) {
        let lane = laneEnds.findIndex((end) => end < b.slot.startPeriod)
        if (lane === -1) lane = laneEnds.length
        laneEnds[lane] = b.slot.endPeriod
        b.lane = lane
      }
      for (const b of cluster) b.lanes = laneEnds.length
      cluster = []
    }
    for (const b of day) {
      if (cluster.length && b.slot.startPeriod > clusterEnd) flush()
      cluster.push(b)
      clusterEnd = Math.max(clusterEnd, b.slot.endPeriod)
    }
    if (cluster.length) flush()
  }
  return list
})

function blockLabel(b: Block): string {
  const parts = [b.course.name, `${WEEKDAY_SHORT[b.slot.weekday]} ${periodLabel(b.slot.startPeriod, b.slot.endPeriod)}`]
  if (b.slot.room) parts.push(b.slot.room)
  parts.push(b.slot.weeksText)
  if (!b.active) parts.push('这周不上')
  return parts.join('，')
}

// —— 录入 ——
const editing = ref<{ course: Course | null; preset: { weekday: number; period: number } | null } | null>(null)
function openNew(weekday = 1, period = 1) {
  editing.value = { course: null, preset: { weekday, period } }
}
function openEdit(course: Course) {
  editing.value = { course, preset: null }
}
async function afterChange() {
  editing.value = null
  await reloadTimetable()
}
</script>

<template>
  <section class="page timetable">
    <header class="page-head">
      <div class="page-title">
        <LeafSprig />
        <div>
          <h1 tabindex="-1">课程表</h1>
          <p class="sub">{{ subtitle }}</p>
        </div>
      </div>
      <button class="btn" type="button" disabled title="课表识别还没做（8–10 号分支），先手动录入">
        <AppIcon name="import" />导入课表
      </button>
    </header>

    <p v-if="timetableError" class="card bad" role="alert">读不到课表：{{ timetableError }}</p>

    <TodayCourses class="rise" />

    <div class="toolbar rise">
      <div v-if="viewWeek !== null" class="week-nav">
        <button type="button" class="nav" aria-label="上一周" :disabled="viewWeek <= 1" @click="step(-1)">
          <AppIcon name="prev" />
        </button>
        <strong aria-live="polite">第 {{ viewWeek }} 周</strong>
        <span class="parity">{{ viewWeek % 2 ? '单周' : '双周' }}</span>
        <button type="button" class="nav" aria-label="下一周" :disabled="viewWeek >= TERM_WEEKS" @click="step(1)">
          <AppIcon name="next" />
        </button>
        <button v-if="viewWeek !== thisWeek" type="button" class="btn small" @click="viewWeek = thisWeek">回到本周</button>
      </div>
      <p v-else class="no-term">
        还没设学期，下面显示全部课程。<RouterLink to="/settings/term">去设置</RouterLink>
      </p>
      <span class="spacer"></span>
      <label v-if="viewWeek !== null" class="toggle">
        <input v-model="showAll" type="checkbox" />显示不在这周的课
      </label>
      <button type="button" class="btn leaf small" @click="openNew()"><AppIcon name="plus" />添加课程</button>
    </div>

    <div
      v-if="periods.length"
      class="grid card rise"
      :style="{ gridTemplateColumns: gridColumns, '--rows': periods.length }"
      role="grid"
      aria-label="一周的课"
    >
      <div class="corner" style="grid-row: 1; grid-column: 1"></div>
      <div
        v-for="(col, i) in columns"
        :key="`h${col.weekday}`"
        class="day-head"
        :class="{ today: col.isToday, narrow: col.narrow }"
        :style="{ gridRow: 1, gridColumn: i + 2 }"
        role="columnheader"
      >
        <span>{{ WEEKDAY_SHORT[col.weekday] }}</span>
        <small v-if="col.label && !col.narrow">{{ col.label }}</small>
      </div>

      <template v-for="p in periods" :key="`p${p.period}`">
        <div
          class="period"
          :class="{ gap: breakBefore(p.period) === 'fixed' }"
          :style="{ gridRow: p.period + 1, gridColumn: 1 }"
          role="rowheader"
        >
          <strong>{{ p.period }}</strong>
          <small>{{ p.start }}</small>
          <small>{{ p.end }}</small>
        </div>
        <button
          v-for="(col, i) in columns"
          :key="`c${col.weekday}-${p.period}`"
          type="button"
          class="cell"
          :class="{ gap: breakBefore(p.period) === 'fixed', today: col.isToday }"
          :style="{ gridRow: p.period + 1, gridColumn: i + 2 }"
          :aria-label="`在${WEEKDAY_SHORT[col.weekday]}第 ${p.period} 节添加课程`"
          @click="openNew(col.weekday, p.period)"
        ></button>
      </template>

      <button
        v-for="b in blocks"
        :key="`b${b.slot.id}`"
        type="button"
        class="block"
        :class="{ off: !b.active }"
        :style="{
          gridRow: `${b.slot.startPeriod + 1} / ${b.slot.endPeriod + 2}`,
          gridColumn: b.slot.weekday + 1,
          '--lane': b.lane,
          '--lanes': b.lanes,
          '--tint': `var(--course-${courseTone(b.course.id)})`,
          '--edge': `var(--course-${courseTone(b.course.id)}-edge)`,
        }"
        :aria-label="blockLabel(b)"
        :title="blockLabel(b)"
        data-smoke="course-block"
        @click="openEdit(b.course)"
      >
        <strong>{{ b.course.name }}</strong>
        <span v-if="b.slot.room">{{ b.slot.room }}</span>
        <small>{{ b.slot.weeksText }}</small>
      </button>
    </div>

    <p v-if="timetable && courses.length === 0" class="hint">
      还没有课程。点上面的空格或「添加课程」手动录入；课表识别做好以后，也可以导入截图。
    </p>

    <CourseEditor
      v-if="editing"
      :course="editing.course"
      :preset="editing.preset"
      :periods="periods"
      :current-week="viewWeek"
      @saved="afterChange"
      @deleted="afterChange"
      @close="editing = null"
    />
  </section>
</template>

<style scoped>
.timetable {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.timetable .page-head {
  margin-bottom: 0;
}
.bad {
  color: var(--bad);
}

/* —— 工具条：翻周、显示全部、添加 —— */
.toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  padding: 0 4px;
}
.week-nav {
  display: flex;
  align-items: center;
  gap: 8px;
}
.week-nav strong {
  font-size: 18px;
  min-width: 4.5em;
  text-align: center;
}
.parity {
  color: var(--ink-2);
  font-size: 14px;
}
.nav {
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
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
.nav .icon {
  width: 18px;
  height: 18px;
}
.no-term {
  color: var(--ink-2);
  font-size: 14.5px;
}
.no-term a {
  color: var(--logo);
  margin-left: 4px;
}
.spacer {
  flex: 1;
}
.toggle {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--ink-2);
  font-size: 14px;
  cursor: pointer;
}

/* —— 周视图 —— */
.grid {
  display: grid;
  grid-template-rows: 44px repeat(var(--rows), 52px);
  padding: 6px 8px 8px 4px;
}
.day-head {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  line-height: 1.2;
  font-weight: 700;
  border-radius: 8px;
}
.day-head small {
  font-weight: 400;
  font-size: 12px;
  color: var(--ink-2);
}
.day-head.today {
  background: var(--leaf);
  color: var(--leaf-ink);
}
.day-head.today small {
  color: inherit;
}
.day-head.narrow {
  color: var(--ink-3);
  font-weight: 400;
  font-size: 13px;
}
.period {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  line-height: 1.15;
  border-top: 1px solid var(--line);
}
.period strong {
  font-size: 15px;
}
.period small {
  font-size: 11px;
  color: var(--ink-3);
  font-variant-numeric: tabular-nums;
}
.cell {
  border: 0;
  border-top: 1px solid var(--line);
  border-left: 1px dashed var(--line);
  background: transparent;
  cursor: pointer;
  transition: background-color 0.15s ease;
}
.cell.today {
  background: light-dark(rgb(211 219 176 / 0.18), rgb(61 85 52 / 0.18));
}
.cell:hover {
  background: var(--leaf-hi);
}
/* 午休、晚饭：第 5、9 节上面画粗一点的线 */
.period.gap,
.cell.gap {
  border-top: 2px solid var(--line-strong);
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
  padding: 5px 7px;
  overflow: hidden;
  font: inherit;
  text-align: left;
  color: var(--ink);
  background: var(--tint);
  border: 0;
  border-left: 4px solid var(--edge);
  border-radius: 8px;
  cursor: pointer;
  transition:
    transform 0.2s var(--ease-spring),
    box-shadow 0.2s ease;
}
.block:hover {
  transform: translateY(-1px);
  box-shadow: 0 6px 14px -8px light-dark(rgb(60 70 30 / 0.45), rgb(0 0 0 / 0.7));
  z-index: 2;
}
.block strong {
  font-size: 13.5px;
  line-height: 1.25;
  overflow-wrap: anywhere;
}
.block span,
.block small {
  font-size: 12px;
  color: var(--ink-2);
  line-height: 1.25;
  overflow-wrap: anywhere;
}
.block.off {
  opacity: 0.45;
  border-left-style: dashed;
}
.hint {
  color: var(--ink-2);
  font-size: 14.5px;
  padding: 0 6px;
}
</style>
