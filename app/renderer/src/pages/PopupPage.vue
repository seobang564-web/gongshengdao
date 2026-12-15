<script setup lang="ts">
/**
 * 桌面浮层（14 号分支，#/popup）：主进程开的一个透明小窗口，在桌面图标上面、能拿到键盘焦点。
 *   finish      「整个写完了吗」（复用 FinishDialog，要填分钟数）
 *   reschedule  重排确认卡（复用 RescheduleCard；选完把结果交给主进程，主进程转告桌面页）
 *   chat        点人物弹的小输入条：回复在输入条下面流式显示（同一个窗口，不会被输入条盖住——Windows 12-14 复测）；
 *               关掉以后还没消失的回复回到人物头顶的气泡
 * 窗口大小跟着内容高度变；Esc、答完、点了别处都关掉。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { PERSONAS, type PersonaId } from '@shared/chat'
import type { PopupClosed, PopupRequest } from '@shared/desktop'
import FinishDialog from '../components/FinishDialog.vue'
import RescheduleCard from '../components/RescheduleCard.vue'
import { pending, present } from '../reschedule'
import { errorText } from '../timetable'
import { bubble, onBubbleStream, type Bubble } from '../desktop-bubble'

const req = ref<PopupRequest | null>(null)
const root = ref<HTMLElement | null>(null)
let ro: ResizeObserver | null = null

const done = (r: PopupClosed['result']) => void window.gsd.invoke('popup:done', r).catch(() => window.close())

// —— 输入条 ——
const text = ref('')
const sending = ref(false)
const error = ref<string | null>(null)
const input = ref<HTMLInputElement | null>(null)
const who = computed(() => (req.value?.kind === 'chat' ? PERSONAS[req.value.persona].name : ''))
/** 这个人物最近说的一句（气泡 8 秒后消失，这里留着直到下一句） */
const reply = ref<Bubble | null>(null)
watch(
  bubble,
  (b) => {
    if (b && req.value?.kind === 'chat' && b.persona === req.value.persona) reply.value = { ...b }
  },
  { deep: true },
)
let offChat: (() => void) | undefined

async function send() {
  const t = text.value.trim()
  if (!t || sending.value || req.value?.kind !== 'chat') return
  sending.value = true
  error.value = null
  try {
    const want: PersonaId = req.value.persona
    const cur = (await window.gsd.invoke('persona:get')).current
    if (cur !== want) await window.gsd.invoke('persona:set', want)
    await window.gsd.invoke('chat:send', t)
    text.value = ''
  } catch (e) {
    error.value = errorText(e)
  } finally {
    sending.value = false
    await nextTick()
    input.value?.focus()
  }
}
const openMain = () => {
  void window.gsd.invoke('desktop:openMain', '/')
  done('closed')
}

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    e.preventDefault()
    done('closed')
  }
}

onMounted(async () => {
  document.documentElement.classList.add('popup-root')
  window.addEventListener('keydown', onKey)
  offChat = window.gsd.onChatStream(onBubbleStream)
  req.value = await window.gsd.invoke('popup:get')
  await nextTick()
  if (root.value) {
    ro = new ResizeObserver(() => void window.gsd.invoke('popup:resize', root.value!.offsetHeight + 2).catch(() => {}))
    ro.observe(root.value)
  }
  const r = req.value
  if (r?.kind === 'reschedule') {
    const o = await present(r.proposal)
    done(o.result)
  } else if (r?.kind === 'chat') input.value?.focus()
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  offChat?.()
  ro?.disconnect()
})
</script>

<template>
  <div ref="root" class="popup" data-smoke="popup">
    <FinishDialog v-if="req?.kind === 'finish'" :task-id="req.taskId" :title="req.title" embedded @close="done('closed')" />
    <RescheduleCard v-else-if="req?.kind === 'reschedule' && pending" :key="pending.id" embedded />
    <form v-else-if="req?.kind === 'chat'" class="quick card" data-smoke="quick-chat" @submit.prevent="send">
      <label class="who" for="quick-input">和{{ who }}说</label>
      <div class="row">
        <input id="quick-input" ref="input" v-model="text" type="text" maxlength="2000" autocomplete="off" :placeholder="`对${who}说点什么…`" :disabled="sending" />
        <button type="submit" class="btn leaf" :disabled="sending || !text.trim()" :aria-busy="sending">发送</button>
      </div>
      <p v-if="reply" class="reply" aria-live="polite" data-smoke="quick-reply">
        <strong>{{ who }}</strong>{{ reply.text || '…' }}
      </p>
      <p v-if="error" class="err" role="alert">{{ error }}</p>
      <p v-else class="hint">Esc 关掉 · <button type="button" class="link" @click="openMain">在主窗口里聊</button></p>
    </form>
  </div>
</template>

<style>
html.popup-root,
html.popup-root body,
html.popup-root #app {
  background: transparent !important;
  overflow: hidden;
}
</style>

<style scoped>
.popup {
  padding: 1px;
}
.quick {
  display: grid;
  gap: 8px;
  padding: 14px 16px 12px;
  border: 1.5px solid var(--line-strong);
  border-radius: 16px;
  background: var(--bg);
}
.who {
  font-size: 13px;
  font-weight: 700;
  color: var(--ink-2);
}
.row {
  display: flex;
  gap: 8px;
}
.row input {
  flex: 1;
  min-width: 0;
  padding: 8px 12px;
  font: inherit;
  color: var(--ink);
  background: var(--paper, var(--bg));
  border: 1.5px solid var(--line-strong);
  border-radius: 10px;
}
.reply {
  display: grid;
  gap: 2px;
  max-height: 240px;
  overflow: auto;
  padding: 8px 12px;
  font-size: 14px;
  line-height: 1.55;
  white-space: pre-wrap;
  background: var(--paper, var(--bg));
  border-radius: 10px;
}
.reply strong {
  font-size: 12px;
  color: var(--ink-2);
}
.hint,
.err {
  font-size: 12px;
  color: var(--ink-2);
}
.err {
  color: var(--danger, var(--ink));
}
.link {
  padding: 0;
  font: inherit;
  color: inherit;
  text-decoration: underline;
  background: none;
  border: 0;
  cursor: pointer;
}
</style>
