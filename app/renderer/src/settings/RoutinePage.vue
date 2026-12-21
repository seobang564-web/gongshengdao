<script setup lang="ts">
/**
 * 设置 → 作息（5 号分支）：排程只往这些时间以外的空档里排（开题 4.3）。
 *   时间窗口：几点开始安排、几点以后不再安排。
 *   缓冲：上课前路程、下课后路程 + 休息、其他占用后、同一任务两段之间。
 *   分段：新任务默认每段多长、多短的空闲段只放每日必做；「更多」里是不常改的几项。
 *   作息固定项：早饭、午休、晚饭这类每天固定的占用，每一项可以单独设结束后的缓冲。
 * 保存以后主进程马上重排（只动当前时刻之后）。检查用和主进程同一套 validateScheduleConfig / validateRoutineInput。
 * 提醒的设置（提前多久、截止风险的最短间隔）在「设置 → 提醒」（7 号分支）；睡觉时段跟着这里的时间窗口走。
 */
import { computed, onMounted, reactive, ref } from 'vue'
import { validateRoutineInput, validateScheduleConfig, type RoutineInput, type RoutineItem, type ScheduleConfig } from '@shared/schedule'
import { WEEKDAY_SHORT } from '@shared/timetable'
import AppIcon from '../components/AppIcon.vue'
import { errorText } from '../timetable'
import { reloadTodo } from '../todo'

type NumKey = Exclude<keyof ScheduleConfig, 'dayStart' | 'dayEnd'>
interface NumField {
  key: NumKey
  label: string
  hint?: string
  step?: number
}

const BUFFERS: NumField[] = [
  { key: 'beforeClass', label: '上课前路程' },
  { key: 'afterClassTravel', label: '下课后路程' },
  { key: 'afterClassRest', label: '下课后休息', hint: '在路程之后' },
  { key: 'afterOther', label: '其他占用之后', hint: '作息项、临时活动后' },
  { key: 'gapSameTask', label: '同一任务两段之间' },
]
const SEGMENTS: NumField[] = [
  { key: 'defaultMinSeg', label: '每段最短', hint: '新任务默认', step: 5 },
  { key: 'defaultMaxSeg', label: '每段最长', hint: '新任务默认', step: 5 },
  { key: 'shortSlot', label: '短空闲段', hint: '短于它只放每日必做' },
]
const MORE: NumField[] = [
  { key: 'minFreeSlot', label: '最短可用空闲', hint: '短于它的空档不用（分钟）' },
  { key: 'ampleRatio', label: '空闲充裕倍数', hint: '截止前空闲 ≥ 倍数 × 剩余，就分几天做', step: 0.5 },
  { key: 'horizonDays', label: '最多往后排几天', hint: '含今天' },
]

const defaults = ref<ScheduleConfig | null>(null)
const saved = ref<ScheduleConfig | null>(null)
const draft = reactive({} as ScheduleConfig)
const routine = ref<(RoutineItem & { key: number; dirty?: boolean })[]>([])
const loadError = ref<string | null>(null)
let nextKey = 1

// 「不再安排的时刻」可以是 24:00（排到午夜），时间框写不出 24:00，用 00:00 表示
const dayEndInput = computed({
  get: () => (draft.dayEnd === '24:00' ? '00:00' : draft.dayEnd),
  set: (v: string) => (draft.dayEnd = v === '00:00' ? '24:00' : v),
})

async function load() {
  try {
    const s = await window.gsd.invoke('schedule:get')
    defaults.value = s.defaults
    saved.value = s.config
    Object.assign(draft, s.config)
    routine.value = s.routine.map((r) => ({ ...r, key: nextKey++ }))
    loadError.value = null
  } catch (e) {
    loadError.value = errorText(e)
  }
}
onMounted(load)

// —— 窗口和缓冲 ——
const cfgErrors = computed(() => (saved.value ? validateScheduleConfig({ ...draft }) : []))
const cfgChanged = computed(() => !!saved.value && JSON.stringify({ ...saved.value }) !== JSON.stringify({ ...saved.value, ...draft }))
const isDefault = computed(() => !!defaults.value && JSON.stringify({ ...defaults.value }) === JSON.stringify({ ...defaults.value, ...draft }))
const cfgSaving = ref(false)
const cfgMessage = ref<{ ok: boolean; text: string } | null>(null)

async function saveConfig() {
  if (cfgErrors.value.length) return
  cfgSaving.value = true
  cfgMessage.value = null
  try {
    saved.value = await window.gsd.invoke('schedule:setConfig', { ...draft })
    Object.assign(draft, saved.value)
    await reloadTodo()
    cfgMessage.value = { ok: true, text: '已保存，并按新的作息重新排了今天以后的安排。' }
  } catch (e) {
    cfgMessage.value = { ok: false, text: errorText(e) }
  } finally {
    cfgSaving.value = false
  }
}
function resetConfig() {
  if (defaults.value) Object.assign(draft, defaults.value)
  cfgMessage.value = null
}

// —— 作息固定项 ——
const routineMessage = ref<{ ok: boolean; text: string } | null>(null)
const routineBusy = ref(false)

function inputOf(r: RoutineItem & { key: number }): RoutineInput {
  return {
    id: r.id > 0 ? r.id : undefined,
    name: r.name,
    start: r.start,
    end: r.end,
    weekdays: r.weekdays,
    bufferAfter: r.bufferAfter === null || (r.bufferAfter as unknown) === '' ? null : r.bufferAfter,
  }
}
const rowErrors = (r: RoutineItem & { key: number }) => validateRoutineInput(inputOf(r))

function addRow() {
  routine.value.push({ id: -nextKey, key: nextKey++, name: '', start: '12:00', end: '12:30', weekdays: 127, bufferAfter: null, dirty: true })
}
function toggleDay(r: RoutineItem & { dirty?: boolean }, i: number) {
  const next = r.weekdays ^ (1 << i)
  if (next !== 0) {
    r.weekdays = next
    r.dirty = true
  }
}
async function saveRow(r: RoutineItem & { key: number; dirty?: boolean }) {
  if (rowErrors(r).length) return
  routineBusy.value = true
  routineMessage.value = null
  try {
    const stored = await window.gsd.invoke('schedule:saveRoutine', inputOf(r))
    Object.assign(r, stored, { dirty: false })
    routine.value.sort((a, b) => a.start.localeCompare(b.start) || a.id - b.id)
    await reloadTodo()
    routineMessage.value = { ok: true, text: `「${stored.name}」已保存，已重新排程。` }
  } catch (e) {
    routineMessage.value = { ok: false, text: errorText(e) }
  } finally {
    routineBusy.value = false
  }
}
async function removeRow(r: RoutineItem & { key: number }) {
  routineMessage.value = null
  if (r.id < 0) {
    routine.value = routine.value.filter((x) => x.key !== r.key)
    return
  }
  routineBusy.value = true
  try {
    await window.gsd.invoke('schedule:deleteRoutine', r.id)
    routine.value = routine.value.filter((x) => x.key !== r.key)
    await reloadTodo()
    routineMessage.value = { ok: true, text: `「${r.name}」已删除，已重新排程。` }
  } catch (e) {
    routineMessage.value = { ok: false, text: errorText(e) }
  } finally {
    routineBusy.value = false
  }
}
</script>

<template>
  <div class="routine-page">
    <p v-if="loadError" class="msg bad" role="alert">读不到作息设置：{{ loadError }}</p>

    <form v-if="saved" class="card rise" @submit.prevent="saveConfig">
      <h3>时间窗口</h3>
      <div class="grid">
        <label>
          <span>几点开始安排</span>
          <input v-model="draft.dayStart" type="time" data-smoke="day-start" />
        </label>
        <label>
          <span>几点以后不再安排</span>
          <input v-model="dayEndInput" type="time" data-smoke="day-end" />
          <small>填 00:00 表示一直排到午夜</small>
        </label>
      </div>

      <h3>缓冲（分钟）</h3>
      <div class="grid">
        <label v-for="f in BUFFERS" :key="f.key">
          <span>{{ f.label }}</span>
          <input v-model.number="draft[f.key]" type="number" min="0" :step="f.step ?? 5" />
          <small>{{ f.hint ? f.hint + ' · ' : '' }}默认 {{ defaults?.[f.key] }}</small>
        </label>
      </div>

      <h3>分段（分钟）</h3>
      <div class="grid">
        <label v-for="f in SEGMENTS" :key="f.key">
          <span>{{ f.label }}</span>
          <input v-model.number="draft[f.key]" type="number" min="5" :step="f.step ?? 5" />
          <small>{{ f.hint ? f.hint + ' · ' : '' }}默认 {{ defaults?.[f.key] }}</small>
        </label>
      </div>

      <details>
        <summary>更多</summary>
        <div class="grid">
          <label v-for="f in MORE" :key="f.key">
            <span>{{ f.label }}</span>
            <input v-model.number="draft[f.key]" type="number" min="1" :step="f.step ?? 1" />
            <small>{{ f.hint ? f.hint + ' · ' : '' }}默认 {{ defaults?.[f.key] }}</small>
          </label>
        </div>
      </details>

      <ul v-if="cfgErrors.length" class="msg bad">
        <li v-for="e in cfgErrors" :key="e">{{ e }}</li>
      </ul>
      <div class="actions">
        <button type="button" class="btn small" :disabled="isDefault" @click="resetConfig">恢复默认</button>
        <span class="spacer"></span>
        <button
          type="submit"
          class="btn small leaf"
          :disabled="!cfgChanged || cfgErrors.length > 0 || cfgSaving"
          :aria-busy="cfgSaving"
          data-smoke="config-save"
        >
          保存并重新排程
        </button>
      </div>
      <p v-if="cfgMessage" class="msg" :class="cfgMessage.ok ? 'ok' : 'bad'" role="status">{{ cfgMessage.text }}</p>
    </form>

    <div v-if="saved" class="card rise routine-card">
      <h3>作息固定项</h3>
      <p class="hint">每天固定占用的时间，比如早饭、午休、晚饭。「结束后缓冲」空着就用上面的「其他占用之后」。</p>
      <table class="routine">
        <thead>
          <tr>
            <th scope="col">名称</th>
            <th scope="col">开始</th>
            <th scope="col">结束</th>
            <th scope="col">哪几天</th>
            <th scope="col">结束后缓冲</th>
            <th scope="col"><span class="sr-only">操作</span></th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="r in routine" :key="r.key" :class="{ dirty: r.dirty }" data-smoke="routine-row">
            <td class="c-name" data-label="名称"><input v-model="r.name" type="text" maxlength="30" aria-label="名称" placeholder="如 午饭午休" @input="r.dirty = true" /></td>
            <td class="c-start" data-label="开始"><input v-model="r.start" type="time" aria-label="开始" @input="r.dirty = true" /></td>
            <td class="c-end" data-label="结束"><input v-model="r.end" type="time" aria-label="结束" @input="r.dirty = true" /></td>
            <td class="c-days" data-label="哪几天">
              <div class="days" role="group" :aria-label="`${r.name || '这一项'}在哪几天`">
                <button
                  v-for="i in 7"
                  :key="i"
                  type="button"
                  :class="{ on: (r.weekdays & (1 << (i - 1))) !== 0 }"
                  :aria-pressed="(r.weekdays & (1 << (i - 1))) !== 0"
                  :aria-label="WEEKDAY_SHORT[i]"
                  @click="toggleDay(r, i - 1)"
                >
                  {{ WEEKDAY_SHORT[i].slice(1) }}
                </button>
              </div>
            </td>
            <td class="c-buf" data-label="结束后缓冲">
              <input
                v-model.number="r.bufferAfter"
                class="buf"
                type="number"
                min="0"
                max="120"
                step="5"
                :placeholder="`默认 ${draft.afterOther}`"
                aria-label="结束后缓冲（分钟）"
                @input="r.dirty = true"
              />
            </td>
            <td class="c-act row-actions">
              <button
                v-if="r.dirty"
                type="button"
                class="btn small leaf"
                :disabled="routineBusy || rowErrors(r).length > 0"
                :title="rowErrors(r).join('；')"
                @click="saveRow(r)"
              >
                保存
              </button>
              <button type="button" class="icon-btn" :aria-label="`删除 ${r.name || '这一项'}`" :disabled="routineBusy" @click="removeRow(r)">
                <AppIcon name="close" />
              </button>
            </td>
          </tr>
        </tbody>
      </table>
      <p v-for="r in routine.filter((x) => x.dirty && rowErrors(x).length)" :key="`e${r.key}`" class="msg bad">
        {{ r.name || '新的一项' }}：{{ rowErrors(r).join('；') }}
      </p>
      <div class="actions">
        <button type="button" class="btn small" @click="addRow"><AppIcon name="plus" />加一项</button>
      </div>
      <p v-if="routineMessage" class="msg" :class="routineMessage.ok ? 'ok' : 'bad'" role="status">{{ routineMessage.text }}</p>
    </div>
  </div>
</template>

<style scoped>
h3 + .grid {
  margin-bottom: 14px;
}
.card h3:not(:first-child) {
  margin-top: 4px;
}
.grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(132px, 1fr));
  gap: 10px 14px;
}
label {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
label > span {
  font-size: 13px;
  color: var(--ink-2);
}
small {
  font-size: 12px;
  color: var(--ink-3);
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
details {
  margin-bottom: 6px;
}
summary {
  width: fit-content;
  margin-bottom: 10px;
  font-size: 14px;
  font-weight: 600;
  color: var(--ink-2);
  cursor: pointer;
}
.hint {
  font-size: 13.5px;
  color: var(--ink-2);
  margin-bottom: 8px;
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
.actions {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 12px;
}
.spacer {
  flex: 1;
}

.routine {
  width: 100%;
  border-collapse: collapse;
  font-size: 14px;
}
.routine th,
.routine td {
  padding: 4px 4px;
  text-align: left;
  border-top: 1px solid var(--line);
}
.routine thead th {
  font-size: 13px;
  font-weight: 600;
  color: var(--ink-2);
  border-top: 0;
}
.routine td input[type='text'] {
  width: 100%;
  min-width: 110px;
}
.routine td input[type='time'] {
  width: 128px;
}
.routine .buf {
  width: 92px;
}
/* 窄的时候（向导里、窗口 1100 以下，Windows 1201 复测右边操作列出了可见区）：每一项排成两行，格子上面写小标题 */
.routine-card {
  container-type: inline-size;
}
@container (max-width: 720px) {
  .routine,
  .routine tbody {
    display: block;
  }
  .routine thead {
    display: none;
  }
  .routine tr {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto auto;
    grid-template-areas:
      'name start end'
      'days buf act';
    gap: 2px 8px;
    padding: 8px 0;
    border-top: 1px solid var(--line);
  }
  .routine td {
    display: block;
    border-top: 0;
    padding: 0;
  }
  .routine td[data-label]::before {
    content: attr(data-label);
    display: block;
    margin-bottom: 2px;
    font-size: 12px;
    color: var(--ink-3);
  }
  .c-name {
    grid-area: name;
  }
  .c-start {
    grid-area: start;
  }
  .c-end {
    grid-area: end;
  }
  .c-days {
    grid-area: days;
  }
  .c-buf {
    grid-area: buf;
  }
  .routine td.c-act {
    grid-area: act;
    align-self: end;
    display: flex;
    gap: 4px;
  }
  .routine tr.dirty {
    background: light-dark(rgb(211 219 176 / 0.25), rgb(61 85 52 / 0.25));
  }
}
tr.dirty td {
  background: light-dark(rgb(211 219 176 / 0.25), rgb(61 85 52 / 0.25));
}
.days {
  display: flex;
  gap: 2px;
}
.days button {
  width: 24px;
  height: 28px;
  padding: 0;
  font: inherit;
  font-size: 12.5px;
  color: var(--ink-3);
  background: var(--bg);
  border: 1px solid var(--line-strong);
  border-radius: 6px;
  cursor: pointer;
}
.days button.on {
  color: var(--leaf-ink);
  background: var(--leaf);
  border-color: var(--leaf-line);
}
.row-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 4px;
  white-space: nowrap;
}
.icon-btn {
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  color: var(--ink-2);
  background: none;
  border: 0;
  border-radius: 8px;
  cursor: pointer;
}
.icon-btn:hover:not(:disabled) {
  color: var(--bad);
  background: var(--bg);
}
.icon-btn .icon {
  width: 18px;
  height: 18px;
}
</style>
