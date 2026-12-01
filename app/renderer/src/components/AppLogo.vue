<script setup lang="ts">
/** 标志：小岛上一棵松树、一间小屋，天上月牙和两颗星，岛下两道水纹。 */
const STAR = 'M0-4.2 1.1-1.1 4.2 0 1.1 1.1 0 4.2-1.1 1.1-4.2 0-1.1-1.1Z'
</script>

<template>
  <div class="logo">
    <svg viewBox="0 0 96 82" aria-hidden="true">
      <!-- 月牙和星 -->
      <path class="gold" d="M62 4.5a11.2 11.2 0 1 0 10.6 16.2A9.4 9.4 0 0 1 62 4.5Z" />
      <path class="gold" :d="STAR" transform="translate(81 9) scale(0.8)" />
      <path class="gold" :d="STAR" transform="translate(86 27)" />
      <!-- 松树 -->
      <path class="green" d="M23 12 31 24.5h-4.2L35 36.5h-5L39 50H7l9-13.5h-5l8.2-12H15z" />
      <!-- 小屋：左边是屋顶的斜面，右边是带门的山墙 -->
      <path class="paper" d="M39 40h30v13H39z" />
      <path class="green" d="M35.5 41 47 26.5h13L49 41z" />
      <path class="paper outline" d="M49.5 41 60 27l10.5 14v12h-21z" />
      <path class="green" d="M57.5 44h5v9h-5zM40.5 44h2.6v5h-2.6zM44.6 44h2.6v5h-2.6z" />
      <!-- 小岛和水纹 -->
      <path class="green" d="M3 60c9-8.5 26-12.5 45-12.5S84 51.5 93 60c-12 3.4-28 5-45 5S15 63.4 3 60z" />
      <path class="wave" d="M15 69c10 3.2 22 4.6 35 4.6 10.5 0 20-1 28-3" />
      <path class="wave" d="M33 77c8 1.5 19 1.5 28-.4" />
    </svg>
    <span>共生岛</span>
  </div>
</template>

<style scoped>
.logo {
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: 29px;
  font-weight: 800;
  letter-spacing: 0.03em;
  white-space: nowrap;
}
svg {
  width: 76px;
  height: 65px;
  flex: none;
}
.green {
  fill: var(--logo);
}
.gold {
  fill: var(--gold);
}
.paper {
  fill: var(--bg-side);
}
.outline {
  stroke: var(--logo);
  stroke-width: 1.6;
  stroke-linejoin: round;
}
.wave {
  fill: none;
  stroke: var(--logo);
  stroke-width: 2.2;
  stroke-linecap: round;
}
</style>
