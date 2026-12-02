<script setup lang="ts">
/**
 * 设置 → 提醒（7 号分支）：
 *   总开关；上课前、阶段开始前（开关 + 提前几分钟）；阶段结束 10 分钟没勾就问进度；
 *   截止风险（开关 + 最短间隔：动态间隔 3 小时 / 1 小时 / 30 分钟都不短于它）、「今晚」从几点算、系统通知开关。
 *   睡觉时段来自作息（几点以后不再安排 → 几点开始安排），这里只显示，链接到作息页去改。
 *   「试发一条系统通知」：检查系统通知能不能弹出来（手动演示用）。
 * 检查用和主进程同一套 validateReminderConfig。
 */
import { computed, onMounted, reactive, ref } from 'vue'
import { validateReminderConfig, type QuietWindow, type ReminderConfig } from '@shared/reminders'
import { errorText } from '../timetable'
import { reloadReminders } from '../reminders'

const saved = ref<ReminderConfig | null>(null)
const defaults = ref<ReminderConfig | null>(null)
const quiet = ref<QuietWindow | null>(null)
const draft = reactive({} as ReminderConfig)
const loadError = ref<string | null>(null)
const saving = ref(false)
const message = ref<{ ok: boolean; text: string } | null>(null)

async function load() {
  try {
    const s = await window.gsd.invoke('reminders:getSettings')
    saved.value = s.config
    defaults.value = s.defaults
    quiet.value = s.quiet
    Object.assign(draft, s.config)
    loadError.value = null
  } catch (e) {
    loadError.value = errorText(e)
  }
}
onMounted(load)

const errors = computed(() => (saved.value ? validateReminderConfig({ ...draft }) : []))
const changed = computed(() => !!saved.value && JSON.stringify({ ...saved.value }) !== JSON.stringify({ ...saved.value, ...draft }))
const isDefault = computed(() => !!defaults.value && JSON.stringify({ ...defaults.value }) === JSON.stringify({ ...defaults.value, ...draft }))

async function save() {
  if (errors.value.length) return
  saving.value = true
  message.value = null
  try {
    saved.value = await window.gsd.invoke('reminders:setConfig', { ...draft })
    Object.assign(draft, saved.value)
    await reloadReminders()
    message.value = { ok: true, text: '已保存。' }
  } catch (e) {
    message.value = { ok: false, text: errorText(e) }
  } finally {
    saving.value = false
  }
}
function reset() {
  if (defaults.value) Object.assign(draft, defaults.value)
  message.value = null
}

const testing = ref(false)
const testMessage = ref<{ ok: boolean; text: string } | null>(null)
async function testNotify() {
  testing.value = true
  try {
    const ok = await window.gsd.invoke('reminders:testNotify')
    testMessage.value = ok
      ? { ok: true, text: '已经发出去了。没看到的话，检查系统设置里是否允许「共生岛」（开发时是 Electron）发通知。' }
      : { ok: false, text: '这台电脑不支持系统通知。' }
  } catch (e) {
    testMessage.value = { ok: false, text: errorText(e) }
  } finally {
    testing.value = false
  }
}
</script>

<template>
  <div class="reminder-page">
    <p v-if="loadError" class="msg bad" role="alert">读不到提醒设置：{{ loadError }}</p>

    <form v-if="saved" class="card rise" data-smoke="reminder-settings" @submit.prevent="save">
      <label class="switch main">
        <input v-model="draft.enabled" type="checkbox" data-smoke="reminder-enabled" />
        <span>开启提醒</span>
      </label>

      <fieldset :disabled="!draft.enabled">
        <h3>日程</h3>
        <div class="rows">
          <div class="row">
            <label class="switch"><input v-model="draft.classOn" type="checkbox" /><span>上课前提醒</span></label>
            <label class="num">提前 <input v-model.number="draft.classLead" type="number" min="0" max="60" :disabled="!draft.classOn" /> 分钟</label>
          </div>
          <div class="row">
            <label class="switch"><input v-model="draft.blockOn" type="checkbox" /><span>阶段开始前提醒</span></label>
            <label class="num">提前 <input v-model.number="draft.blockLead" type="number" min="0" max="60" :disabled="!draft.blockOn" /> 分钟</label>
          </div>
          <div class="row">
            <label class="switch"><input v-model="draft.progressOn" type="checkbox" /><span>阶段结束 10 分钟还没勾，问一下进度</span></label>
            <small>每段只问一次；不回答就一直是「等待反馈」，不会当成做完了，也不会自动往后挪。</small>
          </div>
        </div>

        <h3>截止风险</h3>
        <div class="rows">
          <div class="row">
            <label class="switch"><input v-model="draft.riskOn" type="checkbox" /><span>按现在的安排截止前排不完时提醒</span></label>
            <small>离截止 24 小时以上每 3 小时一次，6–24 小时每 1 小时，6 小时以内每 30 分钟。「知道了」不会停掉，可以暂停到今晚或明早。</small>
          </div>
          <div class="row">
            <label class="num">两次提醒至少隔 <input v-model.number="draft.riskMinInterval" type="number" min="30" max="360" step="10" :disabled="!draft.riskOn" /> 分钟</label>
            <label class="num">「今晚」从 <input v-model="draft.eveningAt" type="time" :disabled="!draft.riskOn" /> 算</label>
          </div>
          <div class="row">
            <label class="switch"><input v-model="draft.systemNotify" type="checkbox" :disabled="!draft.riskOn" /><span>同时发系统通知</span></label>
            <small>用别的软件时也能看到。其他提醒只在应用里显示。</small>
          </div>
        </div>
      </fieldset>

      <h3>睡觉时段</h3>
      <p v-if="quiet" class="hint">
        <strong>{{ quiet.from }} – {{ quiet.to }}</strong>：这段时间不打扰，提醒只记下来，起床后在今日待办里看；截止风险等到 {{ quiet.to }} 再说。
        时间跟着<RouterLink to="/settings/routine">作息</RouterLink>里的「几点以后不再安排」「几点开始安排」走。
      </p>

      <ul v-if="errors.length" class="msg bad" role="alert">
        <li v-for="e in errors" :key="e">{{ e }}</li>
      </ul>
      <p v-if="message" class="msg" :class="message.ok ? 'ok' : 'bad'" role="status">{{ message.text }}</p>
      <div class="actions">
        <button type="submit" class="btn leaf" :disabled="!changed || errors.length > 0 || saving" :aria-busy="saving">保存</button>
        <button type="button" class="btn" :disabled="isDefault" @click="reset">恢复默认</button>
        <span class="spacer"></span>
        <button type="button" class="btn" :aria-busy="testing" :disabled="testing" data-smoke="test-notify" @click="testNotify">试发一条系统通知</button>
      </div>
      <p v-if="testMessage" class="msg" :class="testMessage.ok ? 'ok' : 'bad'" role="status">{{ testMessage.text }}</p>
    </form>
  </div>
</template>

<style scoped>
fieldset {
  border: 0;
  min-width: 0;
}
fieldset:disabled {
  opacity: 0.55;
}
.card h3 {
  margin-top: 14px;
}
.rows {
  display: grid;
  gap: 10px;
}
.row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 22px;
}
.switch {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 15px;
  cursor: pointer;
}
.switch.main {
  font-size: 16px;
  font-weight: 700;
}
.switch input {
  width: 18px;
  height: 18px;
  accent-color: var(--moss);
}
.num {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 14.5px;
  color: var(--ink-2);
}
.num input {
  width: 76px;
  height: 32px;
  padding: 0 8px;
  font: inherit;
  font-size: 14.5px;
  color: var(--ink);
  background: var(--bg);
  border: 1.5px solid var(--line-strong);
  border-radius: 8px;
}
.num input[type='time'] {
  width: 136px;
}
small {
  flex-basis: 100%;
  font-size: 12.5px;
  color: var(--ink-3);
  padding-left: 26px;
}
.hint {
  font-size: 14px;
  line-height: 1.6;
  color: var(--ink-2);
}
.hint a {
  color: var(--logo);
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
  margin-top: 14px;
}
.spacer {
  flex: 1;
}
</style>
