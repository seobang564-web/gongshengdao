<script setup lang="ts">
/**
 * 设置 → 学期与节次。
 *   学期：只问「今天是第几周」，星期几按今天算，倒推出第 1 周周一（SPEC-TM-1）。
 *   节次：填一天几节、第 1 节开始、课时、短休 / 长休、第 5 / 9 节开始，下面马上推出各节起止（SPEC-TM-2）；
 *         推出来以后每一行还能手改。改上面的设置会重新生成下面的表（手改的会被覆盖，有提示）。
 * 换算都在 @shared/timetable 里，主进程保存时会再查一遍。
 */
import { computed, reactive, ref, watch } from 'vue'
import {
  MAX_PERIODS,
  MIN_PERIODS,
  TERM_WEEKS,
  WEEKDAY_NAMES,
  breakBefore,
  derivePeriods,
  shortDate,
  teachingWeek,
  toMinutes,
  validatePeriods,
  week1MondayFrom,
  weekdayOf,
  type PeriodRule,
  type PeriodTime,
} from '@shared/timetable'
import { ensureTimetable, errorText, reloadTimetable, timetable, today } from '../timetable'

void ensureTimetable()

// —— 学期 ——
const weekInput = ref<number | null>(null)
const termSaving = ref(false)
const termMessage = ref<{ ok: boolean; text: string } | null>(null)

const savedMonday = computed(() => timetable.value?.week1Monday ?? null)
const savedWeek = computed(() => (savedMonday.value ? teachingWeek(today.value, savedMonday.value) : null))
// 打开时把输入框填成现在算出来的周次（在学期里的话）
watch(
  savedWeek,
  (w) => {
    if (weekInput.value === null && w?.inTerm) weekInput.value = w.week
  },
  { immediate: true },
)

const weekValid = computed(
  () => weekInput.value !== null && Number.isInteger(weekInput.value) && weekInput.value >= 1 && weekInput.value <= TERM_WEEKS,
)
const previewMonday = computed(() => (weekValid.value ? week1MondayFrom(today.value, weekInput.value!) : null))
const termChanged = computed(() => previewMonday.value !== null && previewMonday.value !== savedMonday.value)

function longDate(date: string): string {
  return `${date.slice(0, 4)}年${shortDate(date)}`
}

async function saveTerm() {
  if (!weekValid.value) return
  termSaving.value = true
  termMessage.value = null
  try {
    const monday = await window.gsd.invoke('term:set', { date: today.value, week: weekInput.value! })
    await reloadTimetable()
    termMessage.value = { ok: true, text: `已保存：第 1 周周一是 ${longDate(monday)}。` }
  } catch (e) {
    termMessage.value = { ok: false, text: errorText(e) }
  } finally {
    termSaving.value = false
  }
}

// —— 节次 ——
const rule = reactive<PeriodRule>({ count: 10, firstStart: '08:00', length: 45, shortBreak: 5, longBreak: 25, p5Start: '14:00', p9Start: '19:00' })
const rows = ref<PeriodTime[]>([])
const ruleError = ref<string | null>(null)
const periodSaving = ref(false)
const periodMessage = ref<{ ok: boolean; text: string } | null>(null)
let loaded = false

// 第一次拿到课表时，用库里的设置和行（可能手改过）填表；之后只在用户改设置时重新生成
watch(
  timetable,
  (t) => {
    if (!t || loaded) return
    loaded = true
    Object.assign(rule, t.rule)
    rows.value = t.periods.map((r) => ({ ...r }))
  },
  { immediate: true },
)

const derived = computed<PeriodTime[] | null>(() => {
  try {
    return derivePeriods({ ...rule })
  } catch {
    return null
  }
})
const edited = computed(() => derived.value !== null && JSON.stringify(derived.value) !== JSON.stringify(rows.value))

function regenerate() {
  periodMessage.value = null
  try {
    rows.value = derivePeriods({ ...rule })
    ruleError.value = null
  } catch (e) {
    ruleError.value = errorText(e)
  }
}

const rowErrors = computed(() => validatePeriods(rows.value))
const savedRows = computed(() => JSON.stringify(timetable.value?.periods ?? []))
const periodsChanged = computed(
  () => JSON.stringify(rows.value) !== savedRows.value || JSON.stringify(timetable.value?.rule) !== JSON.stringify(rule),
)

const BREAK_NAME = { short: '短休息', long: '长休息', fixed: '' } as const
function gapText(i: number): string {
  if (i === 0) return '—'
  const prev = rows.value[i - 1]
  const row = rows.value[i]
  let minutes: number
  try {
    minutes = toMinutes(row.start) - toMinutes(prev.end)
  } catch {
    return ''
  }
  const kind = breakBefore(row.period)
  const span = minutes >= 60 ? `${Math.floor(minutes / 60)} 小时${minutes % 60 ? ` ${minutes % 60} 分钟` : ''}` : `${minutes} 分钟`
  if (kind === 'fixed') return `${row.period === 5 ? '午休' : '晚饭'} ${span}`
  return `${kind ? BREAK_NAME[kind] : ''} ${span}`
}

async function savePeriods() {
  if (rowErrors.value.length || ruleError.value) return
  periodSaving.value = true
  periodMessage.value = null
  try {
    const saved = await window.gsd.invoke('periods:set', { rule: { ...rule }, rows: rows.value.map((r) => ({ ...r })) })
    rows.value = saved.map((r) => ({ ...r }))
    await reloadTimetable()
    periodMessage.value = { ok: true, text: `已保存：一天 ${saved.length} 节。` }
  } catch (e) {
    periodMessage.value = { ok: false, text: errorText(e) }
  } finally {
    periodSaving.value = false
  }
}
</script>

<template>
  <div>
    <div class="card rise">
      <h3 id="term-title">学期</h3>
      <form class="term" aria-labelledby="term-title" @submit.prevent="saveTerm">
        <label class="question">
          今天（{{ shortDate(today) }} {{ WEEKDAY_NAMES[weekdayOf(today)] }}）是第
          <input v-model.number="weekInput" type="number" :min="1" :max="TERM_WEEKS" required data-smoke="week-input" />
          周
        </label>
        <button class="btn small leaf" type="submit" :disabled="!termChanged || termSaving" :aria-busy="termSaving">保存</button>
      </form>
      <p class="hint" aria-live="polite">
        <template v-if="previewMonday && termChanged">按这个算，第 1 周周一是 {{ longDate(previewMonday) }}。</template>
        <template v-else-if="savedMonday && savedWeek">
          第 1 周周一是 {{ longDate(savedMonday) }}；今天
          <template v-if="savedWeek.inTerm">第 {{ savedWeek.week }} 周 · {{ savedWeek.parity === 'odd' ? '单周' : '双周' }}。</template>
          <template v-else-if="savedWeek.week < 1">学期还没开始。</template>
          <template v-else>这学期已经结束。</template>
        </template>
        <template v-else>不用记开学日期，只要知道现在是第几周（1–{{ TERM_WEEKS }}）。</template>
      </p>
      <p v-if="termMessage" class="msg" :class="termMessage.ok ? 'ok' : 'bad'" role="status">{{ termMessage.text }}</p>
    </div>

    <div class="card rise">
      <h3>节次</h3>
      <div class="rule" @change="regenerate">
        <label>
          <span>一天几节</span>
          <input v-model.number="rule.count" type="number" :min="MIN_PERIODS" :max="MAX_PERIODS" />
        </label>
        <label>
          <span>第 1 节开始</span>
          <input v-model="rule.firstStart" type="time" />
        </label>
        <label>
          <span>每节（分钟）</span>
          <input v-model.number="rule.length" type="number" min="10" max="180" />
        </label>
        <label>
          <span>短休息（分钟）</span>
          <input v-model.number="rule.shortBreak" type="number" min="0" max="120" />
        </label>
        <label>
          <span>长休息（分钟）</span>
          <input v-model.number="rule.longBreak" type="number" min="0" max="120" />
        </label>
        <label>
          <span>第 5 节开始</span>
          <input v-model="rule.p5Start" type="time" :disabled="rule.count < 5" />
        </label>
        <label>
          <span>第 9 节开始</span>
          <input v-model="rule.p9Start" type="time" :disabled="rule.count < 9" />
        </label>
      </div>
      <p class="hint">
        1→2、3→4、5→6、7→8、9→10 之间是短休息，2→3、6→7 之间是长休息，第 10 节以后都是短休息；
        午休、晚饭长短各校不同，所以第 5、9 节直接填。改上面的设置会重新生成下表，下表每一行也能手改。
      </p>
      <p v-if="ruleError" class="msg bad" role="alert">{{ ruleError }}</p>

      <table class="periods">
        <thead>
          <tr>
            <th scope="col">节次</th>
            <th scope="col">上课</th>
            <th scope="col">下课</th>
            <th scope="col">和上一节之间</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(row, i) in rows" :key="row.period" :class="{ gap: breakBefore(row.period) === 'fixed' }">
            <th scope="row">第 {{ row.period }} 节</th>
            <td><input v-model="row.start" type="time" :aria-label="`第 ${row.period} 节上课时间`" /></td>
            <td><input v-model="row.end" type="time" :aria-label="`第 ${row.period} 节下课时间`" /></td>
            <td class="gap-text">{{ gapText(i) }}</td>
          </tr>
        </tbody>
      </table>
      <ul v-if="rowErrors.length" class="msg bad">
        <li v-for="e in rowErrors" :key="e">{{ e }}</li>
      </ul>

      <div class="actions">
        <button v-if="edited" class="btn small" type="button" @click="regenerate">按上面的设置重新生成</button>
        <span v-if="edited" class="hint">下表手改过</span>
        <span class="spacer"></span>
        <button
          class="btn small leaf"
          type="button"
          :disabled="!periodsChanged || rowErrors.length > 0 || !!ruleError || periodSaving"
          :aria-busy="periodSaving"
          @click="savePeriods"
        >
          保存节次
        </button>
      </div>
      <p v-if="periodMessage" class="msg" :class="periodMessage.ok ? 'ok' : 'bad'" role="status">{{ periodMessage.text }}</p>
    </div>
  </div>
</template>

<style scoped>
.term {
  display: flex;
  align-items: center;
  gap: 14px;
}
.question {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 16px;
}
input {
  height: 34px;
  padding: 0 8px;
  font: inherit;
  font-size: 14.5px;
  color: var(--ink);
  background: var(--bg);
  border: 1.5px solid var(--line-strong);
  border-radius: 8px;
  min-width: 0;
}
input:disabled {
  opacity: 0.45;
}
.question input {
  width: 64px;
  text-align: center;
  font-size: 16px;
  font-weight: 700;
}
.hint {
  margin-top: 10px;
  font-size: 13.5px;
  color: var(--ink-2);
}
.msg {
  margin-top: 8px;
  font-size: 14px;
}
ul.msg {
  padding-left: 1.2em;
}
.ok {
  color: var(--ok);
}
.bad {
  color: var(--bad);
}

.rule {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(118px, 1fr));
  gap: 10px 12px;
}
.rule label {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.rule span {
  font-size: 13px;
  color: var(--ink-2);
}

.periods {
  width: 100%;
  margin-top: 14px;
  border-collapse: collapse;
  font-size: 14.5px;
}
.periods th,
.periods td {
  padding: 4px 8px;
  text-align: left;
  border-top: 1px solid var(--line);
}
.periods thead th {
  font-size: 13px;
  font-weight: 600;
  color: var(--ink-2);
  border-top: 0;
}
.periods tbody th {
  font-weight: 600;
  white-space: nowrap;
}
.periods tr.gap > * {
  border-top: 2px solid var(--line-strong);
}
/* 时间框按系统区域显示，中文是「上午 08:30」，要留够宽度 */
.periods input {
  width: 150px;
}
.gap-text {
  color: var(--ink-2);
  font-size: 13.5px;
}

.actions {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 12px;
}
.actions .hint {
  margin: 0;
}
.spacer {
  flex: 1;
}
</style>
