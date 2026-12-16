<script setup lang="ts">
/**
 * 首次启动向导旁边的 Q 版小魔女（15 号分支，用户 12-16 要的）：纯 SVG + CSS 动画，原创的简单造型
 * （大帽子、斗篷、绿眼睛、帽带上一片小叶子），只在向导里出现，桌面上的人物还是预渲染视频。
 * mood：idle 站着（轻轻晃、眨眼）、talk 说话（嘴一张一合）、wave 挥手、cheer 欢呼（跳两下、举双手、冒星星）、think 歪头。
 * 颜色都是 styles.css 里的 --chibi-* 变量；系统开了「减弱动态效果」时动画由 styles.css 统一停掉。
 */
export type ChibiMood = 'idle' | 'talk' | 'wave' | 'cheer' | 'think'
defineProps<{ mood: ChibiMood }>()
const STAR = 'M0-6 1.6-1.6 6 0 1.6 1.6 0 6-1.6 1.6-6 0-1.6-1.6Z'
const LEAF = 'M0 0C3-4 9-4.4 13 0 9 4.4 3 4 0 0Z'
</script>

<template>
  <svg class="chibi" :class="`mood-${mood}`" viewBox="0 0 200 250" role="img" aria-label="小魔女" data-smoke="chibi">
    <ellipse class="shadow" cx="100" cy="240" rx="44" ry="6" />
    <g class="body">
      <!-- 后面的长发 -->
      <path class="hair-shade" d="M54 104C44 146 48 182 62 196h76c14-14 18-50 8-92z" />
      <!-- 腿和靴子 -->
      <rect class="skin line" x="87" y="214" width="9" height="16" rx="3" />
      <rect class="skin line" x="104" y="214" width="9" height="16" rx="3" />
      <path class="hat line" d="M84 226h15v8a3 3 0 0 1-3 3H82a3 3 0 0 1-1-6z" />
      <path class="hat line" d="M101 226h15l3 5a3 3 0 0 1-1 6h-14a3 3 0 0 1-3-3z" />
      <!-- 斗篷和衬衫 -->
      <path class="hat line" d="M74 150c-8 22-14 48-18 70 14 5 30 7 44 7s30-2 44-7c-4-22-10-48-18-70z" />
      <path class="hat-hi" d="M124 154c6 20 10 42 13 62l7-2c-4-22-10-46-16-62z" />
      <path class="shirt line" d="M88 150h24l-4 56H92z" />
      <path class="gold line" d="M100 156 89 150l1 12zM100 156l11-6-1 12z" />
      <circle class="gold line" cx="100" cy="156" r="3" />
      <!-- 头 -->
      <g class="head">
        <ellipse class="skin line" cx="100" cy="114" rx="41" ry="38" />
        <path class="hair line" d="M58 108c-6 18-4 34 6 48 4-12 4-26 6-40zM142 108c6 18 4 34-6 48-4-12-4-26-6-40z" />
        <path
          class="hair line"
          d="M58 110c0-26 18-42 42-42s42 16 42 42c-7-8-12-6-18-15-5 10-12 9-19 1-6 9-13 10-20 1-6 9-11 8-17 1-4 6-7 8-10 12z"
        />
        <g class="eyes">
          <g class="eyes-open">
            <ellipse class="eye" cx="84" cy="118" rx="6.6" ry="8.4" />
            <ellipse class="eye" cx="116" cy="118" rx="6.6" ry="8.4" />
            <circle class="shine" cx="86.5" cy="114" r="2.4" />
            <circle class="shine" cx="118.5" cy="114" r="2.4" />
            <circle class="shine" cx="82" cy="122" r="1.1" />
            <circle class="shine" cx="114" cy="122" r="1.1" />
          </g>
          <g class="eyes-happy">
            <path class="stroke" d="M77 121q7-9 14 0M109 121q7-9 14 0" />
          </g>
        </g>
        <ellipse class="blush" cx="73" cy="130" rx="6.5" ry="3.4" />
        <ellipse class="blush" cx="127" cy="130" rx="6.5" ry="3.4" />
        <path class="stroke mouth-closed" d="M95 132q5 4 10 0" />
        <path class="mouth mouth-open line" d="M95 131q5 7 10 0z" />
        <!-- 帽子 -->
        <g class="hat-group">
          <ellipse class="hat line" cx="100" cy="76" rx="64" ry="13" />
          <path class="hat line" d="M68 76c5-24 16-46 34-62 8-6 18-5 26-12-1 12-10 17-13 26 6 15 12 31 17 48z" />
          <path class="hat-hi" d="M108 30c-6 14-9 30-10 44h8c0-14 2-28 6-40z" />
          <path class="band line" d="M69 69c20 6 42 6 62 0l1 7c-21 6-43 6-64 0z" />
          <path class="leaf" :d="LEAF" transform="translate(116 70) rotate(-35)" />
          <path class="leaf" :d="LEAF" transform="translate(116 70) rotate(-95) scale(0.8)" />
        </g>
      </g>
      <!-- 左手（画面左边） -->
      <g class="arm arm-l">
        <path class="hat line" d="M78 152c-8 10-12 24-14 38l12 3c2-12 5-24 10-34z" />
        <circle class="skin line" cx="70" cy="195" r="6.5" />
      </g>
      <!-- 右手（挥手的那只） -->
      <g class="arm arm-r">
        <path class="hat line" d="M122 152c8 10 12 24 14 38l-12 3c-2-12-5-24-10-34z" />
        <circle class="skin line" cx="130" cy="195" r="6.5" />
      </g>
    </g>
    <!-- 欢呼时冒的星星 -->
    <g class="sparkles">
      <g transform="translate(40 60)"><path class="gold" :d="STAR" /></g>
      <g transform="translate(164 52) scale(1.2)"><path class="gold" :d="STAR" /></g>
      <g transform="translate(28 140) scale(0.8)"><path class="gold" :d="STAR" /></g>
      <g transform="translate(174 128) scale(0.9)"><path class="gold" :d="STAR" /></g>
    </g>
  </svg>
</template>

<style scoped>
.chibi {
  width: 100%;
  height: 100%;
  overflow: visible;
}
.line {
  stroke: var(--chibi-line);
  stroke-width: 2.2;
  stroke-linejoin: round;
}
.stroke {
  fill: none;
  stroke: var(--chibi-line);
  stroke-width: 2.4;
  stroke-linecap: round;
}
.shadow {
  fill: var(--line-strong);
  opacity: 0.7;
}
.skin {
  fill: var(--chibi-skin);
}
.hair {
  fill: var(--chibi-hair);
}
.hair-shade {
  fill: var(--chibi-hair-shade);
}
.hat {
  fill: var(--chibi-hat);
}
.hat-hi {
  fill: var(--chibi-hat-hi);
}
.shirt {
  fill: var(--chibi-shirt);
}
.gold {
  fill: var(--gold);
}
.band {
  fill: var(--leaf-line);
}
.leaf {
  fill: var(--moss);
}
.eye {
  fill: var(--chibi-eye);
}
.shine {
  fill: var(--chibi-shirt);
}
.blush {
  fill: var(--chibi-blush);
  opacity: 0.8;
}
.mouth {
  fill: var(--chibi-mouth);
}

/* —— 一直在的：轻轻上下晃、眨眼 —— */
.body,
.head,
.arm,
.sparkles path {
  transform-box: view-box;
}
.body {
  animation: bob 3.2s ease-in-out infinite;
}
.head {
  transform-origin: 100px 150px;
  transition: transform 0.4s var(--ease-spring);
}
.eyes {
  transform-box: fill-box;
  transform-origin: center;
  animation: blink 4.6s infinite;
}
.eyes-happy,
.mouth-open,
.sparkles {
  opacity: 0;
}
.arm-l {
  transform-origin: 78px 154px;
}
.arm-r {
  transform-origin: 122px 154px;
}
.arm {
  transition: transform 0.35s var(--ease-spring);
}
@keyframes bob {
  0%,
  100% {
    transform: translateY(0);
  }
  50% {
    transform: translateY(-3px);
  }
}
@keyframes blink {
  0%,
  93%,
  100% {
    transform: scaleY(1);
  }
  96% {
    transform: scaleY(0.12);
  }
}

/* —— 说话：嘴一张一合 —— */
.mood-talk .mouth-open {
  animation: talk 0.32s steps(1) infinite;
}
.mood-talk .mouth-closed {
  animation: talk 0.32s steps(1) infinite reverse;
}
@keyframes talk {
  0% {
    opacity: 1;
  }
  50% {
    opacity: 0;
  }
}

/* —— 挥手：右手举起来摆三下 —— */
.mood-wave .arm-r {
  animation: wave 1.6s ease-in-out;
}
.mood-wave .mouth-open {
  opacity: 1;
}
.mood-wave .mouth-closed {
  opacity: 0;
}
@keyframes wave {
  0%,
  100% {
    transform: rotate(0);
  }
  18%,
  50%,
  82% {
    transform: rotate(-130deg);
  }
  34%,
  66% {
    transform: rotate(-95deg);
  }
}

/* —— 欢呼：跳两下、双手举起、眯眼笑、冒星星 —— */
.mood-cheer .body {
  animation: jump 1.3s var(--ease-out);
}
.mood-cheer .arm-l {
  transform: rotate(135deg);
}
.mood-cheer .arm-r {
  transform: rotate(-135deg);
}
.mood-cheer .eyes-open {
  opacity: 0;
}
.mood-cheer .eyes-happy,
.mood-cheer .mouth-open {
  opacity: 1;
}
.mood-cheer .mouth-closed {
  opacity: 0;
}
.mood-cheer .sparkles {
  opacity: 1;
}
.mood-cheer .sparkles path {
  transform-origin: center;
  transform-box: fill-box;
  animation: pop 1.2s var(--ease-spring) both;
}
.mood-cheer .sparkles g:nth-child(2) path {
  animation-delay: 0.15s;
}
.mood-cheer .sparkles g:nth-child(3) path {
  animation-delay: 0.3s;
}
.mood-cheer .sparkles g:nth-child(4) path {
  animation-delay: 0.45s;
}
@keyframes jump {
  0%,
  44%,
  100% {
    transform: translateY(0);
  }
  20% {
    transform: translateY(-18px);
  }
  66% {
    transform: translateY(-10px);
  }
}
@keyframes pop {
  0% {
    transform: scale(0) rotate(0);
    opacity: 0;
  }
  40% {
    transform: scale(1.3) rotate(30deg);
    opacity: 1;
  }
  100% {
    transform: scale(1) rotate(45deg);
    opacity: 1;
  }
}

/* —— 歪头想一想 —— */
.mood-think .head {
  transform: rotate(7deg);
}
</style>
