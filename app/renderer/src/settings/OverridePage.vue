<script setup lang="ts">
/**
 * 设置 → 调课（3 号分支）：调课记录的列表、添加、撤销。
 * 调课不改原课表，撤销一条就是删掉这条记录，那天的课恢复原样。
 * 列表在页面里用 overrideItems 直接算（课表缓存里带着全部记录），完了 reloadTimetable() 让周视图、今日课程卡一起更新。
 * 增删走重排确认（6 号分支，开题 4.6）：调课可能挪动已有安排，先出方案，不用挪就直接生效，要挪就弹三行确认卡片。
 */
import { computed, ref } from 'vue'
import { OVERRIDE_ACTION_NAMES, overrideItems, type OverrideItem } from '@shared/timetable'
import AppIcon from '../components/AppIcon.vue'
import OverrideEditor from '../components/OverrideEditor.vue'
import type { Proposal } from '@shared/reschedule'
import { outcomeText, present, submitChange, type Outcome } from '../reschedule'
import { errorText, reloadTimetable, timetable, timetableSource, today } from '../timetable'

// 每次打开都重读一遍：调课以后也可能从别处加（14 号分支的聊天工具在主进程里加）
void reloadTimetable()

const items = computed(() => (timetableSource.value ? overrideItems(timetableSource.value) : []))
const upcoming = computed(() => items.value.filter((o) => o.lastDate >= today.value))
const past = computed(() => items.value.filter((o) => o.lastDate < today.value).reverse())
const noTerm = computed(() => timetable.value !== null && timetable.value.week1Monday === null)
const noCourses = computed(() => timetable.value !== null && timetable.value.courses.length === 0)

const adding = ref(false)
const message = ref<{ ok: boolean; text: string; warnings?: string[] } | null>(null)

function show(o: Outcome) {
  message.value = { ok: o.result !== 'discarded', text: outcomeText(o), warnings: o.result === 'discarded' ? [] : o.proposal.warnings }
}
async function onProposed(p: Proposal) {
  adding.value = false
  try {
    show(await present(p))
  } catch (e) {
    message.value = { ok: false, text: errorText(e) }
  }
}

/** 撤销要点两下：第一下变成「确定撤销」 */
const confirming = ref<number | null>(null)
const busy = ref<number | null>(null)
async function undo(item: OverrideItem) {
  if (confirming.value !== item.id) {
    confirming.value = item.id
    return
  }
  busy.value = item.id
  try {
    show(await submitChange({ kind: 'remove_override', id: item.id }))
  } catch (e) {
    message.value = { ok: false, text: errorText(e) }
  } finally {
    busy.value = null
    confirming.value = null
  }
}
</script>

<template>
  <div>
    <div class="card rise">
      <div class="head">
        <h3>调课记录</h3>
        <button
          type="button"
          class="btn small leaf"
          :disabled="noTerm || noCourses"
          data-smoke="override-add"
          @click="(adding = true), (message = null)"
        >
          <AppIcon name="plus" />添加调课
        </button>
      </div>
      <p v-if="noTerm" class="hint">还没设学期，不知道哪天是第几周。<RouterLink to="/settings/term">先去设学期</RouterLink></p>
      <p v-else-if="noCourses" class="hint">还没有课程。<RouterLink to="/timetable">先去课程表录入</RouterLink></p>

      <p v-if="message" class="msg" :class="message.ok ? 'ok' : 'bad'" role="status">{{ message.text }}</p>
      <p v-for="w in message?.warnings ?? []" :key="w" class="msg warn">⚠ {{ w }}</p>

      <p v-if="timetable && items.length === 0 && !noTerm" class="empty">
        还没有调课。停课、改时间、改教室、补课都在这里记一笔，原课表不用改。
      </p>

      <template v-if="upcoming.length">
        <h4>接下来</h4>
        <ul class="list" data-smoke="override-list">
          <li v-for="o in upcoming" :key="o.id" :class="{ broken: o.problem }" data-smoke="override-item">
            <span class="badge" :class="o.action">{{ OVERRIDE_ACTION_NAMES[o.action] }}</span>
            <div class="text">
              <strong>{{ o.summary }}</strong>
              <small v-if="o.note || o.origin === 'chat'">
                {{ [o.note, o.origin === 'chat' ? '聊天里加的' : ''].filter(Boolean).join(' · ') }}
              </small>
              <small v-if="o.problem" class="problem">已失效，不起作用：{{ o.problem }}</small>
            </div>
            <button
              type="button"
              class="btn small"
              :class="{ danger: confirming === o.id }"
              :disabled="busy === o.id"
              :aria-busy="busy === o.id"
              data-smoke="override-undo"
              @click="undo(o)"
              @blur="confirming === o.id && (confirming = null)"
            >
              {{ confirming === o.id ? '确定撤销' : '撤销' }}
            </button>
          </li>
        </ul>
      </template>

      <details v-if="past.length" class="past">
        <summary>已经过去的（{{ past.length }} 条）</summary>
        <ul class="list">
          <li v-for="o in past" :key="o.id" :class="{ broken: o.problem }">
            <span class="badge" :class="o.action">{{ OVERRIDE_ACTION_NAMES[o.action] }}</span>
            <div class="text">
              <strong>{{ o.summary }}</strong>
              <small v-if="o.note">{{ o.note }}</small>
              <small v-if="o.problem" class="problem">已失效：{{ o.problem }}</small>
            </div>
            <button
              type="button"
              class="btn small"
              :class="{ danger: confirming === o.id }"
              :disabled="busy === o.id"
              @click="undo(o)"
              @blur="confirming === o.id && (confirming = null)"
            >
              {{ confirming === o.id ? '确定撤销' : '撤销' }}
            </button>
          </li>
        </ul>
      </details>
    </div>

    <div class="card rise about">
      <h3>怎么算</h3>
      <p>
        调课不改原课表，只另记一笔。查某天的课时，先按课表和周次算出本来的课，再叠上这天的调课；撤销一条，那天就恢复原样。
        一节课在一天里只能有一条调课（改时间可以顺带改教室）。课表改过周次或学期以后，对不上的调课会标「已失效」，不再起作用。
      </p>
    </div>

    <OverrideEditor v-if="adding && timetableSource" :source="timetableSource" @proposed="onProposed" @close="adding = false" />
  </div>
</template>

<style scoped>
.head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 6px;
}
.head h3 {
  margin-bottom: 0;
}
h4 {
  margin: 12px 0 4px;
  font-size: 13px;
  font-weight: 600;
  color: var(--ink-3);
}
.list {
  list-style: none;
}
.list li {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 9px 0;
  border-top: 1px solid var(--line);
}
.list li:first-child {
  border-top: 0;
}
.text {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.text strong {
  font-size: 14.5px;
  font-weight: 600;
  overflow-wrap: anywhere;
}
.text small {
  font-size: 12.5px;
  color: var(--ink-2);
}
.text .problem {
  color: var(--warn);
}
li.broken strong {
  color: var(--ink-3);
  text-decoration: line-through;
}
.btn.danger {
  color: var(--bad);
  border-color: var(--bad);
}
.past {
  margin-top: 12px;
}
.past summary {
  font-size: 13.5px;
  color: var(--ink-2);
  cursor: pointer;
}
.empty,
.hint {
  font-size: 14px;
  color: var(--ink-2);
  padding: 4px 0;
}
.hint a {
  margin-left: 6px;
  color: var(--logo);
}
.msg {
  margin: 6px 0;
  font-size: 14px;
}
.ok {
  color: var(--ok);
}
.bad {
  color: var(--bad);
}
.warn {
  color: var(--warn);
}
.about p {
  font-size: 13.5px;
  line-height: 1.7;
  color: var(--ink-2);
}
</style>
