<script setup lang="ts">
/**
 * 设置 → 桌面播放器（13 号分支，调试）：只在开发版或 GSD_DESKTOP_DEBUG=1 时出现。
 * 看主进程状态机现在播什么、下一段是什么、为什么；手动触发事件、切时段 / 场景、播任意片段、倍速；
 * 跑「自动验收」（SPEC-DS-9 / DS-2 / DS-3，约 6 分钟，结果写 JSON）和导出播放记录。
 * 画面在桌面窗口里（开发版是那个普通窗口），这一页只是遥控器。
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { DAY_STATE_TEXT } from '@shared/dayflow'
import type { ScheduleState } from '@shared/events'
import { INSERT_CHOICES, SCENE_TEXT, type CabinEntry, type CabinWant, type IslandTime, type PlayerDebugAction, type PlayerEventKind, type PlayerStatus, type SceneId } from '@shared/player'

const st = ref<PlayerStatus | null>(null)
const error = ref('')
const exported = ref('')
const pickClip = ref('')
const pickCam = ref('')

const EVENTS: [PlayerEventKind, string][] = [
  ['reminder', '提醒（挥手）'],
  ['task_done', '完成一项（欢呼）'],
  ['deadline_risk', '截止风险（小跑回屋）'],
]
const TIMES: [IslandTime | null, string][] = [
  [null, '跟系统时间'],
  ['morning', '早'],
  ['noon', '午'],
  ['night', '夜'],
]
const SCENES: [SceneId, CabinEntry | undefined, string][] = [
  ['island', undefined, '岛屿'],
  ['classroom', undefined, '魔法教室'],
  ['cabin', 'door', '木屋：进门'],
  ['cabin', 'study', '木屋：学习中'],
  ['cabin', 'sleep', '木屋：睡觉'],
]
const WANTS: [CabinWant, string][] = [
  ['study', '接着学'],
  ['sleep', '去睡觉'],
  ['wake', '起床出门'],
]
const RATES = [1, 2, 4]
/** 14 号：强制日程状态（null = 按课表、待办、作息算） */
const DAY_STATES: [ScheduleState | null, string][] = [[null, '按日程'], ...(['wake', 'idle', 'class', 'study', 'sleep'] as ScheduleState[]).map((k): [ScheduleState, string] => [k, DAY_STATE_TEXT[k]])]
const STEP_TEXT = { pending: '等着', running: '进行中', pass: '通过', fail: '没通过', skip: '跳过' } as const

const time = computed(() => (st.value ? (st.value.forcedTime ?? null) : null))
const clipsHere = computed(() => st.value?.clips ?? [])

async function load() {
  try {
    st.value = await window.gsd.invoke('player:status')
    error.value = ''
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  }
}
async function act(a: PlayerDebugAction) {
  try {
    await window.gsd.invoke('player:debug', a)
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  }
  void load()
}
async function exportReport() {
  exported.value = (await window.gsd.invoke('player:export')) ?? ''
}
const ago = (at: number) => `${Math.max(0, Math.round((Date.now() - at) / 1000))} 秒前`

let timer: number | undefined
onMounted(() => {
  void load()
  timer = window.setInterval(load, 500)
})
onBeforeUnmount(() => window.clearInterval(timer))
</script>

<template>
  <div class="player-page">
    <p v-if="error" class="msg bad">{{ error }}</p>
    <template v-if="st">
      <section class="card rise">
        <h3>现在</h3>
        <p v-if="!st.ready" class="msg bad">没有在播：{{ st.reason }}</p>
        <p v-if="st.flow" class="role" data-smoke="flow-status">
          场景串联{{ st.flow.on ? '开着' : '关着（手动切过场景）' }} · 日程 {{ DAY_STATE_TEXT[st.flow.state] }}{{ st.flow.forced ? '（强制）' : '' }} · 该在 {{ SCENE_TEXT[st.flow.goal] }}<template v-if="st.flow.rushLeftS !== null"> · 截止风险后学习还剩 {{ Math.ceil(st.flow.rushLeftS / 60) }} 分钟</template>
        </p>
        <p class="role">
          {{ SCENE_TEXT[st.scene] }}<template v-if="st.scene === 'island'"> · {{ st.variant }}（系统时间是 {{ st.autoTime }}{{ st.forcedTime ? `，强制 ${st.forcedTime}` : '' }}）</template>
          · {{ st.playing ? '播放' : '暂停' }} · {{ st.rate }}× · 等过 {{ st.stalls }} 次，最长 {{ st.maxStallMs }} ms
        </p>
        <table class="layers">
          <thead>
            <tr><th>层</th><th>正在播</th><th>帧</th><th>为什么</th><th>下一段</th></tr>
          </thead>
          <tbody>
            <tr v-for="l in st.layers" :key="l.layer">
              <td>{{ l.layer === 'elaina' ? '伊蕾娜' : '老师' }}</td>
              <td class="mono">{{ l.clip ?? '(空场)' }} #{{ l.seq }}</td>
              <td class="mono">{{ l.frame }}</td>
              <td>{{ l.why }}</td>
              <td><span class="mono">{{ l.next ?? '(空场)' }}</span> <small>{{ l.nextWhy }}</small></td>
            </tr>
          </tbody>
        </table>
        <p v-if="st.island" class="where">
          位置 {{ st.island.node }} · 待机 {{ st.island.restLoops }}/{{ st.island.insertAfter }} 圈后插一个 · 排着的插入 {{ st.island.pending ?? '无' }} · 篝火还坐 {{ st.island.fireLoopsLeft }} 圈 · 上一个插入 {{ st.island.lastInsert ?? '无' }}
          · 事件队列 {{ st.island.events.length ? st.island.events.map((e) => `${e.kind}(${e.ageS}s)`).join('、') : '空' }}
        </p>
        <p v-if="st.cabin" class="where">想做 {{ st.cabin.want }} · 机位 {{ st.cabin.cam }}{{ st.cabin.camNext ? ` → ${st.cabin.camNext}` : '' }} · 笑过 {{ st.cabin.smiles }} 次{{ st.cabin.out ? ' · 已出门' : '' }}</p>
        <p v-if="st.classroom" class="where">老师讲课 {{ st.classroom.t1Loops }}/{{ st.classroom.t2After }} 圈后踱步</p>
      </section>

      <section v-if="st.debug" class="card rise">
        <h3>遥控</h3>
        <div class="row">
          <span>事件</span>
          <button v-for="[k, t] in EVENTS" :key="k" type="button" class="btn" @click="act({ kind: 'event', event: k })">{{ t }}</button>
        </div>
        <div class="row">
          <span>日程</span>
          <button v-for="[k, t] in DAY_STATES" :key="String(k)" type="button" class="btn" :class="{ leaf: st.flow?.on && (k === null ? !st.flow.forced : st.flow.forced && st.flow.state === k) }" @click="act({ kind: 'state', state: k })">{{ t }}</button>
          <button v-if="st.flow?.on" type="button" class="btn" @click="act({ kind: 'flow', on: false })">关掉场景串联</button>
        </div>
        <div class="row">
          <span>时段</span>
          <button v-for="[k, t] in TIMES" :key="String(k)" type="button" class="btn" :class="{ leaf: time === k }" @click="act({ kind: 'time', time: k })">{{ t }}</button>
        </div>
        <div class="row">
          <span>场景</span>
          <button v-for="[s, e, t] in SCENES" :key="t" type="button" class="btn" @click="act({ kind: 'scene', scene: s, entry: e })">{{ t }}</button>
        </div>
        <div v-if="st.scene === 'island'" class="row">
          <span>插入</span>
          <button v-for="k in INSERT_CHOICES" :key="k" type="button" class="btn" @click="act({ kind: 'insert', insert: k })">{{ k === 'fire' ? '去篝火坐' : k }}</button>
        </div>
        <div v-if="st.scene === 'cabin'" class="row">
          <span>木屋</span>
          <button v-for="[k, t] in WANTS" :key="k" type="button" class="btn" @click="act({ kind: 'cabin', want: k })">{{ t }}</button>
          <select v-model="pickCam" aria-label="书桌机位">
            <option value="">换机位…</option>
            <option v-for="c in st.cams" :key="c" :value="c">{{ c }}</option>
          </select>
          <button type="button" class="btn" :disabled="!pickCam" @click="act({ kind: 'cam', cam: pickCam })">换</button>
        </div>
        <div class="row">
          <span>片段</span>
          <select v-model="pickClip" aria-label="下一段播哪个片段">
            <option value="">选一个…</option>
            <option v-for="c in clipsHere" :key="c.layer + c.name" :value="c.name">{{ c.name }}（{{ c.frames }} 帧{{ c.loop ? '，循环' : '' }}{{ c.from ? `，${c.from}→${c.to}` : '' }}）</option>
          </select>
          <button type="button" class="btn" :disabled="!pickClip" @click="act({ kind: 'clip', clip: pickClip })">下一段播它</button>
        </div>
        <div class="row">
          <span>倍速</span>
          <button v-for="r in RATES" :key="r" type="button" class="btn" :class="{ leaf: st.rate === r }" @click="act({ kind: 'rate', rate: r })">{{ r }}×</button>
        </div>
      </section>

      <section v-if="st.debug" class="card rise">
        <h3>自动验收</h3>
        <p class="role">按 SPEC-DS-9 / DS-2 / DS-3 依次触发事件、切时段、走三个场景，再强制日程状态走一天（14 号），看桌面上实际播了什么；按原速约 11 分钟，桌面窗口要露着。结果写成 JSON（只有片段名、帧数和毫秒）。</p>
        <div class="row">
          <button type="button" class="btn leaf" :disabled="st.acceptance?.running" data-smoke="player-acceptance" @click="act({ kind: 'acceptance', run: true })">{{ st.acceptance?.running ? '正在跑…' : '开始' }}</button>
          <button v-if="st.acceptance?.running" type="button" class="btn" @click="act({ kind: 'acceptance', run: false })">停下</button>
          <button type="button" class="btn" @click="exportReport">导出播放记录</button>
        </div>
        <p v-if="exported" class="where">已写到 {{ exported }}</p>
        <p v-if="st.acceptance?.file" class="where">验收结果：{{ st.acceptance.file }}</p>
        <ol v-if="st.acceptance" class="steps">
          <li v-for="s in st.acceptance.steps" :key="s.id" :class="s.status">
            <b>{{ STEP_TEXT[s.status] }}</b> {{ s.title }}
            <small v-if="s.status === 'fail' || s.status === 'pass'">期望 {{ s.expect }}；实际 {{ s.got }}{{ s.detail ? `（${s.detail}）` : '' }}</small>
          </li>
        </ol>
      </section>

      <section class="card rise">
        <h3>最近播过的</h3>
        <ol class="history">
          <li v-for="(h, i) in [...st.history].reverse().slice(0, 30)" :key="i">
            <span class="mono">{{ h.clip ?? '(空场)' }}</span> <small>{{ h.layer === 'teacher' ? '老师' : '' }} {{ h.variant }} · {{ h.why }} · {{ ago(h.at) }}<template v-if="h.prev"> · 上一段 {{ h.prev.presented }}/{{ h.prev.frames }} 帧{{ h.prev.stallMs ? `，等 ${h.prev.stallMs} ms` : '' }}{{ h.prev.gapMs !== null ? `，间隔 ${h.prev.gapMs} ms` : '' }}</template></small>
          </li>
        </ol>
      </section>
    </template>
  </div>
</template>

<style scoped>
.player-page {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
h3 {
  font-size: 18px;
  font-weight: 800;
}
.role {
  margin-top: 4px;
  font-size: 13.5px;
  color: var(--ink-2);
}
.where {
  margin-top: 8px;
  font-size: 12.5px;
  color: var(--ink-3);
}
.mono {
  font-family: var(--mono);
  font-size: 12.5px;
}
.layers {
  width: 100%;
  margin-top: 10px;
  border-collapse: collapse;
  font-size: 13px;
}
.layers th,
.layers td {
  text-align: left;
  padding: 4px 6px;
  border-bottom: 1px solid var(--line);
  vertical-align: top;
}
.layers small,
.history small,
.steps small {
  color: var(--ink-3);
}
.row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-top: 10px;
}
.row > span {
  width: 3em;
  font-size: 13px;
  color: var(--ink-2);
}
.row select {
  font: inherit;
  font-size: 13px;
  padding: 4px 6px;
  color: var(--ink);
  background: var(--card);
  border: 1px solid var(--line-strong);
  border-radius: 8px;
}
.steps,
.history {
  margin-top: 10px;
  padding-left: 1.4em;
  display: grid;
  gap: 4px;
  font-size: 13px;
}
.steps small {
  display: block;
}
.steps .pass b {
  color: var(--ok);
}
.steps .fail b {
  color: var(--bad);
}
.steps .running b {
  color: var(--warn);
}
.msg.bad {
  color: var(--bad);
  font-size: 13px;
}
</style>
