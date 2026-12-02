<script setup lang="ts">
/**
 * 右边的聊天面板（9 号分支接上真数据）。
 * 记录从主进程读（只存在本机）；发一句以后伊蕾娜的回复一个字一个字地出来（流式）。
 * 回复的时候发送键变成「停止」。换了备用模型、离线回复、停止的，气泡下面有一行小字。状态在 src/chat.ts。
 * 10 号：聊天工具执行后，回复下面跟卡片（ChatCard.vue：结果卡可撤销、待确认卡三个按钮）。
 * 11 号：头部名字下面一个两段的小切换（伊蕾娜 | Alice 老师），回复中不能切；两个人物各自一串记录，记忆共用。
 * 人物先开口的消息和普通回复一样显示（data-proactive 标出来给 smoke 用）。岛屿画面不跟着切。
 */
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { PERSONA_IDS, PERSONAS } from '@shared/chat'
import { chatError, greeting, hasMore, initChat, loadOlder, loaded, messages, persona, personaCard, sendChat, stopChat, switchPersona, turnId } from '../chat'
import AppIcon from './AppIcon.vue'
import ChatCard from './ChatCard.vue'
import LeafSprig from './LeafSprig.vue'

const NAME = computed(() => personaCard.value.name)
/**
 * 头像放在 public/local/avatar.png（伊蕾娜）、teacher.png（Alice 老师），那个文件夹不进仓库（人物形象有版权）。
 * 没有这个文件时显示一顶魔女帽的剪影。
 */
const AVATAR_FILE = { elaina: 'avatar.png', teacher: 'teacher.png' } as const
const avatarUrl = computed(() => new URL(`local/${AVATAR_FILE[persona.value]}`, document.baseURI).href)
const avatarOk = ref(true)

const draft = ref('')
const list = ref<HTMLElement | null>(null)
const busy = computed(() => turnId.value !== null)
/** 用户往上翻了就不自动滚到底，免得读旧记录时被拽下去 */
let stick = true
watch(persona, () => {
  avatarOk.value = true
  stick = true
})

function toBottom(smooth = true) {
  void nextTick(() => list.value?.scrollTo({ top: list.value.scrollHeight, behavior: smooth ? 'smooth' : 'auto' }))
}

async function send() {
  if (busy.value) {
    await stopChat()
    return
  }
  const text = draft.value.trim()
  if (!text) return
  stick = true
  if (await sendChat(text)) draft.value = ''
  toBottom()
}

let loadingOlder = false
async function onScroll() {
  const el = list.value
  if (!el) return
  stick = el.scrollHeight - el.scrollTop - el.clientHeight < 60
  if (el.scrollTop < 40 && hasMore.value && !loadingOlder) {
    loadingOlder = true
    const before = el.scrollHeight
    try {
      if (await loadOlder()) await nextTick(() => (el.scrollTop = el.scrollHeight - before + el.scrollTop))
    } finally {
      loadingOlder = false
    }
  }
}

// 回复一段段长出来时跟着滚
watch(
  () => {
    const last = messages.value[messages.value.length - 1]
    return `${messages.value.length}:${last?.text.length ?? 0}:${last?.hint ?? ''}:${last?.cards?.length ?? 0}`
  },
  () => {
    if (stick) toBottom(false)
  },
)

onMounted(async () => {
  await initChat()
  toBottom(false)
})
</script>

<template>
  <aside class="panel" :aria-label="`和${NAME}聊天`">
    <div class="box">
      <header>
        <span class="avatar big">
          <img v-if="avatarOk" :src="avatarUrl" alt="" @error="avatarOk = false" />
          <svg v-else viewBox="0 0 64 64" aria-hidden="true">
            <path d="M32 9c5 6 9 15 10.5 25.5L56 39c-6 5-15 8-24 8S14 44 8 39l13.5-4.5C23 24 27 15 32 9z" />
          </svg>
        </span>
        <div>
          <h2>{{ NAME }}</h2>
          <p class="status"><span class="dot" aria-hidden="true"></span>{{ busy ? '正在回复…' : '在线' }}</p>
          <div class="who" role="radiogroup" aria-label="和谁聊">
            <button
              v-for="id in PERSONA_IDS"
              :key="id"
              type="button"
              role="radio"
              :aria-checked="persona === id"
              :class="{ on: persona === id }"
              :disabled="busy && persona !== id"
              :data-smoke="`persona-${id}`"
              @click="switchPersona(id)"
            >
              {{ PERSONAS[id].label }}
            </button>
          </div>
        </div>
        <LeafSprig class="corner" />
      </header>

      <ol ref="list" class="messages" aria-live="polite" data-smoke="chat-list" @scroll.passive="onScroll">
        <li v-if="loaded && !messages.length" class="her">
          <span class="avatar small">
            <img v-if="avatarOk" :src="avatarUrl" alt="" />
            <svg v-else viewBox="0 0 64 64" aria-hidden="true">
              <path d="M32 9c5 6 9 15 10.5 25.5L56 39c-6 5-15 8-24 8S14 44 8 39l13.5-4.5C23 24 27 15 32 9z" />
            </svg>
          </span>
          <div class="bubble"><p>{{ greeting }}</p></div>
        </li>
        <li v-for="m in messages" :key="m.key" :class="m.from" data-smoke="chat-msg" :data-from="m.from" :data-streaming="m.streaming ? '1' : '0'" :data-proactive="m.proactive ?? ''">
          <span v-if="m.from === 'her'" class="avatar small">
            <img v-if="avatarOk" :src="avatarUrl" alt="" />
            <svg v-else viewBox="0 0 64 64" aria-hidden="true">
              <path d="M32 9c5 6 9 15 10.5 25.5L56 39c-6 5-15 8-24 8S14 44 8 39l13.5-4.5C23 24 27 15 32 9z" />
            </svg>
          </span>
          <div class="bubble">
            <p :class="{ typing: m.streaming }">
              <template v-if="m.text">{{ m.text }}</template>
              <span v-else-if="m.streaming" class="dots" aria-label="正在输入"><i></i><i></i><i></i></span>
            </p>
            <small v-if="m.hint" class="hint" data-smoke="chat-hint">
              {{ m.hint }}<template v-if="m.needKey">（<RouterLink to="/settings/model">去设置填密钥</RouterLink>）</template>
            </small>
            <ChatCard v-for="c in m.cards ?? []" :key="c.id" :card="c" />
          </div>
        </li>
        <li v-if="chatError" class="note"><p data-smoke="chat-error">{{ chatError }}</p></li>
      </ol>

      <form @submit.prevent="send">
        <input
          v-model="draft"
          type="text"
          maxlength="2000"
          :placeholder="`和${NAME}聊聊…`"
          :aria-label="`想对${NAME}说的话`"
          data-smoke="chat-input"
        />
        <button type="submit" :aria-label="busy ? '停止' : '发送'" :title="busy ? '停止' : '发送'" :class="{ stop: busy }" data-smoke="chat-send">
          <AppIcon :name="busy ? 'stop' : 'send'" />
        </button>
      </form>
    </div>
  </aside>
</template>

<style scoped>
.panel {
  background: var(--bg-chat);
  padding: 35px 6px 18px 9px;
  min-height: 0;
}
.box {
  display: flex;
  flex-direction: column;
  height: 100%;
  background: var(--card);
  border: 1.5px solid var(--line-strong);
  border-radius: 18px;
  padding: 0 9px 14px 10px;
}

/* —— 头部：大头像、名字、在线 —— */
header {
  position: relative;
  display: flex;
  align-items: center;
  gap: 13px;
  height: 138px;
  padding-left: 4px;
  border-bottom: 1px solid var(--line-strong);
}
h2 {
  font-size: 30px;
  font-weight: 800;
  letter-spacing: 0.03em;
  line-height: 1.3;
}
.status {
  display: flex;
  align-items: center;
  gap: 9px;
  font-size: 17px;
  color: var(--ink);
}
.dot {
  position: relative;
  width: 11px;
  height: 11px;
  border-radius: 50%;
  background: var(--ok);
}
/* 在线的圆点外面一圈一圈往外散 */
.dot::after {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: 50%;
  background: var(--ok);
  animation: ripple 2.6s var(--ease-out) infinite;
}
/* 和谁聊：两段的小切换 */
.who {
  display: inline-flex;
  margin-top: 7px;
  padding: 2px;
  border: 1.5px solid var(--line-strong);
  border-radius: 999px;
}
.who button {
  font: inherit;
  font-size: 13px;
  line-height: 1;
  padding: 5px 11px;
  color: var(--ink-2);
  background: none;
  border: 0;
  border-radius: 999px;
  cursor: pointer;
  transition:
    background 0.2s ease,
    color 0.2s ease;
}
.who button.on {
  color: var(--leaf-ink);
  background: var(--leaf);
  font-weight: 700;
}
.who button:disabled {
  cursor: not-allowed;
  opacity: 0.5;
}
.corner {
  position: absolute;
  top: 14px;
  right: 2px;
  width: 30px;
  height: 38px;
  /* 从右上角斜着垂下来：先左右翻，再往左倒 */
  transform: rotate(-16deg) scaleX(-1);
}

.avatar {
  flex: none;
  display: grid;
  place-items: center;
  border-radius: 50%;
  overflow: hidden;
  background: light-dark(#e9e2f0, #3a3547);
  color: light-dark(#4a4160, #cfc6e6);
}
.avatar.big {
  width: 106px;
  height: 106px;
  border: 1.5px solid var(--avatar-ring);
}
.avatar.small {
  width: 46px;
  height: 46px;
  margin-top: 2px;
}
.avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.avatar svg {
  width: 70%;
  fill: currentColor;
}

/* —— 消息 —— */
.messages {
  flex: 1;
  min-height: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 26px;
  padding: 22px 0 12px;
  overflow-y: auto;
  scrollbar-width: none;
}
.messages li {
  display: flex;
  gap: 9px;
  animation: rise 0.4s var(--ease-out) both;
}
.messages p {
  position: relative;
  font-size: 19px;
  line-height: 1.55;
  white-space: pre-line;
  padding: 14px 17px;
  border-radius: 15px;
}
.bubble {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.me .bubble {
  flex: none;
  max-width: 88%;
  align-items: flex-end;
}
.her p {
  background: var(--bubble);
  border: 1.5px solid var(--line-strong);
}
.hint {
  font-size: 12.5px;
  line-height: 1.5;
  color: var(--ink-2);
  padding: 0 6px;
}
.hint a {
  color: var(--moss);
}
/* 回复还没出字时：三个点一跳一跳 */
.dots {
  display: inline-flex;
  gap: 5px;
  padding: 4px 0;
}
.dots i {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--ink-3);
  animation: blink 1.2s ease-in-out infinite;
}
.dots i:nth-child(2) {
  animation-delay: 0.2s;
}
.dots i:nth-child(3) {
  animation-delay: 0.4s;
}
/* 气泡指向头像的小尖角：一个转了 45° 的小方块，露出左下两条边 */
.her p::before {
  content: '';
  position: absolute;
  left: -6.5px;
  top: 30px;
  width: 11px;
  height: 11px;
  background: var(--bubble);
  border-left: 1.5px solid var(--line-strong);
  border-bottom: 1.5px solid var(--line-strong);
  transform: rotate(45deg);
}
.me {
  justify-content: flex-end;
}
.me p {
  background: var(--leaf);
  color: var(--leaf-ink);
  padding: 11px 22px;
}
.note p {
  font-size: 13px;
  color: var(--ink-2);
  padding: 0 6px;
  text-align: center;
  flex: 1;
}

/* —— 输入 —— */
form {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 52px;
  padding: 0 8px 0 16px;
  background: var(--bg-chat);
  border: 1.5px solid var(--line-strong);
  border-radius: 13px;
  transition: border-color 0.2s ease;
}
form:focus-within {
  border-color: var(--moss);
}
input {
  flex: 1;
  min-width: 0;
  font: inherit;
  font-size: 17px;
  color: var(--ink);
  background: none;
  border: 0;
  outline: none;
}
input::placeholder {
  color: var(--ink-3);
}
form button {
  flex: none;
  display: grid;
  place-items: center;
  width: 40px;
  height: 33px;
  color: #fffbe9;
  background: var(--moss);
  border: 0;
  border-radius: 9px;
  cursor: pointer;
  transition: transform 0.25s var(--ease-spring);
}
form button .icon {
  width: 22px;
  height: 22px;
}
form button:hover {
  transform: translateX(2px) rotate(-6deg);
}
form button:active {
  transform: scale(0.92);
}
form button.stop:hover {
  transform: none;
}

@keyframes blink {
  0%,
  80%,
  to {
    opacity: 0.25;
    transform: translateY(0);
  }
  40% {
    opacity: 1;
    transform: translateY(-3px);
  }
}
@keyframes ripple {
  from {
    opacity: 0.5;
    transform: scale(1);
  }
  70%,
  to {
    opacity: 0;
    transform: scale(2.8);
  }
}
</style>
