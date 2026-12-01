<script setup lang="ts">
/**
 * 右边的聊天面板。
 * 现在只有样子：记录是 sample.ts 里的示例，能打字、能发出去显示成自己的气泡，但没有人回——
 * 模型调用是 12 号分支，聊天是 13 号分支。接上以后把 SAMPLE_CHAT 换成真的记录，把 send() 换成真的发送。
 */
import { nextTick, ref } from 'vue'
import { SAMPLE_CHAT, type ChatMessage } from '../sample'
import AppIcon from './AppIcon.vue'
import LeafSprig from './LeafSprig.vue'

const NAME = '伊蕾娜'
/**
 * 头像放在 public/local/avatar.png，那个文件夹不进仓库（人物形象有版权）。
 * 没有这个文件时显示一顶魔女帽的剪影。
 */
const avatarUrl = new URL('local/avatar.png', document.baseURI).href
const avatarOk = ref(true)

const messages = ref<ChatMessage[]>([...SAMPLE_CHAT])
const draft = ref('')
const list = ref<HTMLElement | null>(null)
let noted = false

async function send() {
  const text = draft.value.trim()
  if (!text) return
  messages.value.push({ from: 'me', text })
  draft.value = ''
  if (!noted) {
    noted = true
    messages.value.push({ from: 'note', text: `${NAME}还没接上：聊天功能还在做，现在发出去的话不会有回复。` })
  }
  await nextTick()
  list.value?.scrollTo({ top: list.value.scrollHeight, behavior: 'smooth' })
}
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
          <p class="status"><span class="dot" aria-hidden="true"></span>在线</p>
        </div>
        <LeafSprig class="corner" />
      </header>

      <ol ref="list" class="messages" aria-live="polite">
        <li v-for="(m, i) in messages" :key="i" :class="m.from">
          <span v-if="m.from === 'her'" class="avatar small">
            <img v-if="avatarOk" :src="avatarUrl" alt="" />
            <svg v-else viewBox="0 0 64 64" aria-hidden="true">
              <path d="M32 9c5 6 9 15 10.5 25.5L56 39c-6 5-15 8-24 8S14 44 8 39l13.5-4.5C23 24 27 15 32 9z" />
            </svg>
          </span>
          <p>{{ m.text }}</p>
        </li>
      </ol>

      <form @submit.prevent="send">
        <input v-model="draft" type="text" :placeholder="`和${NAME}聊聊…`" :aria-label="`想对${NAME}说的话`" />
        <button type="submit" aria-label="发送"><AppIcon name="send" /></button>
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
.her p {
  background: var(--bubble);
  border: 1.5px solid var(--line-strong);
  flex: 1;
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
  max-width: 88%;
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
button {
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
button .icon {
  width: 22px;
  height: 22px;
}
button:hover {
  transform: translateX(2px) rotate(-6deg);
}
button:active {
  transform: scale(0.92);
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
