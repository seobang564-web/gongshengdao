<script setup lang="ts">
/**
 * 「整个写完了吗」（开题 4.7 图 6）：最后一段勾掉、剩余耗时扣到 0 时弹出来——预计耗时只是估计。
 *   写完了：任务完成。
 *   还有剩余：填还要多久，任务回到排程队列，排进后面的空档。
 * 关掉不回答也行：任务停在「待确认」，待办卡和任务列表里还能再回答，系统不会替用户认定写完了。
 */
import { onMounted, ref } from 'vue'
import { finishTask } from '../todo'
import { errorText } from '../timetable'

/** embedded：放在桌面浮层窗口里（14 号），不当模态框、铺满窗口 */
const props = defineProps<{ taskId: number; title: string; embedded?: boolean }>()
const emit = defineEmits<{ close: [] }>()

const dialog = ref<HTMLDialogElement | null>(null)
onMounted(() => (props.embedded ? dialog.value?.show() : dialog.value?.showModal()))

const more = ref(false)
const minutes = ref<number | null>(30)
const busy = ref(false)
const error = ref<string | null>(null)

async function answer(done: boolean) {
  if (!done && (minutes.value === null || !Number.isInteger(minutes.value) || minutes.value < 1 || minutes.value > 6000)) {
    error.value = '还要多久要填 1–6000 之间的整数分钟'
    return
  }
  busy.value = true
  error.value = null
  try {
    await finishTask(props.taskId, done ? { done: true } : { done: false, moreMin: minutes.value! })
    dialog.value?.close()
  } catch (e) {
    error.value = errorText(e)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <dialog ref="dialog" class="finish" :class="{ embedded }" aria-labelledby="finish-title" data-smoke="finish-dialog" @close="emit('close')">
    <form method="dialog" @submit.prevent="answer(!more)">
      <h2 id="finish-title">「{{ title }}」整个写完了吗？</h2>
      <p class="sub">计划的几段都勾掉了。预计耗时只是估计，没写完就说一声还要多久，我重新排进后面的空档。</p>

      <label v-if="more" class="more">
        还要大约
        <input v-model.number="minutes" type="number" min="1" max="6000" step="1" autofocus aria-label="还要多少分钟" />
        分钟
      </label>
      <p v-if="error" class="err" role="alert">{{ error }}</p>

      <footer>
        <button type="button" class="btn" @click="dialog?.close()">先不回答</button>
        <span class="spacer"></span>
        <template v-if="!more">
          <button type="button" class="btn" :disabled="busy" @click="more = true">还有剩余</button>
          <button type="submit" class="btn leaf" :disabled="busy" :aria-busy="busy">写完了</button>
        </template>
        <template v-else>
          <button type="button" class="btn" :disabled="busy" @click="more = false">返回</button>
          <button type="submit" class="btn leaf" :disabled="busy" :aria-busy="busy">重新排进去</button>
        </template>
      </footer>
    </form>
  </dialog>
</template>

<style scoped>
.finish {
  width: min(480px, calc(100vw - 48px));
  padding: 0;
  color: var(--ink);
  background: var(--bg);
  border: 1.5px solid var(--line-strong);
  border-radius: 16px;
  box-shadow: 0 24px 60px -20px light-dark(rgb(60 70 30 / 0.45), rgb(0 0 0 / 0.8));
}
.finish[open] {
  animation: rise 0.3s var(--ease-out);
}
.finish.embedded {
  position: static;
  width: 100%;
  margin: 0;
}
.finish::backdrop {
  background: light-dark(rgb(40 45 25 / 0.28), rgb(0 0 0 / 0.55));
}
form {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 20px 22px;
}
h2 {
  font-size: 21px;
  font-weight: 800;
}
.sub {
  font-size: 14px;
  color: var(--ink-2);
}
.more {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 16px;
}
.more input {
  width: 90px;
  height: 36px;
  padding: 0 10px;
  font: inherit;
  font-weight: 700;
  text-align: center;
  color: var(--ink);
  background: var(--card);
  border: 1.5px solid var(--line-strong);
  border-radius: 9px;
}
.err {
  color: var(--bad);
  font-size: 13.5px;
}
footer {
  display: flex;
  gap: 10px;
  margin-top: 4px;
}
.spacer {
  flex: 1;
}
</style>
