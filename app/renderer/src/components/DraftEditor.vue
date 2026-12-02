<script setup lang="ts">
/**
 * 核对页里选中的那条课：逐字段改、看标黄原因、确认无误、删除、拆成两条。
 * 每改一个字段就把整条交回页面（页面重新算标黄）；改过的字段不再因为置信度标黄（review.ts）。
 * AI 核验不一致的字段旁边有「采用 AI」；周次下面 20 个方格跟着亮，也可以直接点方格。
 */
import { computed } from 'vue'
import { WEEKDAY_SHORT, formatWeeks, parseWeeks } from '@shared/timetable'
import {
  CONF_THRESHOLD,
  FIELD_NAMES,
  adoptAi,
  confirmDraft,
  editDraft,
  type CheckField,
  type Draft,
  type Field,
  type Flag,
} from '@shared/timetable-import'
import AppIcon from './AppIcon.vue'
import WeekBoxes from './WeekBoxes.vue'

const props = defineProps<{ draft: Draft; flags: Flag[]; rows: number; pendingLeft: number }>()
const emit = defineEmits<{ update: [d: Draft]; remove: []; split: []; next: [] }>()

const open = computed(() => props.flags.filter((f) => !f.resolved))
const canConfirm = computed(() => open.value.length > 0 && open.value.every((f) => f.canConfirm))
const blockedByFix = computed(() => open.value.some((f) => !f.canConfirm))

function set<K extends Field | 'weekday' | 'startPeriod' | 'endPeriod'>(field: K, value: Draft[K]) {
  let d = editDraft(props.draft, field, value)
  if (field === 'startPeriod' && d.endPeriod < d.startPeriod) d = { ...d, endPeriod: d.startPeriod }
  if (field === 'endPeriod' && d.endPeriod < d.startPeriod) d = { ...d, startPeriod: d.endPeriod }
  emit('update', d)
}

const weekBits = computed(() => {
  const w = parseWeeks(props.draft.weeksText)
  return w.ok ? w.bits : 0
})
function setBits(bits: number) {
  set('weeksText', bits ? formatWeeks(bits) : '')
}

const fieldFlags = (f: CheckField) => props.flags.filter((x) => x.field === f)
const aiFor = (f: CheckField) => props.flags.find((x) => x.kind === 'ai_mismatch' && x.field === f && !x.resolved)
const lowConf = (f: Field) => {
  const c = props.draft.conf[f]
  return c !== null && c < CONF_THRESHOLD ? c : null
}
const fieldState = (f: CheckField) => (fieldFlags(f).some((x) => !x.resolved) ? 'flag' : '')

const TEXT_FIELDS: Field[] = ['name', 'teacher', 'room', 'weeksText']
const periods = computed(() => Array.from({ length: props.rows }, (_, i) => i + 1))
const sourceText = computed(
  () => ({ grid: '按表格线识别', cluster: '无边框，按文字位置推的', vlm: 'AI 识别', manual: '手动加的' })[props.draft.source],
)
</script>

<template>
  <section class="editor card" aria-label="核对这门课" data-smoke="draft-editor">
    <header>
      <h3>核对这门课 <small>（{{ sourceText }}）</small></h3>
      <span class="spacer"></span>
      <button type="button" class="btn small" :disabled="pendingLeft === 0" @click="emit('next')">
        下一个待确认<AppIcon name="next" />
      </button>
    </header>

    <ul v-if="flags.length" class="reasons">
      <li v-for="(f, i) in flags" :key="i" :class="{ resolved: f.resolved }">
        <AppIcon :name="f.resolved ? 'check' : 'alert'" />
        <span>{{ f.message }}</span>
        <em v-if="f.resolved">已处理</em>
      </li>
    </ul>
    <ul v-if="draft.fixes.length" class="fixes">
      <li v-for="(t, i) in draft.fixes" :key="i">{{ t }}</li>
    </ul>

    <div class="fields">
      <div v-for="f in TEXT_FIELDS" :key="f" class="field" :class="[fieldState(f), { weeks: f === 'weeksText' }]">
        <label class="name" :for="`draft-${f}`">
          {{ FIELD_NAMES[f] }}
          <small v-if="lowConf(f) !== null" class="conf">把握 {{ lowConf(f)!.toFixed(2) }}</small>
        </label>
        <input
          :id="`draft-${f}`"
          :value="draft[f]"
          type="text"
          :data-field="f"
          :placeholder="f === 'weeksText' ? '例如 1-16周、1-15周(单)' : ''"
          @change="set(f, ($event.target as HTMLInputElement).value)"
        />
        <span v-if="aiFor(f)" class="ai">
          AI：「{{ aiFor(f)!.ai || '（空）' }}」
          <button type="button" class="btn small" @click="emit('update', adoptAi(draft, f))">采用 AI</button>
        </span>
        <WeekBoxes v-if="f === 'weeksText'" :model-value="weekBits" label="上课的周" @update:model-value="setBits" />
      </div>

      <div class="field time" :class="fieldState('time')">
        <span class="name">星期和节次</span>
        <div class="row">
          <select :value="draft.weekday" aria-label="星期几" @change="set('weekday', Number(($event.target as HTMLSelectElement).value))">
            <option v-for="d in 7" :key="d" :value="d">{{ WEEKDAY_SHORT[d] }}</option>
          </select>
          第
          <select :value="draft.startPeriod" aria-label="从第几节" @change="set('startPeriod', Number(($event.target as HTMLSelectElement).value))">
            <option v-for="p in periods" :key="p" :value="p">{{ p }}</option>
          </select>
          到
          <select :value="draft.endPeriod" aria-label="到第几节" @change="set('endPeriod', Number(($event.target as HTMLSelectElement).value))">
            <option v-for="p in periods" :key="p" :value="p">{{ p }}</option>
          </select>
          节
        </div>
        <span v-if="aiFor('time')" class="ai">
          AI：{{ aiFor('time')!.ai }}
          <button type="button" class="btn small" @click="emit('update', adoptAi(draft, 'time'))">采用 AI</button>
        </span>
      </div>
    </div>

    <footer>
      <button type="button" class="btn small" @click="emit('remove')"><AppIcon name="close" />删除这条</button>
      <button type="button" class="btn small" title="一格里其实是两门课（比如单双周不同）" @click="emit('split')">拆成两条</button>
      <span class="spacer"></span>
      <span v-if="blockedByFix" class="must-fix">有要改的地方，改好才能确认</span>
      <button
        type="button"
        class="btn leaf small"
        :disabled="!canConfirm"
        data-smoke="draft-confirm"
        @click="emit('update', confirmDraft(draft))"
      >
        <AppIcon name="check" />确认无误
      </button>
    </footer>
  </section>
</template>

<style scoped>
.editor {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px 14px;
}
header,
footer {
  display: flex;
  align-items: center;
  gap: 8px;
}
header h3 {
  margin: 0;
  font-size: 15px;
  color: var(--ink);
}
header small {
  font-weight: 400;
  color: var(--ink-2);
}
.spacer {
  flex: 1;
}
.reasons,
.fixes {
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 13.5px;
}
.reasons li {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  padding: 4px 8px;
  border-radius: 8px;
  background: var(--flag-fill);
  color: var(--ink);
}
.reasons li .icon {
  flex: none;
  width: 16px;
  height: 16px;
  margin-top: 3px;
  color: var(--warn);
}
.reasons li.resolved {
  background: none;
  color: var(--ink-2);
}
.reasons li.resolved .icon {
  color: var(--ok);
}
.reasons em {
  margin-left: auto;
  font-style: normal;
  font-size: 12px;
  color: var(--ok);
  white-space: nowrap;
}
.fixes {
  font-size: 12.5px;
  color: var(--ink-2);
}
.fields {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px 12px;
}
/* 周次带 20 个方格，占两栏 */
.field.weeks {
  grid-column: span 2;
}
.field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 6px 8px;
  border-radius: 10px;
}
.field.flag {
  background: var(--flag-fill);
  box-shadow: inset 0 0 0 1.5px var(--flag-edge);
}
.field .name {
  font-size: 13px;
  font-weight: 600;
  color: var(--ink-2);
}
.conf {
  margin-left: 6px;
  font-weight: 400;
  color: var(--warn);
}
input,
select {
  font: inherit;
  font-size: 14.5px;
  padding: 5px 8px;
  color: var(--ink);
  background: var(--card);
  border: 1.5px solid var(--line-strong);
  border-radius: 8px;
}
.time .row {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 14px;
}
.ai {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  color: var(--ink-2);
}
.must-fix {
  font-size: 12.5px;
  color: var(--warn);
}
</style>
