<script setup lang="ts">
/**
 * 聊天里一句回复下面的卡片（10 号分支，开题 5.4）。
 *   结果卡（加了任务、记了进度、加了不冲突的活动）：标题 + 几行 + 「撤销」；撤销后写「已撤销……」。
 *   待确认卡（活动有冲突、调课、减量）：和弹窗同一套三行内容（ProposalRows），按钮「确认调整 / 暂不调整 / 放弃」；
 *     主进程按现在重算后有变化，原地换成新方案、提示再看一眼；处理完写结果（outcomeText）。
 * 按钮都走 src/chat.ts 的 cardAction（IPC chat:card），主进程改完库会推 changed，待办、课表自己重读。
 */
import { computed, ref } from 'vue'
import type { ChatCardView } from '@shared/chat'
import { proposalLines } from '@shared/reschedule'
import { cardAction, cardErrors } from '../chat'
import AppIcon from './AppIcon.vue'
import ProposalRows from './ProposalRows.vue'

const props = defineProps<{ card: ChatCardView }>()

const busy = ref(false)
const lines = computed(() => (props.card.proposal ? proposalLines(props.card.proposal) : null))
const error = computed(() => cardErrors.value[props.card.id] ?? null)
const pending = computed(() => props.card.type === 'proposal' && props.card.status === 'pending')
const canUndo = computed(() => props.card.type === 'result' && props.card.status === 'done' && !!props.card.result?.undo)

const TITLE = {
  add_event: '加这个活动要调整一下安排',
  report_course_change: '调课，确认一下',
  reduce_daily: '今天减一点量？',
} as const
const title = computed(() => {
  const c = props.card
  if (c.type === 'result') return c.result?.title ?? ''
  return TITLE[c.tool as keyof typeof TITLE] ?? '确认一下'
})
const confirmText = computed(() => (props.card.proposal?.kind === 'reduce_daily' ? '同意减量' : '确认调整'))

async function act(a: 'confirm' | 'keep' | 'discard' | 'undo') {
  if (busy.value) return
  busy.value = true
  try {
    await cardAction(props.card.id, a)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <section class="chat-card" :class="[card.type, card.status]" data-smoke="chat-card" :data-tool="card.tool" :data-status="card.status">
    <header>
      <AppIcon :name="card.type === 'result' ? 'check' : 'alert'" />
      <h3>{{ title }}</h3>
    </header>

    <ul v-if="card.result" class="lines" :class="{ struck: card.status === 'undone' }">
      <li v-for="l in card.result.lines" :key="l">{{ l }}</li>
    </ul>
    <ProposalRows v-else-if="lines" :lines="lines" compact />

    <p v-if="card.note" class="note" data-smoke="chat-card-note">{{ card.note }}</p>
    <p v-if="error" class="error" role="status">{{ error }}</p>

    <footer v-if="pending || canUndo">
      <template v-if="pending">
        <button type="button" class="btn small" :disabled="busy" data-smoke="chat-card-discard" @click="act('discard')">放弃</button>
        <button type="button" class="btn small" :disabled="busy" data-smoke="chat-card-keep" @click="act('keep')">暂不调整</button>
        <button type="button" class="btn leaf small" :disabled="busy" :aria-busy="busy" data-smoke="chat-card-confirm" @click="act('confirm')">
          <AppIcon name="check" />{{ confirmText }}
        </button>
      </template>
      <button v-else type="button" class="btn small" :disabled="busy" data-smoke="chat-card-undo" @click="act('undo')">撤销</button>
    </footer>
  </section>
</template>

<style scoped>
.chat-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 12px 12px;
  background: var(--bg);
  border: 1.5px solid var(--line-strong);
  border-radius: 12px;
  animation: rise 0.3s var(--ease-out) both;
}
.chat-card.proposal.pending {
  border-color: var(--warn);
}
header {
  display: flex;
  align-items: center;
  gap: 6px;
}
header .icon {
  flex: none;
  width: 17px;
  height: 17px;
  color: var(--ok);
}
.proposal header .icon {
  color: var(--warn);
}
h3 {
  font-size: 15px;
  font-weight: 800;
}
.lines {
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: 14px;
  line-height: 1.55;
}
.lines.struck {
  color: var(--ink-3);
  text-decoration: line-through;
}
.note {
  font-size: 13px;
  font-weight: 600;
  color: var(--ok);
}
.discarded .note,
.expired .note,
.undone .note {
  color: var(--ink-2);
}
.error {
  font-size: 13px;
  font-weight: 600;
  color: var(--warn);
}
footer {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 4px;
}
.btn.small {
  padding: 4px 12px;
  font-size: 13.5px;
}
.btn.small .icon {
  width: 15px;
  height: 15px;
}
</style>
