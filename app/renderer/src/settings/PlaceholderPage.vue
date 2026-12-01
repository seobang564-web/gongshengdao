<script setup lang="ts">
/** 设置里还没做的分页的空壳。 */
import type { SettingsPage } from '../pages'

defineProps<{ page: SettingsPage }>()
</script>

<template>
  <div>
    <div class="card rise">
      <h3>{{ page.title }}</h3>
      <p>{{ page.summary }}</p>
    </div>
    <div class="card rise">
      <h3>这一页还没做</h3>
      <p>
        由 <strong>{{ page.branch }}</strong> 分支实现。到时候这里会有：
      </p>
      <ul>
        <li v-for="item in page.todo" :key="item">{{ item }}</li>
      </ul>
    </div>
  </div>
</template>

<style scoped>
ul {
  margin-top: 8px;
  padding-left: 1.3em;
  color: var(--ink-2);
}
</style>
