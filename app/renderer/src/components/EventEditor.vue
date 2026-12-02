<script setup lang="ts">
/**
 * 添加临时活动（开题 4.6）：班会、讲座这类只占某天一段时间的事。名称、日期、开始、结束。
 * 点「加上」先向主进程要方案：不碰任何已有安排就直接加上；会挪动安排就关掉表单、弹三行确认卡片。
 * 检查用和主进程同一套 validateEventInput；「已经结束了」这类要看当前时刻的检查由主进程报回来。
 */
import { computed, onMounted, reactive, ref } from 'vue'
import { MAX_EVENT_TITLE, validateEventInput, type EventInput } from '@shared/schedule'
import type { Proposal } from '@shared/reschedule'
import { proposeChange } from '../reschedule'
import { errorText, nowMinutes, today } from '../timetable'
import AppIcon from './AppIcon.vue'

/** proposed：方案出来了（页面交给 present 去确认或直接生效），表单随后关掉 */
const emit = defineEmits<{ proposed: [proposal: Proposal]; close: [] }>()

const p2 = (n: number) => String(n).padStart(2, '0')
/** 默认从下一个整点开始，半小时 */
const startMin = Math.min(23 * 60, Math.ceil((nowMinutes.value + 1) / 60) * 60)
const draft = reactive<EventInput>({
  title: '',
  date: today.value,
  start: `${p2(Math.floor(startMin / 60))}:${p2(startMin % 60)}`,
  end: `${p2(Math.floor((startMin + 30) / 60))}:${p2((startMin + 30) % 60)}`,
})

const errors = computed(() => validateEventInput(draft))
const tried = ref(false)
const saving = ref(false)
const saveError = ref<string | null>(null)
const dialog = ref<HTMLDialogElement | null>(null)
onMounted(() => dialog.value?.showModal())

async function save() {
  tried.value = true
  saveError.value = null
  if (errors.value.length) return
  saving.value = true
  try {
    const proposal = await proposeChange({ kind: 'add_event', event: { ...draft, title: draft.title.trim() } })
    // 方案出来了：交给页面（确认卡片或直接生效），表单关掉
    emit('proposed', proposal)
    dialog.value?.close()
  } catch (e) {
    saveError.value = errorText(e)
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <dialog ref="dialog" class="editor" aria-labelledby="event-editor-title" data-smoke="event-editor" @close="emit('close')">
    <form method="dialog" novalidate @submit.prevent="save">
      <header>
        <h2 id="event-editor-title">添加临时活动</h2>
        <button type="button" class="icon-btn" aria-label="关闭" @click="dialog?.close()">
          <AppIcon name="close" />
        </button>
      </header>
      <p class="hint">班会、讲座、社团活动这类只占一段时间的事。和已有安排冲突时，会先给出调整建议，你确认了才改。</p>

      <label>
        <span>名称</span>
        <input v-model="draft.title" type="text" :maxlength="MAX_EVENT_TITLE" placeholder="如 班会" autofocus data-smoke="event-title" />
      </label>
      <div class="row three">
        <label>
          <span>日期</span>
          <input v-model="draft.date" type="date" :min="today" data-smoke="event-date" />
        </label>
        <label>
          <span>开始</span>
          <input v-model="draft.start" type="time" data-smoke="event-start" />
        </label>
        <label>
          <span>结束</span>
          <input v-model="draft.end" type="time" data-smoke="event-end" />
        </label>
      </div>

      <ul v-if="tried && errors.length" class="err">
        <li v-for="e in errors" :key="e">{{ e }}</li>
      </ul>
      <p v-if="saveError" class="err" role="alert">{{ saveError }}</p>

      <footer>
        <span class="spacer"></span>
        <button type="button" class="btn" @click="dialog?.close()">取消</button>
        <button type="submit" class="btn leaf" :disabled="saving || (tried && errors.length > 0)" :aria-busy="saving" data-smoke="event-save">加上</button>
      </footer>
    </form>
  </dialog>
</template>

<style scoped>
.editor {
  width: min(520px, calc(100vw - 48px));
  padding: 0;
  color: var(--ink);
  background: var(--bg);
  border: 1.5px solid var(--line-strong);
  border-radius: 16px;
  box-shadow: 0 24px 60px -20px light-dark(rgb(60 70 30 / 0.45), rgb(0 0 0 / 0.8));
}
.editor[open] {
  animation: rise 0.3s var(--ease-out);
}
.editor::backdrop {
  background: light-dark(rgb(40 45 25 / 0.28), rgb(0 0 0 / 0.55));
}
form {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 18px 22px 20px;
}
header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
h2 {
  font-size: 22px;
  font-weight: 800;
}
.icon-btn {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  color: var(--ink-2);
  background: none;
  border: 0;
  border-radius: 8px;
  cursor: pointer;
}
.icon-btn:hover {
  background: var(--card);
}
.row.three {
  display: grid;
  grid-template-columns: 1.3fr 1fr 1fr;
  gap: 12px;
}
label {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}
label > span:first-child {
  font-size: 13px;
  color: var(--ink-2);
}
input {
  height: 36px;
  padding: 0 10px;
  font: inherit;
  font-size: 14.5px;
  color: var(--ink);
  background: var(--card);
  border: 1.5px solid var(--line-strong);
  border-radius: 9px;
  min-width: 0;
}
.hint {
  font-size: 13px;
  color: var(--ink-3);
  margin-top: -4px;
}
.err {
  color: var(--bad);
  font-size: 13.5px;
  padding-left: 1.2em;
}
p.err {
  padding-left: 0;
}
footer {
  display: flex;
  gap: 10px;
  margin-top: 6px;
}
.spacer {
  flex: 1;
}
</style>
