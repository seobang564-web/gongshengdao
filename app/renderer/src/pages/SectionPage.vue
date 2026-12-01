<script setup lang="ts">
/** 还没做的大栏目（今日待办、课程表）的空壳页：标题、一句话说明、由哪个分支来做。 */
import LeafSprig from '../components/LeafSprig.vue'
import type { Stub } from '../pages'

defineProps<{ stub: Stub }>()
</script>

<template>
  <section class="page">
    <header class="page-head">
      <div class="page-title">
        <LeafSprig />
        <div>
          <h1 tabindex="-1">{{ stub.title }}</h1>
          <p class="sub">{{ stub.summary }}</p>
        </div>
      </div>
    </header>
    <div class="card rise">
      <h3>这一页还没做</h3>
      <p>
        由 <strong>{{ stub.branch }}</strong> 分支实现。到时候这里会有：
      </p>
      <ul>
        <li v-for="item in stub.todo" :key="item">{{ item }}</li>
      </ul>
    </div>
  </section>
</template>

<style scoped>
ul {
  margin-top: 8px;
  padding-left: 1.3em;
  color: var(--ink-2);
}
</style>
