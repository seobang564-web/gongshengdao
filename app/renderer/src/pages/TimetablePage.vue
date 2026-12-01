<script setup lang="ts">
/**
 * 课程表：今日课程卡 + 一周的课（星期 × 节次）。
 *
 * - 默认看本周，可以往前、往后翻；本周不上的课默认不显示，勾上「显示不在这周的课」就淡淡地画出来。
 * - 点空格新建一门课（星期、节次预填好），点课程修改。
 * - 周六、周日整个学期都没课时收窄。
 * - 没设学期时不知道是第几周：所有课都画出来，顶上提示去设置。
 * - 调课（3 号分支）：这周被停课、调走的课虚线划掉，改了教室的显示新教室，调来的课和补课单独画一块，都带标签；
 *   调课在页面里用 coursesOnDate 叠加（和主进程同一套），点调来的 / 补课的块去「设置 → 调课」。
 * 「导入课表」（识别 + 核对页）是 8–10 号分支的事，按钮先放着、点不了。
 */
import { computed, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import {
  TERM_WEEKS,
  WEEKDAY_SHORT,
  breakBefore,
  coursesOnDate,
  dateOfWeek,
  dayText,
  hasWeek,
  periodLabel,
  shortDate,
  weekdayOf,
  type Course,
  type DayCourse,
  type DayInfo,
  type LessonPlace,
  type OverrideAction,
} from '@shared/timetable'
import AppIcon from '../components/AppIcon.vue'
import CourseEditor from '../components/CourseEditor.vue'
import LeafSprig from '../components/LeafSprig.vue'
import TodayCourses from '../components/TodayCourses.vue'
import {
  courseTone,
  currentWeek,
  ensureTimetable,
  reloadTimetable,
  timetable,
  timetableError,
  timetableSource,
  today,
} from '../timetable'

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

// —— 这周每天叠加调课以后的课（没设学期时是 null） ——
const weekDates = computed(() =>
  [1, 2, 3, 4, 5, 6, 7].map((d) =>
    week1Monday.value && viewWeek.value !== null ? dateOfWeek(week1Monday.value, viewWeek.value, d) : null,
  ),
)
const days = computed<(DayInfo | null)[]>(() =>
  weekDates.value.map((date) => (date && timetableSource.value ? coursesOnDate(date, timetableSource.value) : null)),
)
/** 这天多出来的课：从别处调来的、补课 */
function addedOn(day: DayInfo | null): DayCourse[] {
  return (day?.courses ?? []).filter((c) => c.override?.action === 'makeup' || (c.override?.action === 'move' && c.override.from))
}

// —— 列：周一到周日，周末整个学期没课（这周也没调来 / 补课）就收窄 ——
const columns = computed(() =>
  [1, 2, 3, 4, 5, 6, 7].map((d) => {
    const date = weekDates.value[d - 1]
    const used = courses.value.some((c) => c.slots.some((s) => s.weekday === d)) || addedOn(days.value[d - 1]).length > 0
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
/** normal 照常；off 这周不上；gone 这周停课或调走；room 这周改了教室；added 调来的或补课 */
type BlockKind = 'normal' | 'off' | 'gone' | 'room' | 'added'
interface Block {
  key: string
  course: Course
  weekday: number
  startPeriod: number
  endPeriod: number
  room: string
  /** 块里第三行小字：周次，或调课的说明 */
  sub: string
  kind: BlockKind
  /** 调课标签 */
  badge: { action: OverrideAction; text: string } | null
  /** 给读屏和悬停提示的完整说明 */
  label: string
  lane: number
  lanes: number
}

/** 「周六 3-4节」；不在这周就带上日期 */
function placeText(p: LessonPlace): string {
  const inWeek = weekDates.value.includes(p.date)
  return `${inWeek ? WEEKDAY_SHORT[weekdayOf(p.date)] : dayText(p.date)} ${periodLabel(p.startPeriod, p.endPeriod)}`
}

const blocks = computed<Block[]>(() => {
  const list: Block[] = []
  for (const course of courses.value) {
    for (const slot of course.slots) {
      const active = viewWeek.value === null || hasWeek(slot.weeks, viewWeek.value)
      if (!active && !showAll.value) continue
      const day = active ? days.value[slot.weekday - 1] : null
      const gone = day?.removed.find((r) => r.slotId === slot.id)
      const roomed = day?.courses.find((c) => c.slotId === slot.id && c.override?.action === 'room')
      const when = `${WEEKDAY_SHORT[slot.weekday]} ${periodLabel(slot.startPeriod, slot.endPeriod)}`
      const b: Block = {
        key: `s${slot.id}`,
        course,
        weekday: slot.weekday,
        startPeriod: slot.startPeriod,
        endPeriod: slot.endPeriod,
        room: slot.room,
        sub: slot.weeksText,
        kind: active ? 'normal' : 'off',
        badge: null,
        label: [course.name, when, slot.room, slot.weeksText, active ? '' : '这周不上'].filter(Boolean).join('，'),
        lane: 0,
        lanes: 1,
      }
      if (gone?.override) {
        const to = gone.override.to
        b.kind = 'gone'
        b.badge = to ? { action: 'move', text: '调走' } : { action: 'cancel', text: '停课' }
        b.sub = to ? `→ ${placeText(to)}` : slot.weeksText
        b.label = [course.name, when, to ? `这周调到${placeText(to)}${to.room !== slot.room ? '，' + to.room : ''}` : '这周停课'].join('，')
      } else if (roomed?.override) {
        b.kind = 'room'
        b.room = roomed.room
        b.badge = { action: 'room', text: '改教室' }
        b.sub = `原 ${roomed.override.from?.room || '没写'}`
        b.label = [course.name, when, `这周教室改到 ${roomed.room}`, `原来 ${roomed.override.from?.room || '没写'}`].join('，')
      }
      list.push(b)
    }
  }
  // 调来的课、补课
  days.value.forEach((day, i) => {
    for (const c of addedOn(day)) {
      const course = courses.value.find((x) => x.id === c.courseId)
      if (!course || !c.override) continue
      const from = c.override.from
      const isMove = c.override.action === 'move'
      list.push({
        key: `o${c.override.id}`,
        course,
        weekday: i + 1,
        startPeriod: c.startPeriod,
        endPeriod: c.endPeriod,
        room: c.room,
        sub: isMove && from ? `原 ${placeText(from)}` : '',
        kind: 'added',
        badge: { action: c.override.action, text: isMove ? '调课' : '补课' },
        label: [
          course.name,
          `${WEEKDAY_SHORT[i + 1]} ${periodLabel(c.startPeriod, c.endPeriod)}`,
          c.room,
          isMove && from ? `从${placeText(from)}调来` : '补课',
          '点开去调课设置',
        ]
          .filter(Boolean)
          .join('，'),
        lane: 0,
        lanes: 1,
      })
    }
  })
  // 同一天时间重叠的（单双周不同的课、录重了的）并排放：按开始节次排序，一串互相重叠的分成几条道
  for (let d = 1; d <= 7; d++) {
    const rank = (b: Block) => (b.kind === 'off' ? 1 : 0)
    const day = list
      .filter((b) => b.weekday === d)
      .sort((a, b) => a.startPeriod - b.startPeriod || rank(a) - rank(b) || a.key.localeCompare(b.key))
    let cluster: Block[] = []
    let clusterEnd = 0
    const flush = () => {
      const laneEnds: number[] = []
      for (const b of cluster) {
        let lane = laneEnds.findIndex((end) => end < b.startPeriod)
        if (lane === -1) lane = laneEnds.length
        laneEnds[lane] = b.endPeriod
        b.lane = lane
      }
      for (const b of cluster) b.lanes = laneEnds.length
      cluster = []
    }
    for (const b of day) {
      if (cluster.length && b.startPeriod > clusterEnd) flush()
      cluster.push(b)
      clusterEnd = Math.max(clusterEnd, b.endPeriod)
    }
    if (cluster.length) flush()
  }
  return list
})

const router = useRouter()
function openBlock(b: Block) {
  if (b.kind === 'added') void router.push('/settings/override')
  else openEdit(b.course)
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
      <RouterLink v-if="viewWeek !== null" class="btn small" to="/settings/override">调课</RouterLink>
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
        :key="b.key"
        type="button"
        class="block"
        :class="b.kind"
        :style="{
          gridRow: `${b.startPeriod + 1} / ${b.endPeriod + 2}`,
          gridColumn: b.weekday + 1,
          '--lane': b.lane,
          '--lanes': b.lanes,
          '--tint': `var(--course-${courseTone(b.course.id)})`,
          '--edge': `var(--course-${courseTone(b.course.id)}-edge)`,
        }"
        :aria-label="b.label"
        :title="b.label"
        :data-smoke="b.badge ? 'override-block' : 'course-block'"
        @click="openBlock(b)"
      >
        <span v-if="b.badge" class="badge" :class="b.badge.action">{{ b.badge.text }}</span>
        <strong>{{ b.course.name }}</strong>
        <span v-if="b.room">{{ b.room }}</span>
        <small v-if="b.sub">{{ b.sub }}</small>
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
/* 调课：停课 / 调走的划掉；调来的、补课的虚线框 */
.block .badge {
  align-self: flex-start;
  margin-bottom: 1px;
  font-size: 11px;
  padding: 0 6px;
  background: var(--card);
}
.block.gone {
  background: none;
  border: 1.5px dashed var(--edge);
  border-left-width: 4px;
  opacity: 0.75;
}
.block.gone strong {
  text-decoration: line-through;
  color: var(--ink-2);
}
.block.added {
  outline: 1.5px dashed var(--edge);
  outline-offset: -1.5px;
}
.hint {
  color: var(--ink-2);
  font-size: 14.5px;
  padding: 0 6px;
}
</style>
