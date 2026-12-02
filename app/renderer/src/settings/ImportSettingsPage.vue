<script setup lang="ts">
/**
 * 设置 → 课表导入（8 号分支）：AI 核验开关。
 * 本地识别为主；打开后，导入时把同一张课表图片发给通义千问再认一遍，和本地结果不一致的地方在核对页标黄，由用户选用或改。
 * 第一次打开先弹说明框，点「同意并打开」才存（主进程也查：没有同意时刻不让打开，SPEC-0-3）。
 * 通义千问的调用和密钥在 9 号分支（设置 → 模型密钥）：没填密钥时打开了也只会在核对页提示「还没接上」。
 */
import { onMounted, ref } from 'vue'
import type { ImportConfig } from '@shared/timetable-import'
import { errorText } from '../timetable'

const config = ref<ImportConfig | null>(null)
/** 填了通义千问的密钥没有（9 号分支） */
const qwenKey = ref(true)
const error = ref<string | null>(null)
const dialog = ref<HTMLDialogElement | null>(null)

onMounted(async () => {
  try {
    config.value = await window.gsd.invoke('import:getConfig')
    qwenKey.value = (await window.gsd.invoke('model:getConfig')).hasKey.qwen
  } catch (e) {
    error.value = errorText(e)
  }
})

async function save(patch: Partial<ImportConfig>) {
  error.value = null
  try {
    config.value = await window.gsd.invoke('import:setConfig', patch)
  } catch (e) {
    error.value = errorText(e)
  }
}

function toggle(e: Event) {
  const on = (e.target as HTMLInputElement).checked
  if (!on) return void save({ aiCheck: false })
  // 打开：先把勾去掉，等用户在说明框里同意
  ;(e.target as HTMLInputElement).checked = false
  dialog.value?.showModal()
}
async function agree() {
  dialog.value?.close()
  await save({ aiCheck: true, aiConsentAt: Date.now() })
}
</script>

<template>
  <div class="import-settings">
    <p v-if="error" class="msg bad" role="alert">{{ error }}</p>
    <div v-if="config" class="card rise" data-smoke="import-settings">
      <label class="switch">
        <input type="checkbox" :checked="config.aiCheck" data-smoke="import-ai-toggle" @change="toggle" />
        <span>导入课表时用 AI 核验</span>
      </label>
      <p class="desc">
        课表先在这台电脑上识别（不联网）。打开后，再把同一张课表图片发给通义千问认一遍，两边说法不一样的格子标黄，你选用一边或自己改，确认完才保存。
      </p>
      <ul class="facts">
        <li>会上传的：只有这次导入的那张课表图片。</li>
        <li>不会上传的：已有的课表、待办、聊天记录。</li>
        <li>没网、没填模型密钥或者 AI 出错时，自动跳过核验，只用本地结果。</li>
        <li v-if="!qwenKey" class="pending">
          还没填通义千问的密钥，打开了也用不上：先去 <RouterLink to="/settings/model">设置 → 模型密钥</RouterLink> 填好。
        </li>
      </ul>
      <p v-if="config.aiConsentAt" class="consent">已于 {{ new Date(config.aiConsentAt).toLocaleString() }} 同意上传课表图片。</p>
    </div>

    <dialog ref="dialog" class="consent-dialog" aria-labelledby="consent-title">
      <h2 id="consent-title">打开 AI 核验？</h2>
      <p>以后每次导入课表，会把那张课表图片发给通义千问（阿里云的模型）再认一遍。图片里有你的课程、老师、教室这些信息。</p>
      <p>只发那张图片，不发别的。随时可以在这里关掉。</p>
      <footer>
        <button type="button" class="btn" @click="dialog?.close()">先不了</button>
        <span class="spacer"></span>
        <button type="button" class="btn leaf" data-smoke="import-ai-agree" @click="agree">同意并打开</button>
      </footer>
    </dialog>
  </div>
</template>

<style scoped>
.import-settings {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.switch {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 17px;
  font-weight: 700;
  cursor: pointer;
}
.switch input {
  width: 18px;
  height: 18px;
}
.desc {
  margin-top: 8px;
  color: var(--ink-2);
  font-size: 14.5px;
}
.facts {
  margin: 10px 0 0 20px;
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: 14px;
}
.facts .pending {
  color: var(--warn);
}
.consent {
  margin-top: 10px;
  font-size: 13px;
  color: var(--ink-3);
}
.msg.bad {
  color: var(--bad);
}
.consent-dialog {
  width: min(460px, calc(100vw - 48px));
  padding: 20px 22px 18px;
  color: var(--ink);
  background: var(--bg);
  border: 1.5px solid var(--line-strong);
  border-radius: 16px;
  box-shadow: 0 24px 60px -20px light-dark(rgb(60 70 30 / 0.45), rgb(0 0 0 / 0.8));
}
.consent-dialog::backdrop {
  background: light-dark(rgb(40 45 20 / 0.25), rgb(0 0 0 / 0.5));
}
.consent-dialog h2 {
  font-size: 21px;
  margin-bottom: 8px;
}
.consent-dialog p {
  font-size: 14.5px;
  color: var(--ink-2);
  margin-bottom: 8px;
}
.consent-dialog footer {
  display: flex;
  gap: 10px;
  margin-top: 6px;
}
.spacer {
  flex: 1;
}
</style>
