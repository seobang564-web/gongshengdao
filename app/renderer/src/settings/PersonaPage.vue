<script setup lang="ts">
/**
 * 设置 → 人物（11 号分支，开题 5.5、5.6）。
 * 两个对话对象：伊蕾娜、Alice 老师（选了以后右边聊天面板跟着换；聊天记录按人物分，记忆共用；岛屿画面不跟着换）。
 * 记忆：界面上没有记忆清单（开题 5.5），只显示「记得几件事」、向量模型状态，和一个「删除全部记忆」——
 * 连两个人物的聊天记录一起清（不然下次整理又会从旧记录里把记忆恢复出来），课表、任务、作息保留。
 * 开发版多一个「记忆测试（真模型）」（SPEC-AI-3，结果写 evidence/memory/real_run.json）。
 */
import { computed, onMounted, onUnmounted, ref } from 'vue'
import type { PersonaId } from '@shared/chat'
import type { MemcheckReport, MemoryStatus, PersonaView } from '@shared/memory'
import { switchPersona } from '../chat'
import { errorText } from '../timetable'

const view = ref<PersonaView | null>(null)
const error = ref<string | null>(null)
const done = ref<string | null>(null)
const clearing = ref(false)

const EMBED_TEXT: Record<MemoryStatus['embed'], string> = {
  ready: '本机向量模型（bge-small-zh）可用',
  no_model: '没找到向量模型文件：先按字面相似度找记忆（下载方法见聊天接入说明）',
  no_deps: '识别服务缺依赖（onnxruntime）：先按字面相似度找记忆',
  down: '识别服务没起来：先按字面相似度找记忆，聊天不受影响',
  unknown: '还没用过向量模型（第一次聊天时加载）',
}

async function load() {
  try {
    view.value = await window.gsd.invoke('persona:get')
    error.value = null
  } catch (e) {
    error.value = errorText(e)
  }
}

let off: (() => void) | null = null
onMounted(() => {
  void load()
  off = window.gsd.onChatStream((e) => {
    if (e.kind === 'reset') void load()
    if (e.kind === 'memcheck') progress.value = { done: e.done, total: e.total }
  })
})
onUnmounted(() => off?.())

async function choose(id: PersonaId) {
  if (view.value?.current === id) return
  await switchPersona(id)
  await load()
}

async function clearAll() {
  const n = view.value?.memory.count ?? 0
  if (!confirm(`删除全部记忆？\n\n会清空${n ? `她们记得的 ${n} 件事和` : ''}和伊蕾娜、Alice 老师的全部聊天记录，不能恢复。\n课表、任务、作息不受影响。`)) return
  clearing.value = true
  done.value = null
  try {
    const r = await window.gsd.invoke('memory:clearAll')
    done.value = `已删除：记忆 ${r.memories} 件，聊天记录 ${r.messages} 条。`
    await load()
  } catch (e) {
    error.value = errorText(e)
  } finally {
    clearing.value = false
  }
}

// —— 记忆测试（开发版） ——
const report = ref<MemcheckReport | null>(null)
const progress = ref<{ done: number; total: number } | null>(null)
async function runMemcheck() {
  if (!confirm('用真模型跑一遍记忆测试（3 件带日期的计划 → 到期跟进 → 删除后不再提及；全在临时的测试库里，不碰你的聊天记录和记忆），会花一点模型费用，大约 1–3 分钟。开始吗？')) return
  report.value = null
  error.value = null
  progress.value = { done: 0, total: 7 }
  try {
    report.value = await window.gsd.invoke('memory:memcheck')
  } catch (e) {
    error.value = errorText(e)
  } finally {
    progress.value = null
  }
}
const plansOk = computed(() => report.value?.plans.filter((p) => p.pass).length ?? 0)
</script>

<template>
  <div class="persona-page">
    <p v-if="error" class="msg bad" role="alert">{{ error }}</p>

    <template v-if="view">
      <section class="card rise">
        <h3>和谁聊</h3>
        <p class="role">两位都住在岛上：聊天记录各是各的，记得的事是共用的，换过去她也「听说过」你的事。桌面上的画面不跟着换。</p>
        <div class="people">
          <button
            v-for="p in view.list"
            :key="p.id"
            type="button"
            class="person"
            :class="{ on: view.current === p.id }"
            :aria-pressed="view.current === p.id"
            :data-smoke="`persona-card-${p.id}`"
            @click="choose(p.id)"
          >
            <strong>{{ p.name }}</strong>
            <span>{{ p.intro }}</span>
            <em v-if="view.current === p.id">正在聊</em>
          </button>
        </div>
      </section>

      <section class="card rise">
        <h3>记忆</h3>
        <p class="role" data-smoke="memory-count">
          她们记得你说过的 <b>{{ view.memory.count }}</b> 件事<template v-if="view.memory.pendingFollowups">，其中 {{ view.memory.pendingFollowups }} 件到时候会问问你</template>。
          记忆只存在这台电脑上，不会显示成清单。
        </p>
        <p class="where">{{ EMBED_TEXT[view.memory.embed] }}<template v-if="view.memory.unembedded && view.memory.embed === 'ready'">（还有 {{ view.memory.unembedded }} 件在补算）</template></p>
        <button type="button" class="btn danger" :disabled="clearing" data-smoke="memory-clear" @click="clearAll">{{ clearing ? '正在删除…' : '删除全部记忆' }}</button>
        <p class="where">会连聊天记录一起清空；课表、任务、作息保留。</p>
        <p v-if="done" class="msg ok" role="status" data-smoke="memory-cleared">{{ done }}</p>
      </section>

      <section v-if="view.memcheckTest" class="card rise">
        <h3>记忆测试（开发版）</h3>
        <p class="role">SPEC-AI-3：3 件带日期的计划 → 到期由人物主动跟进（各一次）→ 删除全部记忆 → 之后 0 次提及。在临时的测试库里用真模型和本机向量模型跑；结果只有编号、日期和对错。</p>
        <button type="button" class="btn leaf" :disabled="!!progress" @click="runMemcheck">
          {{ progress ? `跑到第 ${progress.done} / ${progress.total} 步…` : '开始测试' }}
        </button>
        <dl v-if="report" class="result">
          <div><dt>结果</dt><dd :class="report.pass ? 'pass' : 'fail'">{{ report.pass ? '通过' : '没通过' }}</dd></div>
          <div><dt>按时跟进</dt><dd :class="plansOk === report.plans.length ? 'pass' : 'fail'">{{ plansOk }} / {{ report.plans.length }}</dd></div>
          <div><dt>删除后提及</dt><dd :class="report.deletion.pass ? 'pass' : 'fail'">{{ report.deletion.keyHitsInRequests + report.deletion.keyHitsInReplies + report.deletion.followupsAfter }} 次</dd></div>
          <div v-for="p in report.plans" :key="p.id">
            <dt>{{ p.id }}</dt>
            <dd :class="p.pass ? 'pass' : 'fail'">{{ p.followAt ?? '没抽到' }}{{ p.followups > 1 ? `（问了 ${p.followups} 次）` : '' }}</dd>
          </div>
          <div><dt>模型 / 向量</dt><dd>{{ report.model ?? '—' }} / {{ report.embed }}</dd></div>
        </dl>
      </section>
    </template>
  </div>
</template>

<style scoped>
.persona-page {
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
  margin-top: 6px;
  font-size: 12.5px;
  color: var(--ink-3);
}
.people {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
  margin-top: 12px;
}
.person {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 4px;
  text-align: left;
  font: inherit;
  color: var(--ink);
  background: var(--bg);
  border: 1.5px solid var(--line-strong);
  border-radius: 12px;
  padding: 12px 14px;
  cursor: pointer;
  transition: border-color 0.2s ease;
}
.person strong {
  font-size: 16px;
}
.person span {
  font-size: 13px;
  color: var(--ink-2);
}
.person.on {
  border-color: var(--moss);
}
.person em {
  position: absolute;
  top: 10px;
  right: 12px;
  font-style: normal;
  font-size: 12px;
  padding: 1px 8px;
  border-radius: 999px;
  background: var(--leaf);
  color: var(--leaf-ink);
}
.btn {
  margin-top: 12px;
}
.btn.danger {
  color: var(--bad);
  border-color: var(--bad);
}
.result {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px 14px;
  margin-top: 12px;
}
.result dt {
  font-size: 12px;
  color: var(--ink-3);
}
.result dd {
  font-size: 15px;
  font-weight: 700;
}
.result .pass {
  color: var(--ok);
}
.result .fail {
  color: var(--bad);
}
.msg {
  margin-top: 8px;
  font-size: 13.5px;
}
.msg.bad {
  color: var(--bad);
}
.msg.ok {
  color: var(--ok);
}
</style>
