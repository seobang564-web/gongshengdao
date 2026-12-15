<script setup lang="ts">
/**
 * 晚安卡（14 号分支）：日程到了「睡觉」，桌面上的今日课程卡、待办卡换成这一张——
 * 明天第一节课几点、今天还剩几段没勾。人物在木屋睡觉，主动消息的气泡也不弹。
 */
import { computed } from 'vue'
import { addDays, coursesOnDate } from '@shared/timetable'
import { now, timetable, timetableError, timetableSource, today } from '../timetable'
import { todayView } from '../todo'

/** 过了零点「明天」就是今天：睡觉时段跨午夜，0 点以后看的是今天的课 */
const target = computed(() => (now.value.getHours() < 12 ? today.value : addDays(today.value, 1)))
/** 那天的课：课表还没读到 / 没设学期 / 学期外时单独说，不说成「没有课」（Windows 12-14 复测） */
const day = computed(() => {
  const src = timetableSource.value
  return src ? coursesOnDate(target.value, src) : null
})
const first = computed(() => {
  const d = day.value
  return d && d.courses.length ? d.courses.reduce((a, b) => (b.startMin < a.startMin ? b : a)) : null
})
const left = computed(() => (todayView.value?.blocks ?? []).filter((b) => b.status !== 'done').length)
const dayWord = computed(() => (target.value === today.value ? '今天' : '明天'))
</script>

<template>
  <section class="card night" aria-labelledby="goodnight-title" data-smoke="goodnight-card">
    <h3 id="goodnight-title">晚安</h3>
    <p v-if="first">
      {{ dayWord }}第一节 <strong>{{ first.start }}</strong> {{ first.name }}<template v-if="first.room"> · {{ first.room }}</template>
    </p>
    <p v-else-if="timetableError">读不到课表：{{ timetableError }}</p>
    <p v-else-if="!timetable || !day">正在读课表…</p>
    <p v-else-if="day.status === 'no_term'">还没设学期，看不了{{ dayWord }}的课。</p>
    <p v-else-if="day.status !== 'in_term'">{{ dayWord }}不在学期里，没有课。</p>
    <p v-else>{{ dayWord }}没有课，可以睡个好觉。</p>
    <p v-if="left" class="sub">今天还有 {{ left }} 段没勾，明早起来再看。</p>
  </section>
</template>

<style scoped>
.night {
  display: grid;
  gap: 8px;
  padding: 18px 20px;
}
h3 {
  font-size: 18px;
}
p {
  font-size: 14px;
}
.sub {
  color: var(--ink-2);
  font-size: 13px;
}
</style>
