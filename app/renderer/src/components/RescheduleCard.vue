<script setup lang="ts">
/**
 * 重排确认卡片（开题 4.6 图 5）：「原安排 / 新增活动 / 建议调整」三行。
 *   确认调整  按方案写进去（主进程会按现在再算一遍，对不上就换成新方案让用户再看）
 *   暂不调整  改动照样生效（班会照样开），冲突的段留在原处、在待办卡上标红；减量、重新安排的暂不调整什么都不写
 *   ×（放弃） 什么都不写：不加这个活动、不撤销这条调课……
 * 全局只有一张，挂在 App.vue；内容来自 reschedule.ts 的 pending。文案用 @shared/reschedule 的 proposalLines
 * （14 号分支聊天里的确认卡片也用同一套文案）。
 */
import { computed, onMounted, ref } from 'vue'
import { proposalLines, type ChangeKind } from '@shared/reschedule'
import { confirmPending, discardPending, keepPending, pending, pendingNote } from '../reschedule'
import AppIcon from './AppIcon.vue'

const dialog = ref<HTMLDialogElement | null>(null)
onMounted(() => dialog.value?.showModal())

const p = computed(() => pending.value!)
const lines = computed(() => proposalLines(p.value))

const TITLE: Record<ChangeKind, string> = {
  add_event: '加上这个活动，要调整一下安排',
  remove_event: '取消这个活动，安排可以往前挪',
  add_override: '调课以后，要调整一下安排',
  remove_override: '撤销调课以后，要调整一下安排',
  reduce_daily: '今天减一点量？',
  resolve: '重新安排冲突的段',
}
const DISCARD: Record<ChangeKind, string> = {
  add_event: '不加这个活动',
  remove_event: '不取消这个活动',
  add_override: '不加这条调课',
  remove_override: '不撤销这条调课',
  reduce_daily: '关闭',
  resolve: '关闭',
}
const KEEP_HINT: Partial<Record<ChangeKind, string>> = {
  add_event: '「暂不调整」：活动照样加上，冲突的段留在原处，在待办卡上标红。',
  add_override: '「暂不调整」：调课照样记上，冲突的段留在原处，在待办卡上标红。',
  remove_override: '「暂不调整」：调课照样撤销，冲突的段留在原处，在待办卡上标红。',
  remove_event: '「暂不调整」：活动照样删掉，其他安排留在原处。',
}
const confirmText = computed(() => (p.value.kind === 'reduce_daily' ? '同意减量' : '确认调整'))

const busy = ref(false)
async function run(fn: () => Promise<void>) {
  if (busy.value) return
  busy.value = true
  try {
    await fn()
  } finally {
    busy.value = false
  }
}
/** Esc 或关窗：当作放弃 */
function onCancel(e: Event) {
  e.preventDefault()
  void run(discardPending)
}
</script>

<template>
  <dialog ref="dialog" class="reschedule" aria-labelledby="reschedule-title" data-smoke="reschedule-card" @cancel="onCancel">
    <header>
      <h2 id="reschedule-title">{{ TITLE[p.kind] }}</h2>
      <button type="button" class="x" :aria-label="DISCARD[p.kind]" :title="DISCARD[p.kind]" :disabled="busy" data-smoke="reschedule-discard" @click="run(discardPending)">
        <AppIcon name="close" />
      </button>
    </header>

    <dl class="rows">
      <div class="row before">
        <dt>原安排</dt>
        <dd>
          <span v-for="(l, i) in lines.before" :key="l" :class="{ clash: lines.beforeClash[i] }">{{ l }}</span>
        </dd>
      </div>
      <div class="row cause">
        <dt>{{ lines.cause.label }}</dt>
        <dd>
          <span>{{ lines.cause.text }}</span>
        </dd>
      </div>
      <div class="row after">
        <dt>建议调整</dt>
        <dd data-smoke="reschedule-after">
          <span v-for="l in lines.after" :key="l">{{ l }}</span>
        </dd>
      </div>
    </dl>

    <ul v-if="lines.notes.length" class="notes">
      <li v-for="n in lines.notes" :key="n"><AppIcon name="alert" />{{ n }}</li>
    </ul>
    <p v-if="pendingNote" class="note-strong" role="status">{{ pendingNote }}</p>

    <footer>
      <p v-if="KEEP_HINT[p.kind]" class="hint">{{ KEEP_HINT[p.kind] }}</p>
      <div class="buttons">
        <button type="button" class="btn" :disabled="busy" data-smoke="reschedule-keep" @click="run(keepPending)">暂不调整</button>
        <button type="button" class="btn leaf" :disabled="busy" :aria-busy="busy" data-smoke="reschedule-confirm" @click="run(confirmPending)">
          <AppIcon name="check" />{{ confirmText }}
        </button>
      </div>
    </footer>
  </dialog>
</template>

<style scoped>
.reschedule {
  width: min(560px, calc(100vw - 48px));
  padding: 0;
  color: var(--ink);
  background: var(--bg);
  border: 1.5px solid var(--line-strong);
  border-radius: 16px;
  box-shadow: 0 24px 60px -20px light-dark(rgb(60 70 30 / 0.45), rgb(0 0 0 / 0.8));
}
.reschedule[open] {
  animation: rise 0.3s var(--ease-out);
}
.reschedule::backdrop {
  background: light-dark(rgb(40 45 25 / 0.28), rgb(0 0 0 / 0.55));
}
header {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 18px 18px 4px 22px;
}
h2 {
  flex: 1;
  font-size: 20px;
  font-weight: 800;
}
.x {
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
.x:hover {
  color: var(--ink);
  background: var(--leaf-hi);
}
.x .icon {
  width: 18px;
  height: 18px;
}

.rows {
  margin: 10px 22px 0;
  border: 1.5px solid var(--line);
  border-radius: 12px;
  background: var(--card);
}
.row {
  display: grid;
  grid-template-columns: 84px minmax(0, 1fr);
  gap: 12px;
  padding: 11px 14px;
}
.row + .row {
  border-top: 1px dashed var(--line-strong);
}
dt {
  font-size: 13.5px;
  font-weight: 700;
  color: var(--ink-2);
  line-height: 1.6;
}
dd {
  display: flex;
  flex-direction: column;
  gap: 3px;
  margin: 0;
  font-size: 15.5px;
  font-weight: 600;
  line-height: 1.6;
}
.before dd span.clash {
  color: var(--bad);
  text-decoration: line-through;
  text-decoration-thickness: 1.5px;
}
.after dt,
.after dd {
  color: var(--ok);
}

.notes {
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 10px 22px 0;
  font-size: 13.5px;
}
.notes li {
  display: flex;
  gap: 6px;
  align-items: flex-start;
}
.notes .icon {
  flex: none;
  width: 16px;
  height: 16px;
  margin-top: 2px;
  color: var(--warn);
}
.note-strong {
  margin: 10px 22px 0;
  font-size: 14px;
  font-weight: 600;
  color: var(--warn);
}
footer {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px 22px 18px;
}
.hint {
  font-size: 13px;
  color: var(--ink-2);
}
.buttons {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
}
</style>
