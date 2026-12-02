<script setup lang="ts">
/**
 * 提醒条（7 号分支）：今日待办页、首页顶上列出现在的提醒，没有提醒时不占地方。
 *   每条都有「知道了」（只表示收到，截止风险到间隔还会再提醒——开题 4.8）；
 *   截止风险另有「暂停到今晚」「暂停到明早」（今晚的时间过了就只有明早）；
 *   问进度另有「做完了」「没做」，直接勾掉 / 标成没做（5 号的勾选），答完这条自己消失。
 * 睡觉时段记下的提醒标「睡觉时来的」，起床后在这里看。
 */
import { computed, onMounted } from 'vue'
import type { ReminderItem } from '@shared/reminders'
import AppIcon, { type IconName } from './AppIcon.vue'
import { ackReminder, clockText, reloadReminders, reminderError, reminders, snoozeRisk } from '../reminders'
import { checkBlock, skipBlock, todoError } from '../todo'

const props = withDefaults(defineProps<{ limit?: number }>(), { limit: 5 })

onMounted(() => void reloadReminders())

const shown = computed(() => reminders.value.slice(0, props.limit))
const more = computed(() => Math.max(0, reminders.value.length - props.limit))

const LABEL: Record<ReminderItem['kind'], string> = {
  class_start: '上课',
  block_start: '开始',
  progress_check: '进度',
  deadline_risk: '截止风险',
  deadline_overdue: '已过截止',
}
const ICON: Record<ReminderItem['kind'], IconName> = {
  class_start: 'bell',
  block_start: 'clock',
  progress_check: 'check',
  deadline_risk: 'alert',
  deadline_overdue: 'alert',
}
const isRisk = (r: ReminderItem) => r.kind === 'deadline_risk' || r.kind === 'deadline_overdue'

async function answer(r: ReminderItem, done: boolean) {
  try {
    if (done) await checkBlock(r.refId)
    else await skipBlock(r.refId)
  } catch {
    // 原因在 todoError 里，待办卡上会显示
  }
  await reloadReminders()
}
</script>

<template>
  <section v-if="reminders.length || reminderError" class="reminders rise" aria-label="提醒" data-smoke="reminder-bar">
    <p v-if="reminderError" class="msg" role="alert">{{ reminderError }}</p>
    <ul>
      <li v-for="r in shown" :key="r.id" :class="{ risk: isRisk(r), quiet: r.quiet }" data-smoke="reminder-row" :data-kind="r.kind">
        <AppIcon :name="r.quiet ? 'moon' : ICON[r.kind]" />
        <div class="text">
          <p class="meta">
            <span class="tag">{{ LABEL[r.kind] }}</span>
            <time>{{ clockText(r.firedAt) }}</time>
            <span v-if="r.quiet" class="note">睡觉时来的</span>
          </p>
          <p class="body">{{ r.body }}</p>
        </div>
        <div class="acts">
          <template v-if="r.kind === 'progress_check'">
            <button type="button" class="btn small leaf" @click="answer(r, true)">做完了</button>
            <button type="button" class="btn small" @click="answer(r, false)">没做</button>
          </template>
          <template v-if="r.risk">
            <button
              v-if="r.risk.snooze.tonight !== null"
              type="button"
              class="btn small"
              :title="`暂停到 ${clockText(r.risk.snooze.tonight)}`"
              @click="snoozeRisk(r.risk.taskId, 'tonight')"
            >
              暂停到今晚
            </button>
            <button type="button" class="btn small" :title="`暂停到 ${clockText(r.risk.snooze.morning)}`" @click="snoozeRisk(r.risk.taskId, 'morning')">
              暂停到明早
            </button>
          </template>
          <button type="button" class="btn small" data-smoke="reminder-ack" @click="ackReminder(r.id)">知道了</button>
        </div>
      </li>
    </ul>
    <p v-if="more" class="more">还有 {{ more }} 条提醒</p>
    <p v-if="todoError && shown.some((r) => r.kind === 'progress_check')" class="msg" role="alert">{{ todoError }}</p>
  </section>
</template>

<style scoped>
.reminders {
  margin-bottom: 14px;
  background: var(--card);
  border: 1.5px solid var(--leaf-line);
  border-radius: 12px;
  padding: 6px 16px;
}
ul {
  list-style: none;
}
li {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 12px;
  padding: 10px 0;
}
li + li {
  border-top: 1px solid var(--line);
}
li > .icon {
  width: 24px;
  height: 24px;
  color: var(--moss);
}
li.risk > .icon {
  color: var(--bad);
}
li.quiet > .icon {
  color: var(--ink-3);
}
.meta {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  color: var(--ink-2);
}
.tag {
  font-weight: 700;
  color: var(--ink);
}
li.risk .tag {
  color: var(--bad);
}
time {
  font-variant-numeric: tabular-nums;
}
.note {
  padding: 0 6px;
  border: 1px solid var(--line-strong);
  border-radius: 99px;
  font-size: 12px;
}
.body {
  margin-top: 2px;
  font-size: 15px;
  line-height: 1.5;
}
.acts {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 6px;
  max-width: 300px;
}
.more {
  padding: 4px 0 8px 36px;
  font-size: 13px;
  color: var(--ink-2);
}
.msg {
  padding: 6px 0;
  color: var(--bad);
  font-size: 14px;
}
</style>
