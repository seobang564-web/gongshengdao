<script setup lang="ts">
/** 标题前面的小枝：一根弯的茎，两边交错几片叶子。纯装饰。 */
const LEAF = 'M0 0C3-3.4 8.5-3.6 12 0 8.5 3.6 3 3.4 0 0Z'
// [x, y, 朝向（度）, 大小]
const LEAVES: [number, number, number, number][] = [
  [6.6, 27, -18, 1],
  [8.4, 21.6, -168, 0.95],
  [10.8, 16.4, -22, 1],
  [13.2, 11.6, -160, 0.85],
  [15.6, 7.6, -30, 0.85],
  [18.6, 3.6, -72, 0.8],
]
</script>

<template>
  <svg class="sprig" viewBox="0 0 30 38" aria-hidden="true">
    <path class="stem" d="M4.6 36C6.4 26 10.6 13.6 19 3" />
    <path v-for="([x, y, r, s], i) in LEAVES" :key="i" class="leaf" :d="LEAF" :transform="`translate(${x} ${y}) rotate(${r}) scale(${s})`" />
  </svg>
</template>

<style scoped>
.sprig {
  flex: none;
  overflow: visible;
}
.stem {
  fill: none;
  stroke: var(--sprig);
  stroke-width: 1.3;
  stroke-linecap: round;
}
.leaf {
  fill: var(--sprig);
}
</style>
