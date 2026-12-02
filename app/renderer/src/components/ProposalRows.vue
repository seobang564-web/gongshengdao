<script setup lang="ts">
/**
 * 重排方案的三行内容（原安排 / 中间一行 / 建议调整）和底部提醒。
 * 弹窗 RescheduleCard.vue 和聊天里的待确认卡片 ChatCard.vue 共用（10 号分支从 RescheduleCard 抽出来，样式不变）；
 * compact 是聊天里用的小号字。
 */
import type { ProposalLines } from '@shared/reschedule'
import AppIcon from './AppIcon.vue'

defineProps<{ lines: ProposalLines; compact?: boolean }>()
</script>

<template>
  <div class="proposal" :class="{ compact }">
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
  </div>
</template>

<style scoped>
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

/* 聊天里：贴着卡片边、字小一号 */
.compact .rows,
.compact .notes {
  margin: 8px 0 0;
}
.compact .row {
  grid-template-columns: 62px minmax(0, 1fr);
  gap: 8px;
  padding: 8px 10px;
}
.compact dt {
  font-size: 12.5px;
}
.compact dd {
  font-size: 14px;
}
.compact .notes {
  font-size: 12.5px;
}
</style>
